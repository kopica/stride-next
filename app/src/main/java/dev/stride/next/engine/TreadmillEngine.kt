package dev.stride.next.engine

import android.content.Context
import android.hardware.usb.UsbDevice
import android.os.SystemClock
import android.util.Log
import dev.stride.next.engine.TreadmillLogic.Countdown
import dev.stride.next.engine.TreadmillLogic.Session
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import kotlin.math.abs

/**
 * Sealed Hardware & Safety Engine for the FitPro treadmill.
 *
 * Owns the USB transport, 5 Hz poll loop, VerifySecurity unlock, IDLE_MODE_LOCKOUT
 * clearing, sleep/wake recovery, physical button precedence, safety-key (DMK) latch,
 * progressive ramps/wind-downs, and unattended-belt/level/fan safety enforcers.
 *
 * Completely decoupled from WebView, HTML/JS, and feature screens: the rest of the
 * application interacts exclusively through the public command methods and receives
 * immutable [EngineState] snapshots via [onState].
 */
class TreadmillEngine(
    private val context: Context,
    private val warmupMsProvider: () -> Long,
    private val warmupKphProvider: () -> Double,
    private val pulseProvider: (boardPulse: Int) -> Int,
    private val onState: (EngineState) -> Unit,
) {
    companion object {
        const val TAG = FitProConnection.TAG
        const val POLL_MS = 200L
        const val UNLOCK_RETRY_MS = 2000L
        const val FOLLOW_SETTLE_MS = 1200L
        const val FAN_EVERY_MS = 1000L
        const val FAN_OFF_NAGS = 25
        const val WRITE_TRIES = 15
        const val SILENCE_MS = 5_000L
        const val REACQUIRE_MS = 5_000L
        const val WAKE_WAIT_MS = 8_000L
        const val RAMP_KPH_PER_SEC = 1.0
        const val DECEL_KPH_PER_SEC = 2.0
        const val STOP_DECEL_KPH_PER_SEC = 10.0
        const val STOP_EASE_ABOVE_KPH = 6.0
        const val WIND_DOWN_MAX_MS = 10_000L
        const val STOPPED_KPH = 0.3
        const val IDLE_ODO_METRES = 2.0
        const val IDLE_STILL_MS = 4_000L
        const val LEVEL_GRADE = 0.5
        const val START_COUNTDOWN_MS = 3_000L
        const val IFIT_START_KPH = 1.6
        const val SETTLE_AFTER_PAUSE_MS = 3_000L
        const val STOP_GRACE_MS = 3_000L

        val TELEMETRY = listOf(
            FitPro.Field.ACTUAL_KPH,
            FitPro.Field.ACTUAL_INCLINE,
            FitPro.Field.WORKOUT_MODE,
            FitPro.Field.DISTANCE,
            FitPro.Field.CURRENT_TIME,
            FitPro.Field.PULSE,
            FitPro.Field.CALORIES,
            FitPro.Field.RPM,
        )
        val READS = listOf(FitPro.Field.KPH, FitPro.Field.GRADE) + TELEMETRY
        val LIMITS = listOf(
            FitPro.Field.MIN_KPH, FitPro.Field.MAX_KPH,
            FitPro.Field.MIN_GRADE, FitPro.Field.MAX_GRADE,
        )
        val FAN_READ = listOf(FitPro.Field.FAN_STATE)
        val SLEEP_FIELDS = listOf(
            FitPro.Field.IDLE_TIMEOUT,
            FitPro.Field.IDLE_MODE_LOCKOUT,
            FitPro.Field.SLEEP_TIMER_STATE,
        )
        val REQUIRE_START_READ = listOf(FitPro.Field.REQUIRE_START_REQUESTED)
    }

    private val conn = FitProConnection(context)
    private val stateLock = Any()
    private val pollWake = Semaphore(0)
    private var writeEpoch = 0L

    @Volatile private var active = false
    @Volatile private var polling = false
    @Volatile private var deviceId: Byte = FitPro.Dev.TREADMILL

    // --- Guarded by stateLock ---
    private var session = Session.WELCOME
    private var dmk = false
    private var dmkLatched = false
    private var targetKph = 0.0
    private var targetGrade = 0.0
    private var fanState = 0
    private var pendingWrite: Map<FitPro.Field, Double>? = null
    private var countdown = Countdown.NONE
    private var countdownSince = 0L
    private var countdownBoardMoving = false
    private var wantBoardRunning = false
    private var startFrame: Map<FitPro.Field, Double>? = null
    private var pausedKph = 0.0
    private var rampTo = 0.0
    private var rampReason = ""
    private var phaseEndsAt = 0L
    private var activeWarmupMs = 120_000L
    private var stopping = false
    private var stopRate = DECEL_KPH_PER_SEC
    private var stopFloor = 0.0
    private var stopSince = 0L
    private var levelling = false
    private var levelNags = 0
    private var fanStopping = false
    private var fanOffNags = 0
    private var fanReadable: Boolean? = null
    private var activeSince = 0L
    private var accumulatedMs = 0L
    private var armBaseline = false
    private var baseDistance = 0.0
    private var baseCalories = 0.0
    private var sessionDistance = 0.0
    private var sessionCalories = 0.0
    private var maxSpeed = 0.0
    private var maxIncline = 0.0
    private var inclineSum = 0.0
    private var samples = 0
    private var maxPulse = 0
    private var pulseSum = 0L
    private var pulseSamples = 0
    private var maxKph = 19.0
    private var minKph = 1.6
    private var maxGrade = 12.0
    private var minGrade = -3.0
    private var lastBoardMode: Int? = null
    private var lastBoardKph = 0.0
    private var lastActualKph = 0.0
    private var lastActualGrade = 0.0
    private var idleBeltKph = 0.0
    private var idleOdoMetres = -1.0
    private var idleOdoAt = 0L
    private var stopNags = 0
    private var runawayAtWall = 0L
    private var runawayAtUptime = 0L
    private var runawayPeakKph = 0.0
    private var stopAskedAt = 0L
    private var pausedAt = 0L
    private var idleAfterResults = false
    private var lastWriteMs = 0L
    private var writeTries = 0
    private var boardLocked = false
    private var unlockAttempts = 0
    private var lastUnlockMs = 0L
    @Volatile private var lastReplyMs = 0L
    @Volatile private var lastReacquireMs = 0L
    @Volatile private var wakeAskedAt = 0L
    private var requireStart = false
    private var lastOdoLog = 0L
    @Volatile private var lastState = EngineState()

    private fun queueWrite(w: Map<FitPro.Field, Double>?) {
        pendingWrite = w
        writeEpoch++
    }

    private inline fun runCommand(emitAfter: Boolean = true, wake: Boolean = true, block: () -> Unit) {
        val snap = synchronized(stateLock) {
            block()
            if (emitAfter) snapshotLocked(boardOk = true) else null
        }
        if (snap != null) {
            lastState = snap
            onState(snap)
        }
        if (wake && pollWake.availablePermits() == 0) pollWake.release()
    }

    private val logicVars = object : TreadmillLogic.Vars {
        override var session: Int
            get() = this@TreadmillEngine.session
            set(v) { this@TreadmillEngine.session = v }
        override var countdown: Countdown
            get() = this@TreadmillEngine.countdown
            set(v) { this@TreadmillEngine.countdown = v }
        override var countdownSince: Long
            get() = this@TreadmillEngine.countdownSince
            set(v) { this@TreadmillEngine.countdownSince = v }
        override var countdownBoardMoving: Boolean
            get() = this@TreadmillEngine.countdownBoardMoving
            set(v) { this@TreadmillEngine.countdownBoardMoving = v }
        override var wantBoardRunning: Boolean
            get() = this@TreadmillEngine.wantBoardRunning
            set(v) { this@TreadmillEngine.wantBoardRunning = v }
        override var startFrame: Map<FitPro.Field, Double>?
            get() = this@TreadmillEngine.startFrame
            set(v) { this@TreadmillEngine.startFrame = v }
        override val pendingWrite: Map<FitPro.Field, Double>?
            get() = this@TreadmillEngine.pendingWrite
        override var dmk: Boolean
            get() = this@TreadmillEngine.dmk
            set(v) { this@TreadmillEngine.dmk = v }
        override var dmkLatched: Boolean
            get() = this@TreadmillEngine.dmkLatched
            set(v) { this@TreadmillEngine.dmkLatched = v }
        override var stopping: Boolean
            get() = this@TreadmillEngine.stopping
            set(v) { this@TreadmillEngine.stopping = v }
        override var targetKph: Double
            get() = this@TreadmillEngine.targetKph
            set(v) { this@TreadmillEngine.targetKph = v }
        override var pausedKph: Double
            get() = this@TreadmillEngine.pausedKph
            set(v) { this@TreadmillEngine.pausedKph = v }
        override var rampTo: Double
            get() = this@TreadmillEngine.rampTo
            set(v) { this@TreadmillEngine.rampTo = v }
        override var rampReason: String
            get() = this@TreadmillEngine.rampReason
            set(v) { this@TreadmillEngine.rampReason = v }
        override var accumulatedMs: Long
            get() = this@TreadmillEngine.accumulatedMs
            set(v) { this@TreadmillEngine.accumulatedMs = v }
        override var activeSince: Long
            get() = this@TreadmillEngine.activeSince
            set(v) { this@TreadmillEngine.activeSince = v }
        override var phaseEndsAt: Long
            get() = this@TreadmillEngine.phaseEndsAt
            set(v) { this@TreadmillEngine.phaseEndsAt = v }
        override val lastBoardMode: Int? get() = this@TreadmillEngine.lastBoardMode
        override val lastBoardKph: Double get() = this@TreadmillEngine.lastBoardKph
        override val warmupMs: Long get() = activeWarmupMs
        override val warmupKph: Double get() = warmupKphProvider()
        override val minKph: Double get() = this@TreadmillEngine.minKph
        override val maxKph: Double get() = this@TreadmillEngine.maxKph
        override val stopDecelRate: Double get() = STOP_DECEL_KPH_PER_SEC
        override val stopEaseAboveKph: Double get() = STOP_EASE_ABOVE_KPH

        override fun queueWrite(w: Map<FitPro.Field, Double>?) = this@TreadmillEngine.queueWrite(w)
        override fun beginWindDown(rate: Double, floor: Double, why: String): Boolean =
            this@TreadmillEngine.beginWindDownLocked(rate, floor, why)
        override fun abortStart(why: String) = this@TreadmillEngine.abortStartLocked(why)
        override fun log(msg: String) { Log.i(TAG, msg) }
    }

    // =========================================================================
    // Public Engine Lifecycle & Commands
    // =========================================================================

    fun currentState(): EngineState = synchronized(stateLock) { snapshotLocked(boardOk = lastState.boardOk) }

    fun startDiscovery(onNeedPermission: (UsbDevice) -> Unit) {
        if (active) return
        active = true
        thread(name = "usb-wait") {
            var announced = false
            while (active && !polling) {
                val device = conn.findDevice()
                if (device == null) {
                    if (!announced) {
                        Log.e(TAG, "control board not on the USB bus — waiting")
                        announced = true
                    }
                    try { Thread.sleep(3000) } catch (_: InterruptedException) { return@thread }
                    continue
                }
                if (conn.hasPermission(device)) {
                    openDevice(device)
                    return@thread
                }
                onNeedPermission(device)
                return@thread
            }
        }
    }

    fun openDevice(device: UsbDevice) {
        if (!active || polling) return
        val err = conn.open(device)
        if (err != null) {
            Log.e(TAG, "USB open failed: $err")
            return
        }
        polling = true
        thread(name = "fitpro-poll") { pollLoop() }
    }

    fun stop() {
        active = false
        polling = false
        pollWake.release()
        conn.close()
    }

    fun startWorkout() = runCommand {
        if (dmk) return@runCommand
        resetSessionLocked()
        activeWarmupMs = warmupMsProvider()
        val now = SystemClock.elapsedRealtime()
        activeSince = now
        if (activeWarmupMs > 0L) {
            session = Session.WARMUP
            phaseEndsAt = now + activeWarmupMs
        } else {
            session = Session.ACTIVE
            phaseEndsAt = 0L
        }
        targetKph = 0.0
        targetGrade = 0.0
        rampTo = TreadmillLogic.snapHalfMph(warmupKphProvider()).coerceIn(minKph, maxKph)
        rampReason = "warmup"
        TreadmillLogic.beginStartCountdown(logicVars, now)
        Log.i(TAG, "workout started — counting down 3 s -> ${"%.1f".format(Locale.US, rampTo)} km/h")
    }

    fun skipWarmup() = runCommand {
        if (session != Session.WARMUP) return@runCommand
        session = Session.ACTIVE
        phaseEndsAt = 0L
        Log.i(TAG, "warm-up skipped")
    }

    fun skipCooldown() = runCommand {
        if (session != Session.COOLDOWN) return@runCommand
        requestFinishLocked()
    }

    fun pause() = runCommand {
        stopAskedAt = SystemClock.elapsedRealtime()
        TreadmillLogic.enterPaused(logicVars, fromBoard = false, reason = "stop pressed", nowMs = stopAskedAt)
    }

    fun resume() = runCommand {
        TreadmillLogic.beginResume(logicVars, fromBoard = false, nowMs = SystemClock.elapsedRealtime())
    }

    fun endWorkout(cooldownMs: Long) = runCommand {
        if (session == Session.SUMMARY || session == Session.WELCOME) return@runCommand
        countdown = Countdown.NONE
        countdownBoardMoving = false
        wantBoardRunning = false
        startFrame = null
        if (session == Session.PAUSED || cooldownMs <= 0L) {
            Log.i(TAG, "ending workout immediately")
            finishWorkoutLocked()
            return@runCommand
        }
        val now = SystemClock.elapsedRealtime()
        if (!Session.isMoving(session)) activeSince = now
        session = Session.COOLDOWN
        phaseEndsAt = now + cooldownMs
        pausedKph = 0.0
        rampTo = TreadmillLogic.snapHalfMph(warmupKphProvider()).coerceIn(minKph, maxKph)
        rampReason = "cooldown"
        targetGrade = 0.0
        queueWrite(mapOf(
            FitPro.Field.GRADE to 0.0,
            FitPro.Field.WORKOUT_MODE to FitPro.Mode.RUNNING.toDouble(),
        ))
        Log.i(TAG, "cooling down for ${cooldownMs / 1000}s")
    }

    fun home() = runCommand {
        countdown = Countdown.NONE
        countdownBoardMoving = false
        wantBoardRunning = false
        startFrame = null
        session = Session.WELCOME
        resetSessionLocked()
        val parked = stopping
        if (parked) {
            stopping = false
            parkDeckAndFanLocked()
        }
        targetKph = 0.0
        queueWrite(buildMap {
            put(FitPro.Field.KPH, 0.0)
            put(FitPro.Field.WORKOUT_MODE, FitPro.Mode.IDLE.toDouble())
            if (parked) put(FitPro.Field.GRADE, 0.0)
        })
    }

    fun stepSpeed(delta: Double) = runCommand {
        if (countdown == Countdown.RESUME) {
            pausedKph = TreadmillLogic.stepHalfMph(TreadmillLogic.resumeTargetKph(logicVars), delta)
                .coerceIn(minKph, maxKph)
            Log.i(TAG, "resume countdown: target adjusted to ${"%.2f".format(Locale.US, pausedKph)} km/h")
            return@runCommand
        }
        if (TreadmillLogic.startPending(logicVars)) return@runCommand
        if (!Session.isMoving(session) || dmk) return@runCommand
        rampTo = 0.0
        rampReason = ""
        var next = TreadmillLogic.stepHalfMph(targetKph, delta)
        next = if (next < minKph) (if (delta > 0) minKph else 0.0) else next
        targetKph = next.coerceIn(0.0, maxKph)
        queueWrite(mapOf(FitPro.Field.KPH to targetKph))
    }

    fun setSpeed(kph: Double) = runCommand {
        if (TreadmillLogic.startPending(logicVars)) return@runCommand
        if (!Session.isMoving(session) || dmk) return@runCommand
        rampTo = 0.0
        rampReason = ""
        targetKph = if (kph < minKph) 0.0 else kph.coerceIn(0.0, maxKph)
        queueWrite(mapOf(FitPro.Field.KPH to targetKph))
    }

    fun setResumeSpeed(kph: Double) = runCommand(wake = false) {
        if (session != Session.PAUSED || dmk) return@runCommand
        pausedKph = kph.coerceIn(minKph, maxKph)
        Log.i(TAG, "resume speed set to ${"%.2f".format(Locale.US, pausedKph)} km/h")
    }

    fun stepIncline(delta: Double) = runCommand {
        if (TreadmillLogic.startPending(logicVars)) return@runCommand
        if (levelling) levelling = false
        targetGrade = (targetGrade + delta).coerceIn(minGrade, maxGrade)
        queueWrite(mapOf(FitPro.Field.GRADE to targetGrade))
    }

    fun cycleFan() = runCommand {
        fanState = (fanState + 1) % 5
        queueWrite(mapOf(FitPro.Field.FAN_STATE to fanState.toDouble()))
    }

    fun setFan(level: Int) = runCommand {
        fanState = level.coerceIn(0, 4)
        queueWrite(mapOf(FitPro.Field.FAN_STATE to fanState.toDouble()))
    }

    fun ackSafetyKey() = runCommand(wake = false) {
        dmkLatched = false
        dmk = false
    }

    fun wakeState(): String {
        val awake = lastReplyMs > 0L &&
            SystemClock.elapsedRealtime() - lastReplyMs < SILENCE_MS &&
            synchronized(stateLock) { lastBoardMode != FitPro.Mode.SLEEP }
        return when {
            awake -> "awake"
            wakeAskedAt == 0L -> "asleep"
            SystemClock.elapsedRealtime() - wakeAskedAt < WAKE_WAIT_MS -> "waking"
            else -> "unreachable"
        }
    }

    fun wakeBoard() = runCommand(emitAfter = false) {
        wakeAskedAt = SystemClock.elapsedRealtime()
        lastReacquireMs = 0L
        queueWrite(mapOf(FitPro.Field.WORKOUT_MODE to FitPro.Mode.IDLE.toDouble()))
    }

    // =========================================================================
    // Internal State Transitions & Safety Enforcers (all called under stateLock)
    // =========================================================================

    private fun resetSessionLocked() {
        accumulatedMs = 0L
        activeSince = SystemClock.elapsedRealtime()
        armBaseline = true
        sessionDistance = 0.0
        sessionCalories = 0.0
        maxSpeed = 0.0
        maxIncline = 0.0
        inclineSum = 0.0
        samples = 0
        maxPulse = 0
        pulseSum = 0L
        pulseSamples = 0
    }

    private fun abortStartLocked(why: String) {
        Log.w(TAG, "start abandoned — $why")
        countdown = Countdown.NONE
        countdownBoardMoving = false
        wantBoardRunning = false
        startFrame = null
        rampTo = 0.0
        rampReason = ""
        targetKph = 0.0
        session = Session.WELCOME
        resetSessionLocked()
        queueWrite(null)
    }

    private fun beginWindDownLocked(rate: Double, floor: Double, why: String): Boolean {
        if (targetKph <= floor || dmk) return false
        stopping = true
        stopRate = rate
        stopFloor = floor
        stopSince = SystemClock.elapsedRealtime()
        rampTo = 0.0
        rampReason = "stopping"
        queueWrite(null)
        Log.i(TAG, "$why — winding down from ${"%.1f".format(Locale.US, targetKph)} km/h")
        return true
    }

    private fun requestFinishLocked() {
        beginWindDownLocked(DECEL_KPH_PER_SEC, 0.0, "workout ended")
        finishWorkoutLocked()
    }

    private fun finishWorkoutLocked() {
        stopAskedAt = SystemClock.elapsedRealtime()
        if (Session.isMoving(session)) {
            accumulatedMs += (stopAskedAt - activeSince).coerceAtLeast(0L)
        }
        session = Session.SUMMARY
        phaseEndsAt = 0L
        rampTo = 0.0
        pausedKph = 0.0
        if (stopping) return
        rampReason = ""
        targetKph = 0.0
        parkDeckAndFanLocked()
        queueWrite(mapOf(
            FitPro.Field.KPH to 0.0,
            FitPro.Field.GRADE to 0.0,
            FitPro.Field.WORKOUT_MODE to FitPro.Mode.PAUSE.toDouble(),
        ))
    }

    private fun parkDeckAndFanLocked() {
        targetGrade = 0.0
        queueWrite(mapOf(FitPro.Field.GRADE to 0.0))
        levelling = true
        levelNags = 0
        fanStopping = true
        fanOffNags = 0
    }

    private fun decelStepLocked(): Map<FitPro.Field, Double>? {
        if (!stopping) return null
        val step = stopRate * POLL_MS / 1000.0
        targetKph = (targetKph - step).coerceAtLeast(0.0)
        if (targetKph <= stopFloor || targetKph < minKph) {
            stopping = false
            rampTo = 0.0
            rampReason = ""
            targetKph = 0.0
            Log.i(TAG, "wind-down complete — commanding stop")
            if (session == Session.SUMMARY) parkDeckAndFanLocked()
            return mapOf(FitPro.Field.WORKOUT_MODE to FitPro.Mode.PAUSE.toDouble())
        }
        return mapOf(FitPro.Field.KPH to targetKph)
    }

    private fun rampStepLocked(): Map<FitPro.Field, Double>? {
        val goal = rampTo
        if (goal <= 0.0 || !Session.isMoving(session) || dmk || TreadmillLogic.startPending(logicVars)) return null
        val step = RAMP_KPH_PER_SEC * POLL_MS / 1000.0
        val done: Boolean
        if (targetKph < goal) {
            targetKph = (if (targetKph < minKph) minKph else targetKph + step).coerceAtMost(goal)
            done = targetKph >= goal
        } else {
            targetKph = (targetKph - step).coerceAtLeast(goal)
            done = targetKph <= goal
        }
        if (done) {
            rampTo = 0.0
            rampReason = ""
            Log.i(TAG, "ramp complete at ${"%.2f".format(Locale.US, targetKph)} km/h")
        }
        return mapOf(FitPro.Field.KPH to targetKph)
    }

    private fun boardDrivenKphLocked(): Double {
        if (SystemClock.elapsedRealtime() - stopAskedAt < STOP_GRACE_MS) return 0.0
        return if (TreadmillLogic.isBoardMoving(lastBoardMode)) lastBoardKph else 0.0
    }

    private fun beltStillKphLocked(): Double =
        maxOf(lastActualKph, idleBeltKph, boardDrivenKphLocked())

    private fun enforceStoppedLocked(actualKph: Double): Map<FitPro.Field, Double>? {
        if (Session.isMoving(session) || actualKph < STOPPED_KPH) return null
        if (stopping) {
            if (SystemClock.elapsedRealtime() - stopSince < WIND_DOWN_MAX_MS) return null
            stopping = false
            Log.w(TAG, "wind-down stuck after ${WIND_DOWN_MAX_MS / 1000}s — stopping belt outright")
        }
        stopNags++
        runawayPeakKph = maxOf(runawayPeakKph, actualKph)
        if (stopNags == 1) {
            runawayAtWall = System.currentTimeMillis()
            runawayAtUptime = SystemClock.elapsedRealtime()
            recordIncident("BELT RUNNING UNATTENDED at ${"%.1f".format(Locale.US, actualKph)} km/h " +
                "(session=${Session.name(session)}, boardMode=$lastBoardMode) — commanding stop")
        }
        if (stopNags == 1 || stopNags % 25 == 0) {
            Log.w(TAG, "belt moving at ${"%.1f".format(Locale.US, actualKph)} km/h outside workout (attempt $stopNags)")
        }
        return when (lastBoardMode) {
            FitPro.Mode.PAUSE, FitPro.Mode.RESULTS, FitPro.Mode.IDLE -> null
            else -> mapOf(FitPro.Field.WORKOUT_MODE to FitPro.Mode.PAUSE.toDouble())
        }
    }

    private fun enforceLevelLocked(actualGrade: Double): Map<FitPro.Field, Double>? {
        if (!levelling) return null
        if (Session.isMoving(session) || abs(actualGrade) < LEVEL_GRADE) {
            levelling = false
            return null
        }
        levelNags++
        return mapOf(FitPro.Field.GRADE to 0.0)
    }

    private fun enforceFanOffLocked(): Map<FitPro.Field, Double>? {
        if (!fanStopping) return null
        if (Session.isMoving(session)) { fanStopping = false; return null }
        if (fanReadable == true && fanState == 0) { fanStopping = false; return null }
        fanOffNags++
        if (fanOffNags > FAN_OFF_NAGS) { fanStopping = false; return null }
        fanState = 0
        return mapOf(FitPro.Field.FAN_STATE to 0.0)
    }

    private fun idleBeltSpeedLocked(rawDistance: Double) {
        if (Session.isMoving(session)) {
            idleOdoMetres = -1.0
            idleBeltKph = 0.0
            return
        }
        val now = SystemClock.elapsedRealtime()
        if (idleOdoMetres < 0.0 || rawDistance < idleOdoMetres) {
            idleOdoMetres = rawDistance
            idleOdoAt = now
            idleBeltKph = 0.0
            return
        }
        val moved = rawDistance - idleOdoMetres
        val dt = now - idleOdoAt
        if (moved >= IDLE_ODO_METRES) {
            idleBeltKph = if (dt > 0L) moved / (dt / 1000.0) * 3.6 else 0.0
            idleOdoMetres = rawDistance
            idleOdoAt = now
        } else if (moved <= 0.0 && dt > IDLE_STILL_MS) {
            idleBeltKph = 0.0
            idleOdoMetres = rawDistance
            idleOdoAt = now
        }
    }

    private fun advancePhaseLocked() {
        val now = SystemClock.elapsedRealtime()
        if (phaseEndsAt == 0L || TreadmillLogic.startPending(logicVars) || now < phaseEndsAt) return
        when (session) {
            Session.WARMUP -> {
                session = Session.ACTIVE
                phaseEndsAt = 0L
                Log.i(TAG, "warm-up complete")
            }
            Session.COOLDOWN -> requestFinishLocked()
        }
    }

    private fun elapsedSecLocked(): Double {
        val live = if (Session.isMoving(session) && !TreadmillLogic.startPending(logicVars)) {
            (SystemClock.elapsedRealtime() - activeSince).coerceAtLeast(0L)
        } else 0L
        return (accumulatedMs + live) / 1000.0
    }

    private fun phaseLeftSecLocked(): Double {
        if (phaseEndsAt == 0L) return 0.0
        if (TreadmillLogic.startPending(logicVars) && session == Session.WARMUP) return activeWarmupMs / 1000.0
        return ((phaseEndsAt - SystemClock.elapsedRealtime()) / 1000.0).coerceAtLeast(0.0)
    }

    private fun startInSecLocked(): Int =
        if (countdown != Countdown.NONE) {
            ((START_COUNTDOWN_MS - (SystemClock.elapsedRealtime() - countdownSince) + 999) / 1000)
                .toInt().coerceAtLeast(0)
        } else 0

    private fun avgPaceLocked(): Double {
        val secs = elapsedSecLocked()
        return if (secs > 1.0) sessionDistance / secs * 3.6 else 0.0
    }

    private fun snapshotLocked(boardOk: Boolean): EngineState = EngineState(
        session = session,
        speedKph = if (Session.isMoving(session)) targetKph else 0.0,
        targetSpeedKph = targetKph,
        actualInclinePct = lastActualGrade,
        targetInclinePct = targetGrade,
        distanceM = sessionDistance,
        elapsedSec = elapsedSecLocked(),
        caloriesKcal = sessionCalories,
        pulseBpm = lastState.pulseBpm,
        fanLevel = fanState,
        dmk = dmk,
        ramping = if (rampTo > 0.0) rampReason else "",
        phaseLeftSec = phaseLeftSecLocked(),
        awaitingStart = countdown != Countdown.NONE,
        startInSec = startInSecLocked(),
        resumeKph = if (session == Session.PAUSED) TreadmillLogic.resumeTargetKph(logicVars) else 0.0,
        avgSpeedKph = avgPaceLocked(),
        maxSpeedKph = maxSpeed,
        avgInclinePct = if (samples > 0) inclineSum / samples else 0.0,
        maxInclinePct = maxIncline,
        avgPulseBpm = if (pulseSamples > 0) (pulseSum / pulseSamples).toInt() else 0,
        maxPulseBpm = maxPulse,
        boardMode = lastBoardMode ?: -1,
        boardOk = boardOk,
        boardLocked = boardLocked,
        minKph = minKph,
        maxKph = maxKph,
        minGrade = minGrade,
        maxGrade = maxGrade,
        deviceId = deviceId,
    )

    private fun recordIncident(line: String) {
        try {
            val f = File(context.filesDir, "incidents.log")
            if (f.length() > 64 * 1024) f.delete()
            val stamp = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(Date())
            f.appendText("$stamp (up ${SystemClock.elapsedRealtime() / 1000}s) $line\n")
        } catch (e: Exception) {
            Log.w(TAG, "could not write incident record: ${e.message}")
        }
    }

    // =========================================================================
    // 5 Hz USB Poll Loop (sole writer/reader on FitProConnection)
    // =========================================================================

    private fun waitPoll() {
        try {
            pollWake.tryAcquire(POLL_MS, TimeUnit.MILLISECONDS)
        } catch (_: InterruptedException) {}
    }

    private fun parseTelemetry(reply: ByteArray): Map<FitPro.Field, Double> {
        val (kMax, gMin, gMax) = synchronized(stateLock) { Triple(maxKph, minGrade, maxGrade) }
        return FitPro.parse(reply, READS).filter { (f, value) ->
            when (f) {
                FitPro.Field.ACTUAL_KPH, FitPro.Field.KPH -> value >= 0.0 && value <= kMax + 0.5
                FitPro.Field.ACTUAL_INCLINE, FitPro.Field.GRADE -> value >= gMin - 0.5 && value <= gMax + 0.5
                else -> true
            }
        }
    }

    private fun emitCurrent(boardOk: Boolean) {
        val snap = synchronized(stateLock) { snapshotLocked(boardOk) }
        lastState = snap
        onState(snap)
    }

    private fun pollLoop() {
        if (!resolveDeviceId()) {
            Log.e(TAG, "board did not answer on device 4 or 2")
            polling = false
            return
        }
        unlockWithRetries()
        readLimits()
        readSleepConfig()
        readStartConfig()

        var sinceFan = 0L
        var rejects = 0

        while (active && polling) {
            /* Phase 0: 3 s pre-start / pre-resume countdown (read-only USB frames). */
            val holdingCountdown = synchronized(stateLock) {
                TreadmillLogic.tickCountdown(logicVars, SystemClock.elapsedRealtime(), START_COUNTDOWN_MS)
            }
            if (holdingCountdown) {
                val r = conn.exchange(FitPro.readWrite(deviceId, READS, emptyMap()))
                if (r != null && FitPro.rejectReason(r, READS) == null) {
                    lastReplyMs = SystemClock.elapsedRealtime()
                    val parsed = parseTelemetry(r)
                    if (parsed.isNotEmpty()) {
                        val pulse = pulseProvider(parsed[FitPro.Field.PULSE]?.toInt() ?: 0)
                        val snap = synchronized(stateLock) {
                            val bk = parsed[FitPro.Field.KPH]
                            if (countdown == Countdown.RESUME && countdownBoardMoving &&
                                bk != null && lastBoardKph > 0.0 && abs(bk - lastBoardKph) > 0.05) {
                                pausedKph = TreadmillLogic.normalizeBoardKph(bk).coerceIn(minKph, maxKph)
                                Log.i(TAG, "physical speed press during resume countdown -> ${"%.2f".format(Locale.US, pausedKph)} km/h")
                            }
                            accumulateLocked(parsed, pulse)
                        }
                        lastState = snap
                        onState(snap)
                    } else {
                        emitCurrent(boardOk = true)
                    }
                } else {
                    emitCurrent(boardOk = r != null)
                }
                waitPoll()
                continue
            }

            /* Phase 1: Select outbound command under stateLock + capture writeEpoch. */
            var queued: Map<FitPro.Field, Double>?
            var rest: Map<FitPro.Field, Double>? = null
            var writes: Map<FitPro.Field, Double>?
            val epochAtSend: Long
            synchronized(stateLock) {
                val bm = lastBoardMode
                val now = SystemClock.elapsedRealtime()
                if (bm == FitPro.Mode.PAUSE) { if (pausedAt == 0L) pausedAt = now } else pausedAt = 0L

                if (wantBoardRunning) {
                    if (dmk || !Session.isMoving(session) || TreadmillLogic.isBoardMoving(bm)) {
                        wantBoardRunning = false
                    } else if (pendingWrite == null && startFrame == null && bm != null) {
                        when (val nextMode = TreadmillLogic.nextStartMode(bm)) {
                            FitPro.Mode.RESUME -> {
                                pendingWrite = mapOf(FitPro.Field.WORKOUT_MODE to nextMode.toDouble())
                                Log.i(TAG, "mode: board in Pause -> sending Resume")
                            }
                            FitPro.Mode.IDLE -> {
                                pendingWrite = mapOf(FitPro.Field.WORKOUT_MODE to nextMode.toDouble())
                                Log.i(TAG, "mode: board in Results -> sending Idle before WarmUp")
                            }
                            FitPro.Mode.WARM_UP -> {
                                val kph = IFIT_START_KPH.coerceIn(minKph, maxKph)
                                targetKph = kph
                                startFrame = mapOf(
                                    FitPro.Field.KPH to kph,
                                    FitPro.Field.GRADE to targetGrade,
                                    FitPro.Field.WORKOUT_MODE to nextMode.toDouble(),
                                )
                                pendingWrite = startFrame
                                Log.i(TAG, "mode: board in Idle -> sending WarmUp at ${"%.2f".format(Locale.US, kph)} km/h")
                            }
                        }
                    }
                }

                val pw = pendingWrite
                if (pw != null && pw !== startFrame && bm != null) {
                    var w: Map<FitPro.Field, Double> = pw
                    val want = w[FitPro.Field.WORKOUT_MODE]?.toInt()
                    if (want != null && want == bm) w = w - FitPro.Field.WORKOUT_MODE
                    if (want == FitPro.Mode.PAUSE && (bm == FitPro.Mode.RESULTS || bm == FitPro.Mode.IDLE)) {
                        w = w - FitPro.Field.WORKOUT_MODE
                    }
                    val ending = want == null || want == FitPro.Mode.PAUSE ||
                                 want == FitPro.Mode.RESULTS || want == FitPro.Mode.IDLE
                    if ((bm == FitPro.Mode.PAUSE || bm == FitPro.Mode.RESULTS) && ending) {
                        w = w - FitPro.Field.KPH - FitPro.Field.GRADE
                    }
                    if (bm == FitPro.Mode.IDLE && ending && w[FitPro.Field.KPH] == 0.0) w = w - FitPro.Field.KPH
                    if (want == FitPro.Mode.IDLE && bm == FitPro.Mode.PAUSE) {
                        w = mapOf(FitPro.Field.WORKOUT_MODE to FitPro.Mode.RESULTS.toDouble())
                        idleAfterResults = true
                    }
                    if (w != pw) pendingWrite = if (w.isEmpty()) null else w
                }
                if (pendingWrite == null && !Session.isMoving(session) && session != Session.PAUSED &&
                    bm == FitPro.Mode.PAUSE && pausedAt != 0L && now - pausedAt > SETTLE_AFTER_PAUSE_MS) {
                    pendingWrite = mapOf(FitPro.Field.WORKOUT_MODE to FitPro.Mode.RESULTS.toDouble())
                    idleAfterResults = true
                }
                if (pendingWrite == null && idleAfterResults && bm == FitPro.Mode.RESULTS) {
                    pendingWrite = mapOf(
                        FitPro.Field.WORKOUT_MODE to FitPro.Mode.IDLE.toDouble(),
                        FitPro.Field.GRADE to 0.0,
                    )
                    idleAfterResults = false
                }

                queued = pendingWrite
                val q = queued
                if (q != null && q.size > 1 && q !== startFrame && q.containsKey(FitPro.Field.WORKOUT_MODE)) {
                    rest = q.filterKeys { it != FitPro.Field.WORKOUT_MODE }
                    queued = mapOf(FitPro.Field.WORKOUT_MODE to q.getValue(FitPro.Field.WORKOUT_MODE))
                }

                writes = enforceStoppedLocked(beltStillKphLocked())
                    ?: enforceLevelLocked(lastActualGrade)
                    ?: enforceFanOffLocked()
                    ?: queued ?: decelStepLocked() ?: rampStepLocked()

                if (writes != null) lastWriteMs = now
                epochAtSend = writeEpoch
            }

            /* Phase 2: Synchronous USB exchange outside stateLock. */
            val reply = conn.exchange(FitPro.readWrite(deviceId, READS, writes ?: emptyMap()))
            if (reply == null) {
                emitCurrent(boardOk = false)
                val quiet = SystemClock.elapsedRealtime() - lastReplyMs
                if (quiet > SILENCE_MS && SystemClock.elapsedRealtime() - lastReacquireMs > REACQUIRE_MS) {
                    reacquire()
                }
                waitPoll()
                continue
            }
            lastReplyMs = SystemClock.elapsedRealtime()

            if (FitPro.isSecurityBlock(reply)) {
                synchronized(stateLock) { boardLocked = true }
                if (unlockAttempts == 0 || SystemClock.elapsedRealtime() - lastUnlockMs > UNLOCK_RETRY_MS) {
                    unlockAttempts++
                    lastUnlockMs = SystemClock.elapsedRealtime()
                    Log.w(TAG, "board locked (attempt $unlockAttempts) — authenticating again")
                    if (unlockWithRetries()) {
                        rejects = 0
                        unlockAttempts = 0
                    }
                }
                emitCurrent(boardOk = true)
                waitPoll()
                continue
            }

            val why = FitPro.rejectReason(reply, READS)
            if (why != null) {
                if (rejects < 5 || rejects % 100 == 0) {
                    Log.w(TAG, "dropped frame ($why): ${FitPro.hex(reply)}")
                }
                rejects++
                synchronized(stateLock) {
                    val q = queued
                    if (writeEpoch != epochAtSend) {
                        writeTries = 0
                    } else if (q != null && writes === q) {
                        writeTries++
                        if (writeTries > WRITE_TRIES) {
                            Log.w(TAG, "giving up on write refused by board ($why): ${q.keys.joinToString { it.name }}")
                            writeTries = 0
                            val mode = q[FitPro.Field.WORKOUT_MODE]?.toInt()
                            if (mode == FitPro.Mode.RUNNING || mode == FitPro.Mode.WARM_UP || mode == FitPro.Mode.RESUME) {
                                startFrame = null
                                wantBoardRunning = false
                                if (accumulatedMs == 0L && pausedKph == 0.0) {
                                    abortStartLocked("board refused to start ($why)")
                                } else {
                                    TreadmillLogic.enterPaused(logicVars, fromBoard = true,
                                        reason = "board refused to resume ($why)", nowMs = SystemClock.elapsedRealtime())
                                }
                            } else {
                                pendingWrite = rest
                            }
                        }
                    }
                }
                emitCurrent(boardOk = false)
                waitPoll()
                continue
            }

            val v = parseTelemetry(reply)
            if (v.isEmpty()) { waitPoll(); continue }
            val pulse = pulseProvider(v[FitPro.Field.PULSE]?.toInt() ?: 0)

            /* Phase 3: Apply board frame under stateLock if epoch was not superseded. */
            val snap = synchronized(stateLock) {
                boardLocked = false
                writeTries = 0
                val q = queued
                if (writeEpoch == epochAtSend && q != null && writes === q) {
                    pendingWrite = rest
                    if (q === startFrame) {
                        startFrame = null
                        wantBoardRunning = false
                        pendingWrite = mapOf(FitPro.Field.WORKOUT_MODE to FitPro.Mode.RUNNING.toDouble())
                        Log.i(TAG, "start: board accepted WarmUp — sending Running")
                    } else if (q[FitPro.Field.WORKOUT_MODE] == FitPro.Mode.RESUME.toDouble() ||
                               q[FitPro.Field.WORKOUT_MODE] == FitPro.Mode.RUNNING.toDouble()) {
                        wantBoardRunning = false
                    }
                }

                if (writeEpoch == epochAtSend && writes == null &&
                    SystemClock.elapsedRealtime() - lastWriteMs > FOLLOW_SETTLE_MS) {
                    if (TreadmillLogic.isBoardMoving(v[FitPro.Field.WORKOUT_MODE]?.toInt())) {
                        v[FitPro.Field.KPH]?.let { targetKph = TreadmillLogic.normalizeBoardKph(it) }
                    }
                    v[FitPro.Field.GRADE]?.let { targetGrade = it }
                } else if (rampTo > 0.0 && Session.isMoving(session) && lastBoardKph > 0.0) {
                    val bk = v[FitPro.Field.KPH]
                    val override = bk != null && (
                        (targetKph < rampTo && (bk < lastBoardKph - 0.05 || bk > targetKph + 0.15)) ||
                        (targetKph > rampTo && (bk > lastBoardKph + 0.05 || bk < targetKph - 0.15))
                    )
                    if (override && bk != null) {
                        rampTo = 0.0
                        rampReason = ""
                        targetKph = TreadmillLogic.normalizeBoardKph(bk)
                        Log.i(TAG, "physical speed press during ramp — taking ${"%.2f".format(Locale.US, targetKph)} km/h")
                    }
                }

                accumulateLocked(v, pulse)
            }
            lastState = snap
            onState(snap)

            sinceFan += POLL_MS
            if (sinceFan >= FAN_EVERY_MS) { sinceFan = 0; readFan() }
            waitPoll()
        }
    }

    private fun accumulateLocked(v: Map<FitPro.Field, Double>, pulse: Int): EngineState {
        advancePhaseLocked()
        val boardMode = v[FitPro.Field.WORKOUT_MODE]?.toInt()
        val keyOut = boardMode == FitPro.Mode.DMK
        val prevBoardMode = lastBoardMode
        if (boardMode != null && boardMode != lastBoardMode) {
            Log.i(TAG, "board WorkoutMode -> $boardMode (${FitPro.Mode.name(boardMode)})")
            lastBoardMode = boardMode
        }
        if (boardMode != null && boardMode != FitPro.Mode.SLEEP) wakeAskedAt = 0L
        if (keyOut && !dmk) Log.w(TAG, "safety key removed")
        TreadmillLogic.applyBoardMode(logicVars, prevBoardMode, boardMode, SystemClock.elapsedRealtime())

        val rawDistance = v[FitPro.Field.DISTANCE] ?: 0.0
        SystemClock.elapsedRealtime().let { t ->
            if (t - lastOdoLog >= 1000L) {
                lastOdoLog = t
                Log.i(TAG, "odo: raw=${"%.1f".format(Locale.US, rawDistance)} m mode=$boardMode " +
                    "target=${"%.2f".format(Locale.US, v[FitPro.Field.KPH] ?: -1.0)} session=${Session.name(session)} " +
                    "idleBelt=${"%.2f".format(Locale.US, idleBeltKph)}")
            }
        }
        val rawCalories = v[FitPro.Field.CALORIES] ?: 0.0
        if (armBaseline) {
            baseDistance = rawDistance
            baseCalories = rawCalories
            armBaseline = false
        }

        lastActualKph = v[FitPro.Field.ACTUAL_KPH] ?: 0.0
        lastBoardKph = v[FitPro.Field.KPH] ?: 0.0
        idleBeltSpeedLocked(rawDistance)

        if (beltStillKphLocked() < STOPPED_KPH && stopNags > 0) {
            val ran = (SystemClock.elapsedRealtime() - runawayAtUptime) / 1000
            recordIncident("belt stopped after ${ran}s unattended, peak ${"%.1f".format(Locale.US, runawayPeakKph)} km/h")
            runawayPeakKph = 0.0
            stopNags = 0
        }

        val incline = v[FitPro.Field.ACTUAL_INCLINE] ?: 0.0
        lastActualGrade = incline
        if (levelNags > 0 && abs(incline) < LEVEL_GRADE) levelNags = 0

        val speed = if (Session.isMoving(session)) targetKph else 0.0
        if (Session.isMoving(session)) {
            baseDistance = TreadmillLogic.adjustedBaseline(rawDistance, baseDistance, sessionDistance)
            baseCalories = TreadmillLogic.adjustedBaseline(rawCalories, baseCalories, sessionCalories)
            sessionDistance = (rawDistance - baseDistance).coerceAtLeast(0.0)
            sessionCalories = (rawCalories - baseCalories).coerceAtLeast(0.0)
            if (speed > maxSpeed) maxSpeed = speed
            if (incline > maxIncline) maxIncline = incline
            inclineSum += incline
            samples++
            if (pulse > 0) {
                if (pulse > maxPulse) maxPulse = pulse
                pulseSum += pulse
                pulseSamples++
            }
        }

        return snapshotLocked(boardOk = true).copy(pulseBpm = pulse)
    }

    // =========================================================================
    // Board Handshake, Unlock, Limits, Fan & Reacquire (poll worker thread)
    // =========================================================================

    private fun resolveDeviceId(): Boolean {
        val probe = listOf(FitPro.Field.ACTUAL_KPH)
        for (candidate in listOf(FitPro.Dev.TREADMILL, FitPro.Dev.MAIN)) {
            val reply = conn.exchange(FitPro.readWrite(candidate, probe))
            if (reply != null && FitPro.rejectReason(reply, probe) == null) {
                deviceId = candidate
                return true
            }
            try { Thread.sleep(200) } catch (_: InterruptedException) { return false }
        }
        return false
    }

    private fun unlockBoard(): Boolean {
        val dev = FitPro.Dev.MAIN
        val id = conn.exchange(FitPro.command(dev, FitPro.Cmd.DEVICE_INFO))
            ?.let { FitPro.parseDeviceInfo(it) } ?: return false
        if (id.softwareVersion <= 75) {
            synchronized(stateLock) { boardLocked = false }
            return true
        }
        val sys = conn.exchange(FitPro.command(dev, FitPro.Cmd.SYSTEM_INFO, byteArrayOf(0, 0)))
            ?.let { FitPro.parseSystemInfo(it) } ?: return false
        val mlv = conn.exchange(FitPro.command(dev, FitPro.Cmd.VERSION_INFO, byteArrayOf(0, 0)))
            ?.let { FitPro.parseMasterLibraryVersion(it) } ?: return false

        val hash = FitPro.securityHash(id.serialNumber, sys.partNumber, sys.model)
        val reply = conn.exchange(FitPro.verifySecurity(dev, hash, mlv))
        if (reply == null || !FitPro.isValid(reply)) return false
        val status = reply[3].toInt() and 0xFF
        val ok = status == FitPro.Status.DONE
        synchronized(stateLock) { boardLocked = !ok }
        Log.i(TAG, "unlock: mlv=$mlv -> ${FitPro.Status.name(status)}")
        return ok
    }

    private fun unlockWithRetries(attempts: Int = 3): Boolean {
        for (i in 1..attempts) {
            if (unlockBoard()) return true
            try { Thread.sleep(300) } catch (_: InterruptedException) { return false }
        }
        Log.w(TAG, "unlock failed after $attempts attempts")
        return false
    }

    private fun readLimits() {
        val reply = conn.exchange(FitPro.readWrite(deviceId, LIMITS)) ?: return
        val v = FitPro.parse(reply, LIMITS)
        synchronized(stateLock) {
            v[FitPro.Field.MAX_KPH]?.let { if (it > 0) maxKph = it }
            v[FitPro.Field.MIN_KPH]?.let { if (it > 0) minKph = it }
            v[FitPro.Field.MAX_GRADE]?.let { if (it != 0.0) maxGrade = it }
            v[FitPro.Field.MIN_GRADE]?.let { minGrade = it }
            Log.i(TAG, "limits: $minKph..$maxKph km/h, $minGrade..$maxGrade %")
        }
    }

    private fun readSleepConfig() {
        for (f in SLEEP_FIELDS) {
            val one = listOf(f)
            val reply = conn.exchange(FitPro.readWrite(deviceId, one)) ?: continue
            if (FitPro.rejectReason(reply, one) != null) continue
            val value = FitPro.parse(reply, one)[f]
            Log.i(TAG, "sleep: ${f.name} = $value")
            if (f == FitPro.Field.IDLE_MODE_LOCKOUT && value != null && value != 0.0) {
                val clear = conn.exchange(FitPro.readWrite(deviceId, emptyList(), mapOf(f to 0.0)))
                val st = clear?.let { FitPro.Status.name(it[3].toInt() and 0xFF) } ?: "noAnswer"
                Log.i(TAG, "sleep: clearing IDLE_MODE_LOCKOUT -> $st")
            }
        }
    }

    private fun readStartConfig() {
        val reply = conn.exchange(FitPro.readWrite(deviceId, REQUIRE_START_READ)) ?: return
        if (FitPro.rejectReason(reply, REQUIRE_START_READ) != null) return
        requireStart = (FitPro.parse(reply, REQUIRE_START_READ)[FitPro.Field.REQUIRE_START_REQUESTED] ?: 0.0) != 0.0
        if (requireStart) clearIdleLockout()
    }

    private fun clearIdleLockout() {
        val one = listOf(FitPro.Field.IDLE_MODE_LOCKOUT)
        val r = conn.exchange(FitPro.readWrite(deviceId, one)) ?: return
        if (FitPro.rejectReason(r, one) != null) return
        val before = FitPro.parse(r, one)[FitPro.Field.IDLE_MODE_LOCKOUT] ?: return
        if (before == 0.0) return
        conn.exchange(FitPro.readWrite(deviceId, emptyList(), mapOf(FitPro.Field.IDLE_MODE_LOCKOUT to 0.0)))
    }

    private fun readFan() {
        if (synchronized(stateLock) { fanReadable == false }) return
        val reply = conn.exchange(FitPro.readWrite(deviceId, FAN_READ)) ?: return
        val why = FitPro.rejectReason(reply, FAN_READ)
        if (why != null) {
            synchronized(stateLock) {
                if (fanReadable == null) {
                    fanReadable = false
                    Log.i(TAG, "fan: board does not report FAN_STATE ($why)")
                }
            }
            return
        }
        val v = FitPro.parse(reply, FAN_READ)[FitPro.Field.FAN_STATE] ?: return
        synchronized(stateLock) {
            if (fanReadable == null) fanReadable = true
            if (SystemClock.elapsedRealtime() - lastWriteMs <= FOLLOW_SETTLE_MS) return
            val level = v.toInt().coerceIn(0, 4)
            if (level != fanState) fanState = level
        }
    }

    private fun reacquire(): Boolean {
        lastReacquireMs = SystemClock.elapsedRealtime()
        val device = conn.findDevice() ?: return false
        if (!conn.hasPermission(device)) return false
        conn.close()
        if (conn.open(device) != null) return false
        if (!resolveDeviceId()) return false
        lastReplyMs = SystemClock.elapsedRealtime()
        unlockWithRetries()
        return true
    }
}
