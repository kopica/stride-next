package dev.stride.next.engine

import java.io.ByteArrayOutputStream
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * High-fidelity simulator of the ProForm MP10-ARGON FitPro control board (sw 83, mlv 84).
 *
 * Operates strictly on raw FitPro wire frames ([FitProTransport]) and reproduces every
 * confirmed hardware quirk:
 *  - `SecurityBlock` (status 8) until `VerifySecurity` (cmd 144) succeeds (including the
 *    ICON `370357 -> 374677` partNumber fixup for model `39915`),
 *  - **Write-before-Read** execution inside `ReadWriteData (cmd 2)` (clobbering physical
 *    speed presses if the host writes `KPH` in the same frame it reads `KPH`),
 *  - **Atomic 5-byte `Status.FAILED` refusal** with zero read payload on any unsupported
 *    field (`SLEEP_TIMER_STATE = 107`) or illegal write (`{KPH: 0, PAUSE}`, `RESULTS -> RUNNING`,
 *    `RESULTS -> RESUME`, direct `PAUSE -> IDLE`, out-of-range `KPH`/`GRADE`),
 *  - Firmware default speed reset (`3.22` km/h = 2.0 mph) on `PAUSE -> RESUME`,
 *  - `0.01` km/h wire quantization (+ configurable `-0.01` truncation echo bias),
 *  - Raw odometer/calorie reset on `RESULTS -> IDLE`,
 *  - Burst `DMK` (mode 8) safety-key reporting,
 *  - Isolated `KeyObject` (field 7, 14 bytes, `0xFF` resting sentinel) for physical `STOP` in `IDLE`.
 */
internal class FakeFitProBoard(
    val softwareVersion: Int = 83,
    val serialNumber: Int = 0x12AB34CD,
    val modelNumber: Int = 39915,
    val reportedPartNumber: Int = 370357, // Triggers 374677 hash fixup
    val masterLibraryVersion: Int = 84,
    var locked: Boolean = softwareVersion > 75,
) : FitProTransport {

    companion object {
        const val KEY_STOP_CODE = KeyObjectStopDetector.FITPRO_STOP_KEY_CODE // 0x0001 confirmed on ProForm MP10-ARGON
        const val DEFAULT_START_CENTI_KPH = 322 // 2.0 mph = 3.22 km/h

        fun restingKeyObject(): ByteArray = byteArrayOf(
            0x00, 0x00,
            0xFF.toByte(), 0xFF.toByte(), 0xFF.toByte(), 0xFF.toByte(),
            0xFF.toByte(), 0xFF.toByte(), 0xFF.toByte(), 0xFF.toByte(),
            0x00, 0x00, 0x00, 0x00,
        )
    }

    override var isOpen: Boolean = true

    // Configurable hardware limits & quirk toggles
    var minKph: Double = 1.60
    var maxKph: Double = 19.00
    var minGrade: Double = -3.00
    var maxGrade: Double = 12.00
    var fanSupported: Boolean = true
    var keyObjectSupportedDevice: Byte? = FitPro.Dev.TREADMILL
    var rejectDirectPauseToIdle: Boolean = true
    var rejectResumeFromPause: Boolean = false
    var sleepWakeRejectionsRemaining: Int = 0
    /** Real USB HID interrupt IN transfers always return fixed 64-byte packets padded with 0xFF. */
    var padRepliesToHid64: Boolean = true
    /** Optional -1 centi-kph echo bias to test 3.21 vs 3.22 wire echoes. */
    var kphEchoBiasCenti: Int = 0
    /**
     * Confirmed ProForm MP10-ARGON (FitPro sw 83) behavior: `PAUSE -> RESUME` replies `KPH=0`
     * in the same USB frame, then initializes `KPH` to `1.60 km/h` (160 centi-kph) on the next poll.
     * Set to `null` to emulate immediate `DEFAULT_START_CENTI_KPH` (3.22 km/h) in the same frame.
     */
    var delayedResumeStartCentiKph: Int? = 160
    private var pendingResumeStartCentiKph: Int? = null

    // Live hardware registers
    var workoutMode: Int = FitPro.Mode.IDLE
    var kphCenti: Int = 0
    var gradeCenti: Int = 0
    var actualKph: Double = 0.0
    var actualIncline: Double = 0.0
    var distanceMetres: Double = 0.0
    var caloriesKcal: Double = 0.0
    var currentTimeSec: Int = 0
    var boardPulseBpm: Int = 0
    var fanState: Int = 0
    var idleTimeoutSec: Int = 120
    var idleModeLockout: Int = 1
    var requireStartRequested: Int = 1

    // Fault & physical event state
    private var dmkFramesRemaining: Int = 0
    private var modeAfterDmkBurst: Int = FitPro.Mode.PAUSE
    var safetyKeyInserted: Boolean = true
        private set
    private var usbSilentRemainingMs: Long = 0L
    private var usbDisconnected: Boolean = false
    var reacquireCount: Int = 0
        private set

    // Exact 14-byte KeyObject payload captured on ProForm MP10-ARGON sw 83
    private val keyObjectBytes = restingKeyObject()
    private var pendingKeyPulseClear = false

    data class WireRecord(val tx: ByteArray, val rx: ByteArray?)
    val history = ArrayList<WireRecord>()

    val targetKph: Double get() = kphCenti / 100.0
    val targetGrade: Double get() = gradeCenti / 100.0

    // =========================================================================
    // Physical Console Buttons, Safety Key & Fault Injection API
    // =========================================================================

    fun pressPhysicalStop() {
        when {
            TreadmillLogic.isBoardMoving(workoutMode) -> {
                workoutMode = FitPro.Mode.PAUSE
            }
            workoutMode == FitPro.Mode.PAUSE -> {
                workoutMode = FitPro.Mode.RESULTS
            }
            workoutMode == FitPro.Mode.IDLE || workoutMode == FitPro.Mode.SLEEP -> {
                // Confirmed FitPro sw 83 behavior: WorkoutMode stays IDLE/SLEEP;
                // KeyObject (field 7) reports [0..1] = 0x0001 (STOP) and [12..13] = hold duration ms.
                pressKeyObjectCode(KEY_STOP_CODE, holdDurationMs = 240)
            }
        }
    }

    fun pressKeyObjectCode(codeU16: Int, holdDurationMs: Int = 210) {
        restingKeyObject().copyInto(keyObjectBytes)
        keyObjectBytes[0] = (codeU16 and 0xFF).toByte()
        keyObjectBytes[1] = ((codeU16 ushr 8) and 0xFF).toByte()
        keyObjectBytes[12] = (holdDurationMs and 0xFF).toByte()
        keyObjectBytes[13] = ((holdDurationMs ushr 8) and 0xFF).toByte()
        pendingKeyPulseClear = false
    }

    /** Emit the confirmed held-down STOP signature `00 00 FF ED ...` captured on ProForm MP10-ARGON. */
    fun pressKeyObjectStopHeldMask() {
        restingKeyObject().copyInto(keyObjectBytes)
        keyObjectBytes[3] = KeyObjectStopDetector.FITPRO_STOP_HELD_BYTE3.toByte()
        pendingKeyPulseClear = false
    }

    fun releasePhysicalKeys() {
        restingKeyObject().copyInto(keyObjectBytes)
        pendingKeyPulseClear = false
    }

    fun pressPhysicalStart() {
        if (!safetyKeyInserted) return
        if (TreadmillLogic.isBoardStopped(workoutMode)) {
            if (workoutMode == FitPro.Mode.RESULTS) {
                distanceMetres = 0.0
                caloriesKcal = 0.0
            }
            workoutMode = FitPro.Mode.RUNNING
            if (kphCenti < (minKph * 100).roundToInt()) {
                kphCenti = DEFAULT_START_CENTI_KPH
            }
        }
    }

    fun pressPhysicalSpeedKph(kph: Double) {
        if (!TreadmillLogic.isBoardMoving(workoutMode)) return
        val clamped = kph.coerceIn(minKph, maxKph)
        kphCenti = (clamped * 100.0).roundToInt()
    }

    fun pressPhysicalSpeedMph(mph: Double) {
        pressPhysicalSpeedKph(mph * TreadmillLogic.KM_PER_MI)
    }

    fun pressPhysicalSpeedStepMph(deltaMph: Double) {
        if (!TreadmillLogic.isBoardMoving(workoutMode)) return
        val nextKph = (targetKph + deltaMph * TreadmillLogic.KM_PER_MI).coerceIn(minKph, maxKph)
        kphCenti = (nextKph * 100.0).roundToInt()
    }

    fun pullSafetyKey(burstFrames: Int = 2) {
        safetyKeyInserted = false
        dmkFramesRemaining = burstFrames.coerceAtLeast(1)
        modeAfterDmkBurst = FitPro.Mode.PAUSE
        workoutMode = FitPro.Mode.DMK
        kphCenti = 0
    }

    fun insertSafetyKey() {
        safetyKeyInserted = true
        dmkFramesRemaining = 0
        if (workoutMode == FitPro.Mode.DMK) {
            workoutMode = FitPro.Mode.PAUSE
        }
    }

    fun relockSecurity() {
        if (softwareVersion > 75) locked = true
    }

    fun enterSleep() {
        workoutMode = FitPro.Mode.SLEEP
        kphCenti = 0
        actualKph = 0.0
    }

    fun dropUsbForMs(ms: Long) {
        usbSilentRemainingMs = ms
    }

    fun disconnectUsbBus() {
        usbDisconnected = true
    }

    override fun reacquire(): Boolean {
        reacquireCount++
        usbDisconnected = false
        usbSilentRemainingMs = 0L
        isOpen = true
        return true
    }

    override fun close() {
        isOpen = false
    }

    fun advancePhysics(dtMs: Long) {
        if (dtMs <= 0L) return
        if (usbSilentRemainingMs > 0L) {
            usbSilentRemainingMs = (usbSilentRemainingMs - dtMs).coerceAtLeast(0L)
        }
        val dtSec = dtMs / 1000.0
        val moving = safetyKeyInserted && TreadmillLogic.isBoardMoving(workoutMode)
        val goalKph = if (moving) targetKph else 0.0
        actualKph = if (actualKph < goalKph) {
            min(goalKph, actualKph + 2.2 * dtSec)
        } else {
            // Hardware motor controller braking ramp (~4.5 km/h/s)
            max(goalKph, actualKph - 4.5 * dtSec)
        }

        val goalGrade = targetGrade
        actualIncline = if (actualIncline < goalGrade) {
            min(goalGrade, actualIncline + 1.0 * dtSec)
        } else {
            max(goalGrade, actualIncline - 1.0 * dtSec)
        }

        if (actualKph > 0.05) {
            distanceMetres += (actualKph / 3.6) * dtSec
            caloriesKcal += (actualKph * 0.022) * dtSec
        }
        if (moving) {
            currentTimeSec += (dtMs / 1000L).toInt()
        }
    }

    // =========================================================================
    // FitPro Wire Frame Execution
    // =========================================================================

    override fun exchange(frame: ByteArray): ByteArray? {
        val txCopy = frame.copyOf()
        if (!isOpen || usbDisconnected || usbSilentRemainingMs > 0L) {
            history.add(WireRecord(txCopy, null))
            return null
        }
        val rawReply = processFrame(txCopy)
        val reply = if (rawReply != null && padRepliesToHid64 && rawReply.size < FitPro.MAX_MSG) {
            ByteArray(FitPro.MAX_MSG) { i -> if (i < rawReply.size) rawReply[i] else 0xFF.toByte() }
        } else {
            rawReply
        }
        history.add(WireRecord(txCopy, reply?.copyOf()))
        return reply
    }

    private fun processFrame(frame: ByteArray): ByteArray? {
        if (!FitPro.isValid(frame)) return null
        val dev = frame[0]
        val cmd = frame[2].toInt() and 0xFF

        if (cmd == FitPro.Cmd.UPDATE || cmd == FitPro.Cmd.ENTER_BOOTLOADER) {
            throw AssertionError("CRITICAL SAFETY VIOLATION: forbidden firmware command $cmd reached board!")
        }

        return when (cmd) {
            FitPro.Cmd.DEVICE_INFO -> handleDeviceInfo(dev)
            FitPro.Cmd.SYSTEM_INFO -> handleSystemInfo(dev)
            FitPro.Cmd.VERSION_INFO -> handleVersionInfo(dev)
            FitPro.Cmd.VERIFY_SECURITY -> handleVerifySecurity(dev, frame)
            FitPro.Cmd.READ_WRITE_DATA -> handleReadWrite(dev, frame)
            else -> FitPro.replyFrame(dev, cmd, FitPro.Status.CMD_NOT_SUPPORTED)
        }
    }

    private fun handleDeviceInfo(dev: Byte): ByteArray {
        if (dev != FitPro.Dev.MAIN) return FitPro.replyFrame(dev, FitPro.Cmd.DEVICE_INFO, FitPro.Status.DEV_NOT_SUPPORTED)
        val payload = ByteArray(10)
        payload[0] = (softwareVersion and 0xFF).toByte()
        FitPro.putIntLe(payload, 2, serialNumber)
        return FitPro.replyFrame(dev, FitPro.Cmd.DEVICE_INFO, FitPro.Status.DONE, payload)
    }

    private fun handleSystemInfo(dev: Byte): ByteArray {
        if (dev != FitPro.Dev.MAIN) return FitPro.replyFrame(dev, FitPro.Cmd.SYSTEM_INFO, FitPro.Status.DEV_NOT_SUPPORTED)
        val payload = ByteArray(15)
        FitPro.putIntLe(payload, 3, modelNumber)
        FitPro.putIntLe(payload, 7, reportedPartNumber)
        return FitPro.replyFrame(dev, FitPro.Cmd.SYSTEM_INFO, FitPro.Status.DONE, payload)
    }

    private fun handleVersionInfo(dev: Byte): ByteArray {
        if (dev != FitPro.Dev.MAIN) return FitPro.replyFrame(dev, FitPro.Cmd.VERSION_INFO, FitPro.Status.DEV_NOT_SUPPORTED)
        return FitPro.replyFrame(
            dev,
            FitPro.Cmd.VERSION_INFO,
            FitPro.Status.DONE,
            byteArrayOf((masterLibraryVersion and 0xFF).toByte()),
        )
    }

    private fun handleVerifySecurity(dev: Byte, frame: ByteArray): ByteArray {
        if (dev != FitPro.Dev.MAIN || softwareVersion <= 75) {
            return FitPro.replyFrame(dev, FitPro.Cmd.VERIFY_SECURITY, FitPro.Status.CMD_NOT_SUPPORTED)
        }
        val len = frame[1].toInt() and 0xFF
        if (len != 40) return FitPro.replyFrame(dev, FitPro.Cmd.VERIFY_SECURITY, FitPro.Status.FAILED)
        val gotHash = frame.copyOfRange(3, 35)
        val effectivePart = if (reportedPartNumber == 370357 && modelNumber == 39915) 374677 else reportedPartNumber
        val expectedHash = FitPro.securityHash(serialNumber, effectivePart, modelNumber)
        val gotMlv8 = (frame[35].toInt() and 0xFF) or
            ((frame[36].toInt() and 0xFF) shl 8) or
            ((frame[37].toInt() and 0xFF) shl 16) or
            ((frame[38].toInt() and 0xFF) shl 24)

        return if (gotHash.contentEquals(expectedHash) && gotMlv8 == 8 * masterLibraryVersion) {
            locked = false
            FitPro.replyFrame(dev, FitPro.Cmd.VERIFY_SECURITY, FitPro.Status.DONE, byteArrayOf(0x01))
        } else {
            FitPro.replyFrame(dev, FitPro.Cmd.VERIFY_SECURITY, FitPro.Status.FAILED)
        }
    }

    private fun handleReadWrite(dev: Byte, frame: ByteArray): ByteArray {
        if (locked) {
            return FitPro.replyFrame(dev, FitPro.Cmd.READ_WRITE_DATA, FitPro.Status.SECURITY_BLOCK)
        }

        val decoded = FitPro.decodeReadWriteRequest(frame)
            ?: return FitPro.replyFrame(dev, FitPro.Cmd.READ_WRITE_DATA, FitPro.Status.FAILED)
        if (decoded.unknownWriteFieldId != null) {
            return FitPro.replyFrame(dev, FitPro.Cmd.READ_WRITE_DATA, FitPro.Status.FAILED)
        }

        // Device routing check: KeyObject (7) may live on keyObjectSupportedDevice; treadmill fields on TREADMILL (4).
        val onlyKeyObjectRead = decoded.writes.isEmpty() && decoded.readFieldIds == listOf(FitPro.KEY_OBJECT_FIELD_ID)
        if (onlyKeyObjectRead) {
            if (keyObjectSupportedDevice == null || dev != keyObjectSupportedDevice) {
                return FitPro.replyFrame(dev, FitPro.Cmd.READ_WRITE_DATA, FitPro.Status.FAILED)
            }
            val snapshot = keyObjectBytes.copyOf()
            if (pendingKeyPulseClear) {
                restingKeyObject().copyInto(keyObjectBytes)
                pendingKeyPulseClear = false
            } else if (!keyObjectBytes.contentEquals(restingKeyObject())) {
                // Hold the pressed key code for one read, then auto-release to resting bytes on next read.
                pendingKeyPulseClear = true
            }
            return FitPro.replyFrame(dev, FitPro.Cmd.READ_WRITE_DATA, FitPro.Status.DONE, snapshot)
        }

        if (dev != FitPro.Dev.TREADMILL) {
            return FitPro.replyFrame(dev, FitPro.Cmd.READ_WRITE_DATA, FitPro.Status.DEV_NOT_SUPPORTED)
        }

        // --- Quirk 1: "One frame, one refusal" — validate ALL reads & writes atomically first! ---
        for (readId in decoded.readFieldIds) {
            if (!isReadFieldSupported(readId)) {
                // 5-byte failure frame with ZERO read data!
                return FitPro.replyFrame(dev, FitPro.Cmd.READ_WRITE_DATA, FitPro.Status.FAILED)
            }
        }
        if (!areWritesLegal(decoded.writes)) {
            return FitPro.replyFrame(dev, FitPro.Cmd.READ_WRITE_DATA, FitPro.Status.FAILED)
        }

        // Complete any deferred RESUME KPH initialization on the poll following WORKOUT_MODE=RESUME.
        val deferredKph = pendingResumeStartCentiKph
        if (deferredKph != null) {
            pendingResumeStartCentiKph = null
            if (TreadmillLogic.isBoardMoving(workoutMode) && kphCenti == 0 && !decoded.writes.containsKey(FitPro.Field.KPH)) {
                kphCenti = deferredKph
            }
        }

        // --- Quirk 2: Write-BEFORE-Read inside the same frame! ---
        applyWrites(decoded.writes)

        // --- Build Read Payload after writes have mutated board registers ---
        val reportedMode = currentReportedModeAndStepBurst()
        val out = ByteArrayOutputStream(56)
        for (id in decoded.readFieldIds.sorted()) {
            val bytes = encodeReadField(id, reportedMode)
                ?: return FitPro.replyFrame(dev, FitPro.Cmd.READ_WRITE_DATA, FitPro.Status.FAILED)
            out.write(bytes)
        }
        return FitPro.replyFrame(dev, FitPro.Cmd.READ_WRITE_DATA, FitPro.Status.DONE, out.toByteArray())
    }

    private fun isReadFieldSupported(id: Int): Boolean {
        if (id == FitPro.KEY_OBJECT_FIELD_ID) return keyObjectSupportedDevice == FitPro.Dev.TREADMILL
        val f = FitPro.Field.byId(id) ?: return false
        return when (f) {
            FitPro.Field.SLEEP_TIMER_STATE -> false // Unsupported on hardware per FITPRO_PROTOCOL.md
            FitPro.Field.FAN_STATE -> fanSupported
            else -> true
        }
    }

    private fun areWritesLegal(writes: Map<FitPro.Field, Double>): Boolean {
        if (writes.isEmpty()) return true

        val newMode = writes[FitPro.Field.WORKOUT_MODE]?.toInt()
        val newKph = writes[FitPro.Field.KPH]
        val newGrade = writes[FitPro.Field.GRADE]

        // Confirmed hardware rejection: {KPH: 0, WORKOUT_MODE: PAUSE}
        if (newMode == FitPro.Mode.PAUSE && newKph != null && newKph == 0.0) return false

        // Safety key out: board refuses moving transitions or speed writes
        if (!safetyKeyInserted) {
            if (newKph != null && newKph > 0.0) return false
            if (newMode != null && TreadmillLogic.isBoardMoving(newMode)) return false
        }

        // Mode transition state-machine rules (ProForm MP10-ARGON sw 83)
        if (newMode != null) {
            when (workoutMode) {
                FitPro.Mode.RESULTS -> {
                    // Direct RESULTS -> RUNNING or RESULTS -> RESUME is rejected!
                    if (newMode == FitPro.Mode.RUNNING || newMode == FitPro.Mode.RESUME || newMode == FitPro.Mode.WARM_UP) {
                        return false
                    }
                }
                FitPro.Mode.PAUSE -> {
                    if (rejectDirectPauseToIdle && newMode == FitPro.Mode.IDLE) return false
                    if (rejectResumeFromPause && newMode == FitPro.Mode.RESUME) return false
                    if (newMode == FitPro.Mode.RUNNING || newMode == FitPro.Mode.WARM_UP) return false
                }
                FitPro.Mode.IDLE -> {
                    if (newMode == FitPro.Mode.RESUME) return false
                }
                FitPro.Mode.SLEEP -> {
                    if (TreadmillLogic.isBoardMoving(newMode)) return false
                    if (newMode == FitPro.Mode.IDLE && sleepWakeRejectionsRemaining > 0) {
                        sleepWakeRejectionsRemaining--
                        return false
                    }
                }
            }
        }

        // Speed & grade bounds check
        val effectiveMode = newMode ?: workoutMode
        if (newKph != null) {
            if (newKph < 0.0 || newKph > maxKph + 0.02) return false
            if (newKph > 0.0 && newKph < minKph - 0.02) return false
            // Confirmed hardware rejection (ProForm sw 83): KPH=0.0 is rejected in moving modes
            if (newKph == 0.0 && TreadmillLogic.isBoardMoving(effectiveMode)) return false
            // Writing KPH in PAUSE or RESULTS is rejected by the board
            if (effectiveMode == FitPro.Mode.PAUSE || effectiveMode == FitPro.Mode.RESULTS) return false
        }
        if (newGrade != null) {
            if (newGrade < minGrade - 0.02 || newGrade > maxGrade + 0.02) return false
            if (effectiveMode == FitPro.Mode.PAUSE || effectiveMode == FitPro.Mode.RESULTS) return false
        }
        if (writes.containsKey(FitPro.Field.FAN_STATE) && !fanSupported) return false
        return true
    }

    private fun applyWrites(writes: Map<FitPro.Field, Double>) {
        if (writes.isEmpty()) return

        val prevMode = workoutMode
        writes[FitPro.Field.WORKOUT_MODE]?.toInt()?.let { requested ->
            when (requested) {
                FitPro.Mode.IDLE -> {
                    if (prevMode == FitPro.Mode.RESULTS) {
                        // Confirmed hardware quirk: RESULTS -> IDLE resets board odometer & calories!
                        distanceMetres = 0.0
                        caloriesKcal = 0.0
                        currentTimeSec = 0
                    }
                    workoutMode = FitPro.Mode.IDLE
                    kphCenti = 0
                }
                FitPro.Mode.RESUME -> {
                    // Confirmed ProForm sw 83 quirk: PAUSE -> RESUME enters RUNNING immediately,
                    // reporting KPH=0.0 in the reply frame and initializing to 1.60 km/h on the next poll.
                    workoutMode = FitPro.Mode.RUNNING
                    if (!writes.containsKey(FitPro.Field.KPH)) {
                        val deferred = delayedResumeStartCentiKph
                        if (deferred != null) {
                            kphCenti = 0
                            pendingResumeStartCentiKph = deferred
                        } else {
                            kphCenti = DEFAULT_START_CENTI_KPH
                        }
                    }
                }
                FitPro.Mode.WARM_UP -> {
                    workoutMode = FitPro.Mode.WARM_UP
                    if (!writes.containsKey(FitPro.Field.KPH) && kphCenti == 0) {
                        kphCenti = (minKph * 100.0).roundToInt()
                    }
                }
                FitPro.Mode.RUNNING -> {
                    workoutMode = FitPro.Mode.RUNNING
                    if (!writes.containsKey(FitPro.Field.KPH) && kphCenti == 0) {
                        kphCenti = DEFAULT_START_CENTI_KPH
                    }
                }
                else -> {
                    workoutMode = requested
                }
            }
        }

        writes[FitPro.Field.KPH]?.let { k ->
            // Confirmed interlock (FITPRO_PROTOCOL.md): KPH writes are accepted and
            // silently ignored while WorkoutMode is IDLE (1)!
            if (workoutMode != FitPro.Mode.IDLE) {
                kphCenti = (k * 100.0).roundToInt()
            }
        }
        writes[FitPro.Field.GRADE]?.let { g ->
            gradeCenti = (g * 100.0).roundToInt()
        }
        writes[FitPro.Field.FAN_STATE]?.let { f ->
            fanState = f.roundToInt().coerceIn(0, 4)
        }
        writes[FitPro.Field.IDLE_MODE_LOCKOUT]?.let { v ->
            idleModeLockout = if (v == 0.0) 0 else 1
        }
    }

    private fun currentReportedModeAndStepBurst(): Int {
        if (dmkFramesRemaining > 0) {
            dmkFramesRemaining--
            workoutMode = if (dmkFramesRemaining > 0) FitPro.Mode.DMK else modeAfterDmkBurst
            return FitPro.Mode.DMK
        }
        return workoutMode
    }

    private fun encodeReadField(id: Int, reportedMode: Int): ByteArray? {
        if (id == FitPro.KEY_OBJECT_FIELD_ID) return keyObjectBytes.copyOf()
        val f = FitPro.Field.byId(id) ?: return null
        return when (f) {
            FitPro.Field.KPH -> {
                val echoedCenti = if (kphCenti > 0) (kphCenti + kphEchoBiasCenti).coerceAtLeast(0) else 0
                f.encode(echoedCenti / 100.0)
            }
            FitPro.Field.GRADE -> f.encode(gradeCenti / 100.0)
            FitPro.Field.RPM -> f.encode(actualKph * 180.0)
            FitPro.Field.DISTANCE -> f.encode(distanceMetres)
            FitPro.Field.FAN_SPEED -> f.encode(fanState * 25.0)
            FitPro.Field.PULSE -> f.encode(boardPulseBpm.toDouble())
            FitPro.Field.WORKOUT_MODE -> f.encode(reportedMode.toDouble())
            FitPro.Field.CALORIES -> f.encode(caloriesKcal)
            FitPro.Field.ACTUAL_KPH -> f.encode(actualKph)
            FitPro.Field.ACTUAL_INCLINE -> f.encode(actualIncline)
            FitPro.Field.ACTUAL_DISTANCE -> f.encode(distanceMetres)
            FitPro.Field.CURRENT_TIME -> f.encode(currentTimeSec.toDouble())
            FitPro.Field.MAX_GRADE -> f.encode(maxGrade)
            FitPro.Field.MIN_GRADE -> f.encode(minGrade)
            FitPro.Field.MAX_KPH -> f.encode(maxKph)
            FitPro.Field.MIN_KPH -> f.encode(minKph)
            FitPro.Field.IDLE_TIMEOUT -> f.encode(idleTimeoutSec.toDouble())
            FitPro.Field.IDLE_MODE_LOCKOUT -> f.encode(idleModeLockout.toDouble())
            FitPro.Field.START_REQUESTED -> f.encode(0.0)
            FitPro.Field.FAN_STATE -> f.encode(fanState.toDouble())
            FitPro.Field.REQUIRE_START_REQUESTED -> f.encode(requireStartRequested.toDouble())
            FitPro.Field.SLEEP_TIMER_STATE -> null
        }
    }
}
