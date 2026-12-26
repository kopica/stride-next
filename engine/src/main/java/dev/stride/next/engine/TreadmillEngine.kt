package dev.stride.next.engine

import dev.stride.next.engine.TreadmillLogic.Countdown
import dev.stride.next.engine.TreadmillLogic.Session
import java.util.Locale
import kotlin.concurrent.thread
import kotlin.math.abs
import kotlin.math.round

/**
 * Sealed Hardware & Safety Engine for the FitPro treadmill (`:engine` pure JVM module).
 *
 * Owns the transport firewall, 5 Hz poll loop, `VerifySecurity` unlock, `IDLE_MODE_LOCKOUT`
 * clearing, sleep/wake recovery, physical button precedence (including `Read-Then-Write`
 * ramp steps and stopped-belt `KeyObject` probing), safety-key (`DMK`) latch, immediate 0 ms
 * STOP, fast `status:failed` mode resync (`WRITE_TRIES = 2`), and unattended-belt/level/fan
 * safety enforcers.
 *
 * Zero Android, WebView, BLE, or UI dependencies: `:app` interacts exclusively through
 * [TreadmillController] and consumes immutable [EngineState] snapshots.
 */
class TreadmillEngine(
    rawTransport: FitProTransport,
    private val clock: EngineClock = JvmSystemEngineClock(),
    private val logger: EngineLogger = EngineLogger.NoOp,
    val flightRecorder: FlightRecorder = FlightRecorder(),
    private val keyObjectStopDetector: KeyObjectStopDetector = KeyObjectStopDetector.KeyCodeU16(),
    strictFirewall: Boolean = false,
    private val warmupMsProvider: () -> Long = { 120_000L },
    private val warmupKphProvider: () -> Double = { 3.0 },
    private val pulseProvider: (boardPulse: Int) -> Int = { it },
    private val onState: (EngineState) -> Unit = {},
) : TreadmillController {

    companion object {
        const val POLL_MS = 200L
        const val COUNTDOWN_POLL_MS = 100L
        const val MAX_WARMUP_KPH = 6.0
        const val UNLOCK_RETRY_MS = 2000L
        const val FOLLOW_SETTLE_MS = 1200L
        const val FAN_EVERY_MS = 1000L
        const val KEY_PROBE_IDLE_EVERY_MS = 400L
        const val FAN_OFF_NAGS = 25
        const val WRITE_TRIES = 2
        const val SILENCE_MS = 5_000L
        const val REACQUIRE_MS = 5_000L
        const val WAKE_WAIT_MS = 8_000L
        const val RAMP_KPH_PER_SEC = 1.0
        const val DECEL_KPH_PER_SEC = 2.0
        const val WIND_DOWN_MAX_MS = 10_000L
        const val STOPPED_KPH = 0.3
        const val IDLE_ODO_METRES = 2.0
        const val IDLE_STILL_MS = 4_000L
        const val LEVEL_GRADE = 0.5
        const val START_COUNTDOWN_MS = 3_000L
        const val IFIT_START_KPH = 1.6
        const val SETTLE_AFTER_PAUSE_MS = 3_000L
        const val STOP_GRACE_MS = 3_000L
        const val RAMP_ECHO_TOLERANCE_KPH = 0.05

        internal val TELEMETRY = listOf(
            FitPro.Field.ACTUAL_KPH,
            FitPro.Field.ACTUAL_INCLINE,
            FitPro.Field.WORKOUT_MODE,
            FitPro.Field.DISTANCE,
            FitPro.Field.CURRENT_TIME,
            FitPro.Field.PULSE,
            FitPro.Field.CALORIES,
            FitPro.Field.RPM,
        )
        internal val READS = listOf(FitPro.Field.KPH, FitPro.Field.GRADE) + TELEMETRY
        internal val LIMITS = listOf(
            FitPro.Field.MIN_KPH, FitPro.Field.MAX_KPH,
            FitPro.Field.MIN_GRADE, FitPro.Field.MAX_GRADE,
        )
        internal val FAN_READ = listOf(FitPro.Field.FAN_STATE)
        internal val SLEEP_FIELDS = listOf(
            FitPro.Field.IDLE_TIMEOUT,
            FitPro.Field.IDLE_MODE_LOCKOUT,
            FitPro.Field.SLEEP_TIMER_STATE,
        )
        internal val REQUIRE_START_READ = listOf(FitPro.Field.REQUIRE_START_REQUESTED)
    }

    private val stateLock = Any()

    private val conn: FitProTransport = SafetyFrameFirewall(
        delegate = rawTransport,
        clock = clock,
        recorder = flightRecorder,
        logger = logger,
        strictThrow = strictFirewall,
        dmkLatchedProvider = { synchronized(stateLock) { dmkLatched } },
        limitsProvider = {
            synchronized(stateLock) {
                SafetyFrameFirewall.HardwareLimits(minKph, maxKph, minGrade, maxGrade)
            }
        },
    )

    private var writeEpoch = 0L

    private val pollStartLock = Any()
    private val publishLock = Any()
    private var stateSeq = 0L
    private var lastPublishedSeq = 0L

    @Volatile private var active = false
    @Volatile private var polling = false
    @Volatile private var deviceId: Byte = FitPro.Dev.TREADMILL

    // Poll-worker state (shared between pollLoop() and single-threaded JUnit tickOnce())
    private var sinceFanMs = 0L
    private var sinceIdleProbeMs = 0L
    private var rejects = 0
    private var keyObjectDevice: Byte? = null
    private var lastKeyObjectBytes: ByteArray? = null

    // --- Guarded by stateLock ---
    private var session = Session.WELCOME
    private var dmk = false
    private var dmkLatched = false
    private var targetKph = 0.0
    private var targetGrade = 0.0
    private var fanState = 0
    private var pendingWrite: Map<FitPro.Field, Double>? = null
    private var startStepWrite: Map<FitPro.Field, Double>? = null
    private var forcedResultsForRestart = false
    private var countdown = Countdown.NONE
    private var countdownSince = 0L
    private var countdownBoardMoving = false
    private var wantBoardRunning = false
    private var startFrame: Map<FitPro.Field, Double>? = null
    private var pausedKph = 0.0
    private var rampTo = 0.0
    private var rampReason = ""
    /** Last `KPH` value confirmed on the board (either written by us or observed after a mode change). */
    private var lastExpectedBoardKph: Double? = null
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
    private var fanOffConfirmed = false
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

    private fun safeWarmupMs(): Long = warmupMsProvider().coerceIn(0L, 3_600_000L)

    private fun safeWarmupKphLocked(): Double {
        val cap = maxOf(minKph, minOf(maxKph, MAX_WARMUP_KPH))
        val raw = warmupKphProvider()
        val fallback = 3.0.coerceIn(minKph, cap)
        return if (raw.isFinite() && raw > 0.0) raw.coerceIn(minKph, cap) else fallback
    }

    private fun safePulse(boardPulse: Int): Int =
        try {
            pulseProvider(boardPulse).coerceIn(0, 260)
        } catch (_: Exception) {
            boardPulse.coerceIn(0, 260)
        }

    private fun queueWrite(w: Map<FitPro.Field, Double>?) {
        pendingWrite = w
        startStepWrite = null
        if (w == null || !w.containsKey(FitPro.Field.WORKOUT_MODE)) {
            forcedResultsForRestart = false
        }
        writeEpoch++
    }

    private fun publishState(snap: EngineState, seq: Long) {
        synchronized(publishLock) {
            if (seq < lastPublishedSeq) return
            lastPublishedSeq = seq
            lastState = snap
            flightRecorder.recordStateIfChanged(clock.elapsedMs(), clock.wallMs(), snap)
            onState(snap)
        }
    }

    private inline fun runCommand(
        cmdName: String,
        cmdDetail: String = "",
        emitAfter: Boolean = true,
        wake: Boolean = true,
        block: () -> Unit,
    ) {
        flightRecorder.recordCommand(clock.elapsedMs(), clock.wallMs(), cmdName, cmdDetail)
        val emitted = synchronized(stateLock) {
            block()
            if (emitAfter) (++stateSeq) to snapshotLocked(boardOk = lastState.boardOk) else null
        }
        if (emitted != null) publishState(emitted.second, emitted.first)
        if (wake) clock.wakePoll()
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
        override val warmupKph: Double get() = safeWarmupKphLocked()
        override val minKph: Double get() = this@TreadmillEngine.minKph
        override val maxKph: Double get() = this@TreadmillEngine.maxKph

        override fun queueWrite(w: Map<FitPro.Field, Double>?) = this@TreadmillEngine.queueWrite(w)
        override fun abortStart(why: String) = this@TreadmillEngine.abortStartLocked(why)
        override fun finishFromBoard(reason: String, nowMs: Long) =
            this@TreadmillEngine.finishFromBoardLocked(reason, nowMs)
        override fun log(msg: String) { logger.info(msg) }
    }

    // =========================================================================
    // Public TreadmillController Lifecycle & Sanitized Commands
    // =========================================================================

    override fun currentState(): EngineState =
        synchronized(stateLock) { snapshotLocked(boardOk = lastState.boardOk) }

    override fun startPolling() {
        synchronized(pollStartLock) {
            if (polling) return
            active = true
            polling = true
            thread(name = "fitpro-poll") { pollLoop() }
        }
    }

    override fun stop() {
        flightRecorder.recordCommand(clock.elapsedMs(), clock.wallMs(), "stop")
        active = false
        polling = false
        clock.wakePoll()
        conn.close()
    }

    override fun dumpFlightBox(reason: String): String? = flightRecorder.dump(reason)

    override fun startWorkout() = runCommand("startWorkout") {
        if (dmk) return@runCommand
        resetSessionLocked()
        activeWarmupMs = safeWarmupMs()
        val now = clock.elapsedMs()
        activeSince = now
        if (activeWarmupMs > 0L) {
            session = Session.WARMUP
            phaseEndsAt = now + activeWarmupMs
        } else {
            session = Session.ACTIVE
            phaseEndsAt = 0L
        }
        targetKph = 0.0
        targetGrade = 0.0.coerceIn(minGrade, maxGrade)
        lastExpectedBoardKph = null
        rampTo = TreadmillLogic.snapHalfMph(safeWarmupKphLocked()).coerceIn(minKph, maxKph)
        rampReason = "warmup"
        TreadmillLogic.beginStartCountdown(logicVars, now)
        logger.info("workout started — counting down 3 s -> ${"%.1f".format(Locale.US, rampTo)} km/h")
    }

    override fun skipWarmup() = runCommand("skipWarmup") {
        if (session != Session.WARMUP) return@runCommand
        session = Session.ACTIVE
        phaseEndsAt = 0L
        logger.info("warm-up skipped")
    }

    override fun skipCooldown() = runCommand("skipCooldown") {
        if (session != Session.COOLDOWN) return@runCommand
        requestFinishLocked()
    }

    override fun pause() = runCommand("pause") {
        stopAskedAt = clock.elapsedMs()
        lastExpectedBoardKph = null
        TreadmillLogic.enterPaused(logicVars, fromBoard = false, reason = "stop pressed", nowMs = stopAskedAt)
    }

    override fun resume() = runCommand("resume") {
        lastExpectedBoardKph = null
        if (TreadmillLogic.beginResume(logicVars, fromBoard = false, nowMs = clock.elapsedMs())) {
            if (countdown == Countdown.NONE && TreadmillLogic.isBoardMoving(lastBoardMode) && lastBoardKph > 0.0) {
                lastExpectedBoardKph = lastBoardKph
            }
        }
    }

    override fun endWorkout(cooldownMs: Long) {
        val safeCooldown = cooldownMs.coerceIn(0L, 3_600_000L)
        runCommand("endWorkout", "cooldownMs=$safeCooldown") {
            if (session == Session.SUMMARY || session == Session.WELCOME) return@runCommand
            countdown = Countdown.NONE
            countdownBoardMoving = false
            wantBoardRunning = false
            startFrame = null
            startStepWrite = null
            forcedResultsForRestart = false
            if (session == Session.PAUSED || safeCooldown <= 0L || dmk) {
                logger.info("ending workout immediately")
                finishWorkoutLocked()
                return@runCommand
            }
            val now = clock.elapsedMs()
            if (!Session.isMoving(session)) activeSince = now
            session = Session.COOLDOWN
            phaseEndsAt = now + safeCooldown
            pausedKph = 0.0
            rampTo = TreadmillLogic.snapHalfMph(safeWarmupKphLocked()).coerceIn(minKph, maxKph)
            rampReason = "cooldown"
            targetGrade = 0.0.coerceIn(minGrade, maxGrade)
            if (TreadmillLogic.isBoardMoving(lastBoardMode)) {
                queueWrite(mapOf(FitPro.Field.GRADE to targetGrade))
            } else {
                lastExpectedBoardKph = null
                wantBoardRunning = true
                queueWrite(mapOf(FitPro.Field.GRADE to targetGrade))
            }
            logger.info("cooling down for ${safeCooldown / 1000}s")
        }
    }

    override fun home() = runCommand("home") {
        countdown = Countdown.NONE
        countdownBoardMoving = false
        wantBoardRunning = false
        startFrame = null
        startStepWrite = null
        forcedResultsForRestart = false
        lastExpectedBoardKph = null
        session = Session.WELCOME
        resetSessionLocked()
        val parked = stopping
        if (parked) {
            stopping = false
            parkDeckAndFanLocked()
        }
        targetKph = 0.0
        val zeroGrade = 0.0.coerceIn(minGrade, maxGrade)
        queueWrite(buildMap {
            put(FitPro.Field.WORKOUT_MODE, FitPro.Mode.IDLE.toDouble())
            if (parked) put(FitPro.Field.GRADE, zeroGrade)
        })
    }

    override fun stepSpeed(delta: Double) {
        if (!delta.isFinite() || delta == 0.0) {
            flightRecorder.recordCommand(clock.elapsedMs(), clock.wallMs(), "stepSpeed", "REJECTED:$delta")
            return
        }
        runCommand("stepSpeed", "delta=${"%.2f".format(Locale.US, delta)}") {
            if (countdown == Countdown.RESUME) {
                pausedKph = TreadmillLogic.stepHalfMph(TreadmillLogic.resumeTargetKph(logicVars), delta)
                    .coerceIn(minKph, maxKph)
                logger.info("resume countdown: target adjusted to ${"%.2f".format(Locale.US, pausedKph)} km/h")
                return@runCommand
            }
            if (TreadmillLogic.startPending(logicVars)) return@runCommand
            if (!Session.isMoving(session) || dmk) return@runCommand
            rampTo = 0.0
            rampReason = ""
            val next = TreadmillLogic.stepHalfMph(targetKph, delta).coerceIn(minKph, maxKph)
            if (abs(next - targetKph) < 1e-6) return@runCommand
            targetKph = next
            queueWrite(mapOf(FitPro.Field.KPH to targetKph))
        }
    }

    override fun setSpeed(kph: Double) {
        if (!kph.isFinite() || kph < 0.0) {
            flightRecorder.recordCommand(clock.elapsedMs(), clock.wallMs(), "setSpeed", "REJECTED:$kph")
            return
        }
        runCommand("setSpeed", "kph=${"%.2f".format(Locale.US, kph)}") {
            if (TreadmillLogic.startPending(logicVars)) return@runCommand
            if (!Session.isMoving(session) || dmk) return@runCommand
            rampTo = 0.0
            rampReason = ""
            targetKph = kph.coerceIn(minKph, maxKph)
            queueWrite(mapOf(FitPro.Field.KPH to targetKph))
        }
    }

    override fun setResumeSpeed(kph: Double) {
        if (!kph.isFinite() || kph <= 0.0) {
            flightRecorder.recordCommand(clock.elapsedMs(), clock.wallMs(), "setResumeSpeed", "REJECTED:$kph")
            return
        }
        runCommand("setResumeSpeed", "kph=${"%.2f".format(Locale.US, kph)}", wake = false) {
            if (session != Session.PAUSED || dmk) return@runCommand
            pausedKph = kph.coerceIn(minKph, maxKph)
            logger.info("resume speed set to ${"%.2f".format(Locale.US, pausedKph)} km/h")
        }
    }

    override fun stepIncline(delta: Double) {
        if (!delta.isFinite() || delta == 0.0) {
            flightRecorder.recordCommand(clock.elapsedMs(), clock.wallMs(), "stepIncline", "REJECTED:$delta")
            return
        }
        runCommand("stepIncline", "delta=${"%.2f".format(Locale.US, delta)}") {
            if (TreadmillLogic.startPending(logicVars)) return@runCommand
            if (levelling) levelling = false
            targetGrade = (targetGrade + delta).coerceIn(minGrade, maxGrade)
            queueWrite(mapOf(FitPro.Field.GRADE to targetGrade))
        }
    }

    override fun cycleFan() = runCommand("cycleFan") {
        fanState = (fanState + 1) % 5
        fanOffConfirmed = (fanState == 0)
        queueWrite(mapOf(FitPro.Field.FAN_STATE to fanState.toDouble()))
    }

    override fun setFan(level: Int) = runCommand("setFan", "level=$level") {
        fanState = level.coerceIn(0, 4)
        fanOffConfirmed = (fanState == 0)
        queueWrite(mapOf(FitPro.Field.FAN_STATE to fanState.toDouble()))
    }

    override fun ackSafetyKey() = runCommand("ackSafetyKey", wake = false) {
        dmkLatched = false
        dmk = false
    }

    override fun wakeState(): String {
        val now = clock.elapsedMs()
        val awake = lastReplyMs > 0L &&
            now - lastReplyMs < SILENCE_MS &&
            synchronized(stateLock) { lastBoardMode != FitPro.Mode.SLEEP }
        return when {
            awake -> "awake"
            wakeAskedAt == 0L -> "asleep"
            now - wakeAskedAt < WAKE_WAIT_MS -> "waking"
            else -> "unreachable"
        }
    }

    override fun wakeBoard() = runCommand("wakeBoard", emitAfter = false) {
        wakeAskedAt = clock.elapsedMs()
        lastReacquireMs = 0L
        queueWrite(mapOf(FitPro.Field.WORKOUT_MODE to FitPro.Mode.IDLE.toDouble()))
    }

    // =========================================================================
    // Internal State Transitions & Safety Enforcers (all called under stateLock)
    // =========================================================================

    private fun resetSessionLocked() {
        accumulatedMs = 0L
        activeSince = clock.elapsedMs()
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
        logger.warn("start abandoned — $why")
        countdown = Countdown.NONE
        countdownBoardMoving = false
        wantBoardRunning = false
        startFrame = null
        startStepWrite = null
        forcedResultsForRestart = false
        lastExpectedBoardKph = null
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
        stopSince = clock.elapsedMs()
        rampTo = 0.0
        rampReason = "stopping"
        queueWrite(null)
        logger.info("$why — winding down from ${"%.1f".format(Locale.US, targetKph)} km/h")
        return true
    }

    private fun requestFinishLocked() {
        beginWindDownLocked(DECEL_KPH_PER_SEC, 0.0, "workout ended")
        finishWorkoutLocked()
    }

    private fun finishWorkoutLocked() {
        stopAskedAt = clock.elapsedMs()
        if (Session.isMoving(session)) {
            accumulatedMs += (stopAskedAt - activeSince).coerceAtLeast(0L)
        }
        session = Session.SUMMARY
        phaseEndsAt = 0L
        rampTo = 0.0
        pausedKph = 0.0
        lastExpectedBoardKph = null
        if (stopping) return
        rampReason = ""
        targetKph = 0.0
        parkDeckAndFanLocked()
        queueWrite(mapOf(FitPro.Field.WORKOUT_MODE to FitPro.Mode.PAUSE.toDouble()))
    }

    private fun finishFromBoardLocked(reason: String, nowMs: Long) {
        stopAskedAt = nowMs
        countdown = Countdown.NONE
        countdownBoardMoving = false
        wantBoardRunning = false
        startFrame = null
        startStepWrite = null
        forcedResultsForRestart = false
        stopping = false
        session = Session.SUMMARY
        phaseEndsAt = 0L
        rampTo = 0.0
        rampReason = ""
        pausedKph = 0.0
        targetKph = 0.0
        lastExpectedBoardKph = null
        parkDeckAndFanLocked()
        if (lastBoardMode == FitPro.Mode.RESULTS) {
            queueWrite(null)
            idleAfterResults = true
        }
        logger.info("workout finished from board — $reason")
    }

    private fun parkDeckAndFanLocked() {
        val zeroGrade = 0.0.coerceIn(minGrade, maxGrade)
        targetGrade = zeroGrade
        queueWrite(mapOf(FitPro.Field.GRADE to zeroGrade))
        levelling = true
        levelNags = 0
        fanStopping = true
        fanOffNags = 0
        fanOffConfirmed = false
    }

    private fun decelStepLocked(): Map<FitPro.Field, Double>? {
        if (!stopping) return null
        if (!targetKph.isFinite()) targetKph = 0.0
        val step = stopRate * POLL_MS / 1000.0
        targetKph = (targetKph - step).coerceAtLeast(0.0)
        if (targetKph <= stopFloor || targetKph < minKph) {
            stopping = false
            rampTo = 0.0
            rampReason = ""
            targetKph = 0.0
            lastExpectedBoardKph = null
            logger.info("wind-down complete — commanding stop")
            if (session == Session.SUMMARY) parkDeckAndFanLocked()
            return mapOf(FitPro.Field.WORKOUT_MODE to FitPro.Mode.PAUSE.toDouble())
        }
        return mapOf(FitPro.Field.KPH to targetKph)
    }

    private fun isPureRampCandidateLocked(
        enforcerWrite: Map<FitPro.Field, Double>?,
        queuedWrite: Map<FitPro.Field, Double>?,
    ): Boolean {
        if (enforcerWrite != null || queuedWrite != null || stopping) return false
        return rampTo > 0.0 && Session.isMoving(session) && !dmk && !dmkLatched &&
            !TreadmillLogic.startPending(logicVars)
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
        targetKph = targetKph.coerceIn(minKph, maxKph)
        if (done) {
            rampTo = 0.0
            rampReason = ""
            logger.info("ramp complete at ${"%.2f".format(Locale.US, targetKph)} km/h")
        }
        return mapOf(FitPro.Field.KPH to targetKph)
    }

    private fun boardDrivenKphLocked(): Double {
        if (clock.elapsedMs() - stopAskedAt < STOP_GRACE_MS) return 0.0
        return if (TreadmillLogic.isBoardMoving(lastBoardMode)) lastBoardKph else 0.0
    }

    private fun beltStillKphLocked(): Double =
        maxOf(lastActualKph, idleBeltKph, boardDrivenKphLocked())

    private fun enforceStoppedLocked(actualKph: Double): Map<FitPro.Field, Double>? {
        if (Session.isMoving(session) || actualKph < STOPPED_KPH) return null
        if (stopping) {
            if (clock.elapsedMs() - stopSince < WIND_DOWN_MAX_MS) return null
            stopping = false
            logger.warn("wind-down stuck after ${WIND_DOWN_MAX_MS / 1000}s — stopping belt outright")
        }
        stopNags++
        runawayPeakKph = maxOf(runawayPeakKph, actualKph)
        if (stopNags == 1) {
            runawayAtUptime = clock.elapsedMs()
            flightRecorder.recordIncident(
                monoMs = runawayAtUptime,
                wallMs = clock.wallMs(),
                line = "BELT RUNNING UNATTENDED at ${"%.1f".format(Locale.US, actualKph)} km/h " +
                    "(session=${Session.name(session)}, boardMode=$lastBoardMode) — commanding stop",
            )
        }
        if (stopNags == 1 || stopNags % 25 == 0) {
            logger.warn("belt moving at ${"%.1f".format(Locale.US, actualKph)} km/h outside workout (attempt $stopNags)")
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
        return mapOf(FitPro.Field.GRADE to 0.0.coerceIn(minGrade, maxGrade))
    }

    private fun enforceFanOffLocked(): Map<FitPro.Field, Double>? {
        if (!fanStopping) return null
        if (Session.isMoving(session)) { fanStopping = false; return null }
        if (fanReadable == false) { fanStopping = false; return null }
        if (fanReadable == true && fanOffConfirmed) { fanStopping = false; return null }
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
        val now = clock.elapsedMs()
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
        val now = clock.elapsedMs()
        if (phaseEndsAt == 0L || TreadmillLogic.startPending(logicVars) || now < phaseEndsAt) return
        when (session) {
            Session.WARMUP -> {
                session = Session.ACTIVE
                phaseEndsAt = 0L
                logger.info("warm-up complete")
            }
            Session.COOLDOWN -> requestFinishLocked()
        }
    }

    private fun elapsedSecLocked(): Double {
        val live = if (Session.isMoving(session) && !TreadmillLogic.startPending(logicVars)) {
            (clock.elapsedMs() - activeSince).coerceAtLeast(0L)
        } else 0L
        return (accumulatedMs + live) / 1000.0
    }

    private fun phaseLeftSecLocked(): Double {
        if (phaseEndsAt == 0L) return 0.0
        if (TreadmillLogic.startPending(logicVars) && session == Session.WARMUP) return activeWarmupMs / 1000.0
        return ((phaseEndsAt - clock.elapsedMs()) / 1000.0).coerceAtLeast(0.0)
    }

    private fun startInSecLocked(): Int =
        if (countdown != Countdown.NONE) {
            ((START_COUNTDOWN_MS - (clock.elapsedMs() - countdownSince) + 999) / 1000)
                .toInt().coerceAtLeast(0)
        } else 0

    private fun avgPaceLocked(): Double {
        val secs = elapsedSecLocked()
        return if (secs > 1.0) sessionDistance / secs * 3.6 else 0.0
    }

    private fun selectedSpeedKphLocked(): Double = when {
        !Session.isMoving(session) -> 0.0
        countdown == Countdown.RESUME -> TreadmillLogic.resumeTargetKph(logicVars)
        rampTo > 0.0 -> rampTo
        else -> targetKph
    }

    private fun snapshotLocked(boardOk: Boolean): EngineState = EngineState(
        session = session,
        speedKph = if (Session.isMoving(session)) targetKph else 0.0,
        targetSpeedKph = targetKph,
        selectedSpeedKph = selectedSpeedKphLocked(),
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

    // =========================================================================
    // 5 Hz Poll Loop & Deterministic Single-Tick Execution (`tickOnce`)
    // =========================================================================

    private fun parseTelemetry(reply: ByteArray): Map<FitPro.Field, Double> {
        val (kMax, gMin, gMax) = synchronized(stateLock) { Triple(maxKph, minGrade, maxGrade) }
        return FitPro.parse(reply, READS).filter { (f, value) ->
            when (f) {
                FitPro.Field.ACTUAL_KPH, FitPro.Field.KPH -> value.isFinite() && value >= 0.0 && value <= kMax + 0.5
                FitPro.Field.ACTUAL_INCLINE, FitPro.Field.GRADE -> value.isFinite() && value >= gMin - 0.5 && value <= gMax + 0.5
                else -> value.isFinite()
            }
        }
    }

    private fun emitCurrent(boardOk: Boolean) {
        val emitted = synchronized(stateLock) { (++stateSeq) to snapshotLocked(boardOk) }
        publishState(emitted.second, emitted.first)
    }

    private fun handleNullReply() {
        emitCurrent(boardOk = false)
        val now = clock.elapsedMs()
        val quiet = now - lastReplyMs
        if (quiet > SILENCE_MS && now - lastReacquireMs > REACQUIRE_MS) {
            reacquire()
        }
    }

    private fun handleSecurityBlockIfPresent(reply: ByteArray): Boolean {
        if (!FitPro.isSecurityBlock(reply)) return false
        synchronized(stateLock) { boardLocked = true }
        val now = clock.elapsedMs()
        if (unlockAttempts == 0 || now - lastUnlockMs > UNLOCK_RETRY_MS) {
            unlockAttempts++
            lastUnlockMs = now
            logger.warn("board locked (attempt $unlockAttempts) — authenticating again")
            flightRecorder.recordIncident(now, clock.wallMs(), "SecurityBlock received (attempt $unlockAttempts)", autoDumpReason = "security_block")
            if (unlockWithRetries()) {
                rejects = 0
                unlockAttempts = 0
            }
        }
        emitCurrent(boardOk = true)
        return true
    }

    private fun pollLoop() {
        while (active && polling) {
            if (initBoardSession()) break
            logger.error("board did not answer on device 4 or 2 — retrying")
            emitCurrent(boardOk = false)
            clock.awaitPoll(2_000L)
            if (active && polling && !conn.isOpen) {
                conn.reacquire()
            }
        }
        while (active && polling) {
            tickOnce()
            val waitMs = synchronized(stateLock) {
                if (countdown != Countdown.NONE) COUNTDOWN_POLL_MS else POLL_MS
            }
            clock.awaitPoll(waitMs)
        }
        synchronized(pollStartLock) {
            polling = false
        }
    }

    /**
     * Perform the initial FitPro handshake, security unlock, hardware limit query,
     * sleep-lockout clear, and passive `KeyObject` (field 7) capability discovery.
     */
    internal fun initBoardSession(): Boolean {
        sinceFanMs = 0L
        sinceIdleProbeMs = 0L
        rejects = 0
        // Unlock MUST run before any ReadWriteData probe: a locked FitPro board answers
        // every ReadWriteData (even ACTUAL_KPH) with `Status.SECURITY_BLOCK` (04 05 02 08 13)!
        unlockWithRetries()
        if (!resolveDeviceId()) return false
        readLimits()
        val clearedLockout = readSleepConfig()
        readStartConfig(skipIdleClear = clearedLockout)
        discoverKeyObjectProbe()
        lastReplyMs = clock.elapsedMs()
        return true
    }

    /**
     * Execute exactly one 200 ms engine poll cycle.
     * Invoked continuously by [pollLoop] in production and directly by JUnit tests.
     */
    internal fun tickOnce() {
        /* Phase 0: 3 s pre-start / pre-resume countdown (read-only USB frames + KeyObject probe). */
        val countdownCompleteBeforeTick: Boolean
        val completedCountdownKind: Countdown
        val holdingCountdown = synchronized(stateLock) {
            val prevKind = countdown
            val stillHolding = TreadmillLogic.tickCountdown(logicVars, clock.elapsedMs(), START_COUNTDOWN_MS)
            countdownCompleteBeforeTick = prevKind != Countdown.NONE && !stillHolding
            completedCountdownKind = if (countdownCompleteBeforeTick) prevKind else Countdown.NONE
            if (countdownCompleteBeforeTick && TreadmillLogic.isBoardMoving(lastBoardMode) && lastBoardKph > 0.0) {
                lastExpectedBoardKph = lastBoardKph
            }
            stillHolding
        }
        if (holdingCountdown) {
            val r = conn.exchange(FitPro.readWrite(deviceId, READS, emptyMap()))
            if (r == null) {
                handleNullReply()
                return
            }
            lastReplyMs = clock.elapsedMs()
            if (handleSecurityBlockIfPresent(r)) return

            if (FitPro.rejectReason(r, READS) == null) {
                val parsed = parseTelemetry(r)
                if (parsed.isNotEmpty()) {
                    val pulse = safePulse(parsed[FitPro.Field.PULSE]?.toInt() ?: 0)
                    val emitted = synchronized(stateLock) {
                        val bk = parsed[FitPro.Field.KPH]
                        if (countdown == Countdown.RESUME && countdownBoardMoving &&
                            bk != null && lastBoardKph > 0.0 && abs(bk - lastBoardKph) > RAMP_ECHO_TOLERANCE_KPH) {
                            pausedKph = TreadmillLogic.normalizeBoardKph(bk).coerceIn(minKph, maxKph)
                            logger.info("physical speed press during resume countdown -> ${"%.2f".format(Locale.US, pausedKph)} km/h")
                        }
                        (++stateSeq) to accumulateLocked(parsed, pulse)
                    }
                    publishState(emitted.second, emitted.first)
                } else {
                    emitCurrent(boardOk = true)
                }
            } else {
                emitCurrent(boardOk = true)
            }
            probeKeyObjectWhileStopped(inCountdown = true)
            return
        }
        if (countdownCompleteBeforeTick &&
            probeKeyObjectWhileStopped(inCountdown = true, completedCountdownKind = completedCountdownKind)
        ) {
            return
        }
        val sleepWakeKind = synchronized(stateLock) {
            if (wantBoardRunning && lastBoardMode == FitPro.Mode.SLEEP) {
                if (accumulatedMs == 0L && pausedKph == 0.0) Countdown.START else Countdown.RESUME
            } else {
                Countdown.NONE
            }
        }
        if (sleepWakeKind != Countdown.NONE &&
            probeKeyObjectWhileStopped(inCountdown = true, completedCountdownKind = sleepWakeKind)
        ) {
            return
        }

        /* Phase 1: Select outbound command under stateLock (or choose Read-Then-Write ramp tick). */
        var queued: Map<FitPro.Field, Double>? = null
        var rest: Map<FitPro.Field, Double>? = null
        var writes: Map<FitPro.Field, Double>? = null
        var pureRampTick = false
        var expectedKphBeforeRead: Double? = null
        val epochAtSend: Long

        synchronized(stateLock) {
            val bm = lastBoardMode
            val now = clock.elapsedMs()
            if (bm == FitPro.Mode.PAUSE) { if (pausedAt == 0L) pausedAt = now } else pausedAt = 0L

            // Never allow any positive speed or moving-mode write to remain queued under DMK.
            if (dmk || dmkLatched) {
                wantBoardRunning = false
                startFrame = null
                startStepWrite = null
                forcedResultsForRestart = false
                rampTo = 0.0
                rampReason = ""
                pendingWrite = pendingWrite?.filterNot { (f, v) ->
                    (f == FitPro.Field.KPH && v > 0.0) ||
                    (f == FitPro.Field.WORKOUT_MODE && TreadmillLogic.isBoardMoving(v.toInt()))
                }?.ifEmpty { null }
            }

            if (wantBoardRunning) {
                if (dmk || !Session.isMoving(session) || TreadmillLogic.isBoardMoving(bm)) {
                    wantBoardRunning = false
                    if (pendingWrite !== null && (pendingWrite === startStepWrite || pendingWrite === startFrame)) {
                        pendingWrite = null
                    }
                    startStepWrite = null
                    startFrame = null
                    forcedResultsForRestart = false
                } else {
                    // If board mode moved underneath a queued startup step (e.g. PAUSE -> RESULTS discovered
                    // by fast-resync), immediately discard the stale startup write and advance from `bm`.
                    val stepW = startStepWrite
                    if (stepW != null && pendingWrite === stepW && !forcedResultsForRestart && bm != null) {
                        val expectedNext = TreadmillLogic.nextStartMode(bm)?.toDouble()
                        if (expectedNext != stepW[FitPro.Field.WORKOUT_MODE]) {
                            pendingWrite = null
                            startStepWrite = null
                            startFrame = null
                            writeTries = 0
                        }
                    }

                    if (bm == FitPro.Mode.SLEEP && (now - activeSince) >= WAKE_WAIT_MS) {
                        if (accumulatedMs == 0L && pausedKph == 0.0) {
                            abortStartLocked("board stayed in sleep")
                        } else if (session == Session.COOLDOWN) {
                            finishFromBoardLocked("board stayed in sleep", now)
                        } else {
                            startStepWrite = null
                            forcedResultsForRestart = false
                            TreadmillLogic.enterPaused(
                                logicVars,
                                fromBoard = true,
                                reason = "board stayed in sleep",
                                nowMs = now,
                            )
                        }
                    } else if (pendingWrite == null && startFrame == null && bm != null) {
                        when (val nextMode = TreadmillLogic.nextStartMode(bm)) {
                            FitPro.Mode.RESUME -> {
                                val w = mapOf(FitPro.Field.WORKOUT_MODE to nextMode.toDouble())
                                pendingWrite = w
                                startStepWrite = w
                                logger.info("mode: board in Pause -> sending Resume")
                            }
                            FitPro.Mode.IDLE -> {
                                val w = mapOf(FitPro.Field.WORKOUT_MODE to nextMode.toDouble())
                                pendingWrite = w
                                startStepWrite = w
                                logger.info("mode: board in ${FitPro.Mode.name(bm)} -> sending Idle before WarmUp")
                            }
                            FitPro.Mode.WARM_UP -> {
                                val kph = IFIT_START_KPH.coerceIn(minKph, maxKph)
                                targetKph = kph
                                startFrame = mapOf(
                                    FitPro.Field.KPH to kph,
                                    FitPro.Field.GRADE to targetGrade.coerceIn(minGrade, maxGrade),
                                    FitPro.Field.WORKOUT_MODE to nextMode.toDouble(),
                                )
                                pendingWrite = startFrame
                                startStepWrite = startFrame
                                logger.info("mode: board in Idle -> sending WarmUp at ${"%.2f".format(Locale.US, kph)} km/h")
                            }
                        }
                    }
                }
            }

            val wakeInFlight = wakeAskedAt != 0L && (now - wakeAskedAt) < WAKE_WAIT_MS
            if (wakeInFlight && !dmk && !dmkLatched && pendingWrite == null && bm == FitPro.Mode.SLEEP) {
                pendingWrite = mapOf(FitPro.Field.WORKOUT_MODE to FitPro.Mode.IDLE.toDouble())
            }

            val pw = pendingWrite
            if (pw != null && pw !== startFrame && bm != null) {
                var w: Map<FitPro.Field, Double> = pw
                val want = w[FitPro.Field.WORKOUT_MODE]?.toInt()
                if (want != null && want == bm) w = w - FitPro.Field.WORKOUT_MODE
                if (want == FitPro.Mode.PAUSE && (bm == FitPro.Mode.RESULTS || bm == FitPro.Mode.IDLE)) {
                    w = w - FitPro.Field.WORKOUT_MODE
                }
                // Never send illegal RESULTS -> RUNNING directly: route through wantBoardRunning chain.
                if (want == FitPro.Mode.RUNNING && (bm == FitPro.Mode.RESULTS || bm == FitPro.Mode.IDLE)) {
                    w = w - FitPro.Field.WORKOUT_MODE
                    if (Session.isMoving(session) && !dmk) wantBoardRunning = true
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
                    FitPro.Field.GRADE to 0.0.coerceIn(minGrade, maxGrade),
                )
                idleAfterResults = false
            }

            queued = pendingWrite
            val q = queued
            if (q != null && q.size > 1 && q !== startFrame && q.containsKey(FitPro.Field.WORKOUT_MODE)) {
                rest = q.filterKeys { it != FitPro.Field.WORKOUT_MODE }
                queued = mapOf(FitPro.Field.WORKOUT_MODE to q.getValue(FitPro.Field.WORKOUT_MODE))
            }

            val enforcerWrite = enforceStoppedLocked(beltStillKphLocked())
                ?: enforceLevelLocked(lastActualGrade)
                ?: enforceFanOffLocked()

            if (isPureRampCandidateLocked(enforcerWrite, queued)) {
                pureRampTick = true
                expectedKphBeforeRead = lastExpectedBoardKph
            } else {
                writes = enforcerWrite ?: queued ?: decelStepLocked()
                if (writes != null) lastWriteMs = now
            }
            epochAtSend = writeEpoch
        }

        if (pureRampTick) {
            executeRampReadThenWriteTick(epochAtSend, expectedKphBeforeRead)
            advanceAuxiliaryPolls()
            return
        }

        /* Phase 2: Synchronous USB exchange outside stateLock. */
        val reply = conn.exchange(FitPro.readWrite(deviceId, READS, writes ?: emptyMap()))
        if (reply == null) {
            handleNullReply()
            return
        }
        lastReplyMs = clock.elapsedMs()
        if (handleSecurityBlockIfPresent(reply)) return

        val why = FitPro.rejectReason(reply, READS)
        if (why != null) {
            handleRejectedFrame(why, reply, writes, queued, rest, epochAtSend)
            return
        }

        val v = parseTelemetry(reply)
        if (v.isEmpty()) return
        val pulse = safePulse(v[FitPro.Field.PULSE]?.toInt() ?: 0)

        /* Phase 3: Apply board frame under stateLock if epoch was not superseded. */
        val emitted = synchronized(stateLock) {
            boardLocked = false
            writeTries = 0
            val sentModeChange = writes?.containsKey(FitPro.Field.WORKOUT_MODE) == true
            val sentKph = writes?.get(FitPro.Field.KPH)
            if (writes?.get(FitPro.Field.FAN_STATE) == 0.0) {
                fanOffConfirmed = true
            }

            val q = queued
            if (writeEpoch == epochAtSend && q != null && writes === q) {
                pendingWrite = rest
                if (q === startFrame) {
                    val acceptedAt = clock.elapsedMs()
                    startFrame = null
                    wantBoardRunning = false
                    activeSince = acceptedAt
                    if (session == Session.WARMUP && activeWarmupMs > 0L) {
                        phaseEndsAt = acceptedAt + activeWarmupMs
                    }
                    val runWrite = mapOf(FitPro.Field.WORKOUT_MODE to FitPro.Mode.RUNNING.toDouble())
                    pendingWrite = runWrite
                    startStepWrite = runWrite
                    logger.info("start: board accepted WarmUp — sending Running")
                } else if (q[FitPro.Field.WORKOUT_MODE] == FitPro.Mode.RESUME.toDouble() ||
                           q[FitPro.Field.WORKOUT_MODE] == FitPro.Mode.RUNNING.toDouble()) {
                    if (wantBoardRunning) {
                        activeSince = clock.elapsedMs()
                    }
                    wantBoardRunning = false
                    startStepWrite = null
                    forcedResultsForRestart = false
                } else if (q === startStepWrite) {
                    startStepWrite = null
                }
            }

            if (writeEpoch == epochAtSend) {
                when {
                    sentKph != null -> lastExpectedBoardKph = sentKph
                    sentModeChange -> lastExpectedBoardKph = v[FitPro.Field.KPH]?.takeIf { it > 0.0 }
                }
            }

            if (writeEpoch == epochAtSend && writes == null &&
                clock.elapsedMs() - lastWriteMs > FOLLOW_SETTLE_MS) {
                if (TreadmillLogic.isBoardMoving(v[FitPro.Field.WORKOUT_MODE]?.toInt())) {
                    v[FitPro.Field.KPH]?.let {
                        targetKph = TreadmillLogic.normalizeBoardKph(it)
                        lastExpectedBoardKph = it
                    }
                }
                v[FitPro.Field.GRADE]?.let { targetGrade = it.coerceIn(minGrade, maxGrade) }
            } else if (writeEpoch == epochAtSend && !sentKphFlag(sentKph) && !sentModeChange &&
                rampTo > 0.0 && Session.isMoving(session)) {
                checkPhysicalSpeedOverrideDuringRampLocked(v, lastExpectedBoardKph)
            }

            if (forcedResultsForRestart && v[FitPro.Field.WORKOUT_MODE]?.toInt() == FitPro.Mode.RESULTS) {
                forcedResultsForRestart = false
                lastBoardMode = FitPro.Mode.RESULTS
            }

            (++stateSeq) to accumulateLocked(v, pulse)
        }
        publishState(emitted.second, emitted.first)
        advanceAuxiliaryPolls()
    }

    private fun sentKphFlag(sentKph: Double?): Boolean = sentKph != null

    /**
     * Dedicated `Read-Then-Write` cycle used during active speed ramps (`warmup`, `resuming`, `cooldown`).
     *
     * Because FitPro executes writes BEFORE reads inside a combined `ReadWriteData` frame, a combined
     * ramp frame would clobber any physical speed button (`1..12`, `+`, `−`) pressed in the preceding
     * 200 ms. Reading first (~2 ms) lets physical console buttons win 100% of the time — both lower
     * and higher — before we emit the 8-byte write-only ramp step.
     */
    private fun executeRampReadThenWriteTick(epochBeforeRead: Long, expectedKph: Double?) {
        val readReply = conn.exchange(FitPro.readWrite(deviceId, READS, emptyMap()))
        if (readReply == null) {
            handleNullReply()
            return
        }
        lastReplyMs = clock.elapsedMs()
        if (handleSecurityBlockIfPresent(readReply)) return

        val readWhy = FitPro.rejectReason(readReply, READS)
        if (readWhy != null) {
            if (rejects < 5 || rejects % 100 == 0) {
                logger.warn("dropped ramp read frame ($readWhy): ${FitPro.hex(readReply)}")
            }
            rejects++
            emitCurrent(boardOk = false)
            return
        }

        val v = parseTelemetry(readReply)
        if (v.isEmpty()) return
        val pulse = safePulse(v[FitPro.Field.PULSE]?.toInt() ?: 0)

        var rampWrite: Map<FitPro.Field, Double>? = null
        var steppedKph = 0.0
        val emitted = synchronized(stateLock) {
            boardLocked = false
            if (writeEpoch == epochBeforeRead) {
                checkPhysicalSpeedOverrideDuringRampLocked(v, expectedKph)
            }
            val postReadSnap = accumulateLocked(v, pulse)

            val nextSnap = if (writeEpoch == epochBeforeRead && rampTo > 0.0 &&
                Session.isMoving(session) && !dmk && !dmkLatched &&
                !TreadmillLogic.startPending(logicVars) && pendingWrite == null) {
                if (expectedKph == null && targetKph < minKph) {
                    val bk = v[FitPro.Field.KPH] ?: 0.0
                    if (bk >= minKph) {
                        targetKph = bk.coerceIn(minKph, maxKph)
                    }
                }
                rampWrite = rampStepLocked()
                if (rampWrite != null) {
                    steppedKph = targetKph
                    lastWriteMs = clock.elapsedMs()
                    snapshotLocked(boardOk = true).copy(pulseBpm = pulse)
                } else {
                    postReadSnap
                }
            } else {
                postReadSnap
            }
            (++stateSeq) to nextSnap
        }

        val rw = rampWrite
        if (rw != null) {
            val writeReply = conn.exchange(FitPro.readWrite(deviceId, emptyList(), rw))
            if (writeReply == null) {
                handleNullReply()
                return
            }
            lastReplyMs = clock.elapsedMs()
            if (handleSecurityBlockIfPresent(writeReply)) return
            if (FitPro.rejectReason(writeReply, emptyList()) == null) {
                synchronized(stateLock) {
                    if (writeEpoch == epochBeforeRead) {
                        lastExpectedBoardKph = steppedKph
                    }
                }
            } else {
                logger.warn("ramp KPH write rejected: ${FitPro.hex(writeReply)}")
            }
        }

        publishState(emitted.second, emitted.first)
    }

    private fun checkPhysicalSpeedOverrideDuringRampLocked(
        v: Map<FitPro.Field, Double>,
        expectedKph: Double?,
    ) {
        if (expectedKph == null) {
            v[FitPro.Field.KPH]?.let { if (it > 0.0) lastExpectedBoardKph = it }
            return
        }
        val bm = v[FitPro.Field.WORKOUT_MODE]?.toInt()
        if (!TreadmillLogic.isBoardMoving(bm)) return
        val bk = v[FitPro.Field.KPH] ?: return
        val expectedEcho = round(expectedKph * 100.0) / 100.0
        if (abs(bk - expectedEcho) > RAMP_ECHO_TOLERANCE_KPH) {
            rampTo = 0.0
            rampReason = ""
            targetKph = TreadmillLogic.normalizeBoardKph(bk).coerceIn(minKph, maxKph)
            lastExpectedBoardKph = bk
            logger.info("physical speed press during ramp (expected=${"%.2f".format(Locale.US, expectedEcho)}, got=${"%.2f".format(Locale.US, bk)}) — taking ${"%.2f".format(Locale.US, targetKph)} km/h")
        }
    }

    /**
     * Handle a rejected `ReadWriteData` reply (`status:failed`, 5 bytes, zero telemetry).
     *
     * Immediately performs a pure-read resync so `lastBoardMode` never stays blind for 15 ticks
     * (3 s) when the board has transitioned to `RESULTS (4)` or `PAUSE (3)`. Falls back to
     * `RESULTS -> IDLE -> WARM_UP -> RUNNING` within `WRITE_TRIES` (2 attempts).
     */
    private fun handleRejectedFrame(
        why: String,
        reply: ByteArray,
        writes: Map<FitPro.Field, Double>?,
        queued: Map<FitPro.Field, Double>?,
        rest: Map<FitPro.Field, Double>?,
        epochAtSend: Long,
    ) {
        if (rejects < 5 || rejects % 100 == 0) {
            logger.warn("dropped frame ($why): ${FitPro.hex(reply)}")
        }
        rejects++
        flightRecorder.recordIncident(
            monoMs = clock.elapsedMs(),
            wallMs = clock.wallMs(),
            line = "frame rejected ($why) writes=${writes?.keys?.joinToString { it.name } ?: "none"} rx=${FitPro.hex(reply)}",
            autoDumpReason = "frame_rejected",
        )

        // Immediate pure-read Fast-Resync whenever a frame carrying writes was rejected:
        // refreshes `lastBoardMode` right away instead of staying blind across retries.
        var resyncSnap: EngineState? = null
        if (!writes.isNullOrEmpty()) {
            val resync = conn.exchange(FitPro.readWrite(deviceId, READS, emptyMap()))
            if (resync != null && !FitPro.isSecurityBlock(resync) && FitPro.rejectReason(resync, READS) == null) {
                lastReplyMs = clock.elapsedMs()
                val rv = parseTelemetry(resync)
                if (rv.isNotEmpty()) {
                    val rPulse = safePulse(rv[FitPro.Field.PULSE]?.toInt() ?: 0)
                    resyncSnap = synchronized(stateLock) {
                        if (forcedResultsForRestart && rv[FitPro.Field.WORKOUT_MODE]?.toInt() == FitPro.Mode.RESULTS) {
                            forcedResultsForRestart = false
                            lastBoardMode = FitPro.Mode.RESULTS
                        }
                        accumulateLocked(rv, rPulse)
                    }
                }
            }
        }

        val finalEmitted = synchronized(stateLock) {
            val q = queued
            if (writeEpoch != epochAtSend) {
                writeTries = 0
            } else if (q != null && writes === q) {
                val mode = q[FitPro.Field.WORKOUT_MODE]?.toInt()
                // If resync revealed board is now in RESULTS/IDLE while we were trying RESUME/RUNNING,
                // immediately hand over to the `RESULTS -> IDLE -> WARM_UP -> RUNNING` chain.
                if (Session.isMoving(session) && !dmk &&
                    (mode == FitPro.Mode.RESUME || mode == FitPro.Mode.RUNNING) &&
                    (lastBoardMode == FitPro.Mode.RESULTS || lastBoardMode == FitPro.Mode.IDLE)) {
                    writeTries = 0
                    pendingWrite = null
                    startStepWrite = null
                    startFrame = null
                    wantBoardRunning = true
                    logger.info("fast-resync: board in ${FitPro.Mode.name(lastBoardMode!!)} — routing via Results/Idle/WarmUp/Running")
                } else {
                    writeTries++
                    if (writeTries >= WRITE_TRIES) {
                        writeTries = 0
                        if (mode == FitPro.Mode.RESUME && lastBoardMode == FitPro.Mode.PAUSE &&
                            Session.isMoving(session) && !dmk && !forcedResultsForRestart) {
                            // Board in Pause refused Resume twice: step Pause -> Results -> Idle -> WarmUp -> Running.
                            logger.warn("board in Pause refused Resume ($why) — stepping via Results -> Idle -> WarmUp")
                            forcedResultsForRestart = true
                            wantBoardRunning = true
                            val toResults = mapOf(FitPro.Field.WORKOUT_MODE to FitPro.Mode.RESULTS.toDouble())
                            pendingWrite = toResults
                            startStepWrite = toResults
                        } else if (mode == FitPro.Mode.RUNNING || mode == FitPro.Mode.WARM_UP || mode == FitPro.Mode.RESUME) {
                            logger.warn("giving up on start/resume write refused by board ($why): ${q.keys.joinToString { it.name }}")
                            startFrame = null
                            startStepWrite = null
                            forcedResultsForRestart = false
                            wantBoardRunning = false
                            pendingWrite = null
                            if (accumulatedMs == 0L && pausedKph == 0.0) {
                                abortStartLocked("board refused to start ($why)")
                            } else {
                                TreadmillLogic.enterPaused(
                                    logicVars,
                                    fromBoard = true,
                                    reason = "board refused to resume ($why)",
                                    nowMs = clock.elapsedMs(),
                                )
                            }
                        } else {
                            logger.warn("giving up on write refused by board ($why): ${q.keys.joinToString { it.name }}")
                            pendingWrite = rest
                        }
                    }
                }
            }
            val rs = resyncSnap
            val fs = snapshotLocked(boardOk = rs != null).let { s ->
                if (rs != null) s.copy(pulseBpm = rs.pulseBpm) else s
            }
            (++stateSeq) to fs
        }
        publishState(finalEmitted.second, finalEmitted.first)
    }

    private fun advanceAuxiliaryPolls() {
        sinceFanMs += POLL_MS
        if (sinceFanMs >= FAN_EVERY_MS) {
            sinceFanMs = 0L
            readFan()
        }
        val stopped = synchronized(stateLock) {
            !Session.isMoving(session) && !TreadmillLogic.isBoardMoving(lastBoardMode)
        }
        if (stopped) {
            sinceIdleProbeMs += POLL_MS
            if (sinceIdleProbeMs >= KEY_PROBE_IDLE_EVERY_MS) {
                sinceIdleProbeMs = 0L
                probeKeyObjectWhileStopped(inCountdown = false)
            }
        } else {
            sinceIdleProbeMs = 0L
        }
    }

    private fun accumulateLocked(v: Map<FitPro.Field, Double>, pulse: Int): EngineState {
        advancePhaseLocked()
        val boardMode = v[FitPro.Field.WORKOUT_MODE]?.toInt()
        val keyOut = boardMode == FitPro.Mode.DMK
        val prevBoardMode = lastBoardMode
        if (boardMode != null && boardMode != lastBoardMode) {
            logger.info("board WorkoutMode -> $boardMode (${FitPro.Mode.name(boardMode)})")
            lastBoardMode = boardMode
        }
        if (boardMode != null && boardMode != FitPro.Mode.SLEEP) wakeAskedAt = 0L
        if (keyOut && !dmk) {
            logger.warn("safety key removed")
            flightRecorder.recordIncident(clock.elapsedMs(), clock.wallMs(), "DMK safety key removed", autoDumpReason = "dmk")
        }
        TreadmillLogic.applyBoardMode(logicVars, prevBoardMode, boardMode, clock.elapsedMs())
        if (!Session.isMoving(session)) lastExpectedBoardKph = null

        val rawDistance = v[FitPro.Field.DISTANCE] ?: 0.0
        clock.elapsedMs().let { t ->
            if (t - lastOdoLog >= 1000L) {
                lastOdoLog = t
                logger.info("odo: raw=${"%.1f".format(Locale.US, rawDistance)} m mode=$boardMode " +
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
            val ran = (clock.elapsedMs() - runawayAtUptime) / 1000
            flightRecorder.recordIncident(
                monoMs = clock.elapsedMs(),
                wallMs = clock.wallMs(),
                line = "belt stopped after ${ran}s unattended, peak ${"%.1f".format(Locale.US, runawayPeakKph)} km/h",
                autoDumpReason = null,
            )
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
    // Board Handshake, Unlock, Limits, Fan, KeyObject Probe & Reacquire
    // =========================================================================

    private fun resolveDeviceId(): Boolean {
        val probe = listOf(FitPro.Field.ACTUAL_KPH)
        for (candidate in listOf(FitPro.Dev.TREADMILL, FitPro.Dev.MAIN)) {
            var reply = conn.exchange(FitPro.readWrite(candidate, probe))
            if (reply != null && FitPro.isSecurityBlock(reply)) {
                if (unlockWithRetries()) {
                    reply = conn.exchange(FitPro.readWrite(candidate, probe))
                } else {
                    deviceId = candidate
                    return true
                }
            }
            if (reply != null && FitPro.rejectReason(reply, probe) == null) {
                deviceId = candidate
                return true
            }
            clock.sleepMs(200)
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
        if (reply == null || reply.size < 5 || (reply[1].toInt() and 0xFF) < 5 || !FitPro.isValid(reply)) return false
        val status = reply[3].toInt() and 0xFF
        val ok = status == FitPro.Status.DONE
        synchronized(stateLock) { boardLocked = !ok }
        logger.info("unlock: sw=${id.softwareVersion} mlv=$mlv -> ${FitPro.Status.name(status)}")
        return ok
    }

    private fun unlockWithRetries(attempts: Int = 3): Boolean {
        for (i in 1..attempts) {
            if (unlockBoard()) return true
            clock.sleepMs(300)
        }
        logger.warn("unlock failed after $attempts attempts")
        return false
    }

    private fun readLimits() {
        val reply = conn.exchange(FitPro.readWrite(deviceId, LIMITS)) ?: return
        val v = FitPro.parse(reply, LIMITS)
        synchronized(stateLock) {
            v[FitPro.Field.MAX_KPH]?.let { if (it.isFinite() && it > 0) maxKph = it }
            v[FitPro.Field.MIN_KPH]?.let { if (it.isFinite() && it > 0) minKph = it }
            if (minKph > maxKph) minKph = 1.6
            v[FitPro.Field.MAX_GRADE]?.let { if (it.isFinite() && it != 0.0) maxGrade = it }
            v[FitPro.Field.MIN_GRADE]?.let { if (it.isFinite()) minGrade = it }
            if (minGrade > maxGrade) { minGrade = -3.0; maxGrade = 12.0 }
            targetGrade = targetGrade.coerceIn(minGrade, maxGrade)
            logger.info("limits: $minKph..$maxKph km/h, $minGrade..$maxGrade %")
        }
    }

    private fun readSleepConfig(): Boolean {
        var cleared = false
        for (f in SLEEP_FIELDS) {
            val one = listOf(f)
            val reply = conn.exchange(FitPro.readWrite(deviceId, one)) ?: continue
            if (FitPro.rejectReason(reply, one) != null) continue
            val value = FitPro.parse(reply, one)[f]
            logger.info("sleep: ${f.name} = $value")
            if (f == FitPro.Field.IDLE_MODE_LOCKOUT && value != null && value != 0.0) {
                val clear = conn.exchange(FitPro.readWrite(deviceId, emptyList(), mapOf(f to 0.0)))
                val valid = clear != null && clear.size >= 5 && FitPro.isValid(clear)
                val st = if (valid) FitPro.Status.name(clear!![3].toInt() and 0xFF) else "noAnswer"
                if (valid && (clear!![3].toInt() and 0xFF) == FitPro.Status.DONE) cleared = true
                logger.info("sleep: clearing IDLE_MODE_LOCKOUT -> $st")
            }
        }
        return cleared
    }

    private fun readStartConfig(skipIdleClear: Boolean = false) {
        val reply = conn.exchange(FitPro.readWrite(deviceId, REQUIRE_START_READ)) ?: return
        if (FitPro.rejectReason(reply, REQUIRE_START_READ) != null) return
        requireStart = (FitPro.parse(reply, REQUIRE_START_READ)[FitPro.Field.REQUIRE_START_REQUESTED] ?: 0.0) != 0.0
        if (requireStart && !skipIdleClear) clearIdleLockout()
    }

    private fun clearIdleLockout() {
        val one = listOf(FitPro.Field.IDLE_MODE_LOCKOUT)
        val r = conn.exchange(FitPro.readWrite(deviceId, one)) ?: return
        if (FitPro.rejectReason(r, one) != null) return
        val before = FitPro.parse(r, one)[FitPro.Field.IDLE_MODE_LOCKOUT] ?: return
        if (before == 0.0) return
        conn.exchange(FitPro.readWrite(deviceId, emptyList(), mapOf(FitPro.Field.IDLE_MODE_LOCKOUT to 0.0)))
    }

    /**
     * Discover once at startup (while stopped) whether `KeyObject` (field 7) is supported
     * on `deviceId` (`TREADMILL = 4`), `MAIN (2)`, or `KEY_PRESS (71)` — strictly isolated
     * in its own single-field frame so unsupported replies never contaminate `READS`.
     */
    private fun discoverKeyObjectProbe() {
        keyObjectDevice = null
        lastKeyObjectBytes = null
        val candidates = linkedSetOf(deviceId, FitPro.Dev.MAIN, FitPro.Dev.KEY_PRESS)
        for (cand in candidates) {
            val raw = conn.exchange(FitPro.readSingleRawFieldRequest(cand, FitPro.KEY_OBJECT_FIELD_ID)) ?: continue
            val parsed = FitPro.parseSingleRawFieldReply(raw, FitPro.KEY_OBJECT_FIELD_ID) ?: continue
            val statusName = FitPro.Status.name(parsed.status)
            flightRecorder.recordProbe(
                monoMs = clock.elapsedMs(),
                wallMs = clock.wallMs(),
                device = cand,
                fieldId = FitPro.KEY_OBJECT_FIELD_ID,
                status = "$statusName(len=${parsed.payload.size})",
                hex = FitPro.hex(parsed.payload),
            )
            if (parsed.ok && parsed.payload.isNotEmpty() && keyObjectDevice == null) {
                keyObjectDevice = cand
                lastKeyObjectBytes = parsed.payload
                logger.info("probe: KeyObject(7) active on dev=${cand.toInt() and 0xFF} (${parsed.payload.size} bytes): ${FitPro.hex(parsed.payload)}")
            }
        }
    }

    /**
     * Poll `KeyObject` (field 7) in an isolated frame ONLY when the belt is stopped or in
     * pre-start countdown. Records any byte diff in [FlightRecorder] and triggers STOP abort
     * when [keyObjectStopDetector] recognizes a physical STOP press edge.
     */
    private fun probeKeyObjectWhileStopped(
        inCountdown: Boolean,
        completedCountdownKind: Countdown = Countdown.NONE,
    ): Boolean {
        val dev = keyObjectDevice ?: return false
        val raw = conn.exchange(FitPro.readSingleRawFieldRequest(dev, FitPro.KEY_OBJECT_FIELD_ID)) ?: return false
        val parsed = FitPro.parseSingleRawFieldReply(raw, FitPro.KEY_OBJECT_FIELD_ID) ?: return false
        if (!parsed.ok || parsed.payload.isEmpty()) return false

        val prev = lastKeyObjectBytes
        val curr = parsed.payload
        if (prev != null && prev.contentEquals(curr)) return false
        lastKeyObjectBytes = curr

        val diff = if (prev == null) "init" else buildByteDiff(prev, curr)
        flightRecorder.recordProbe(
            monoMs = clock.elapsedMs(),
            wallMs = clock.wallMs(),
            device = dev,
            fieldId = FitPro.KEY_OBJECT_FIELD_ID,
            status = "changed",
            hex = FitPro.hex(curr),
            diff = diff,
        )
        logger.info("probe: KeyObject(7) changed [$diff]: ${FitPro.hex(curr)}")

        if (inCountdown && prev != null && keyObjectStopDetector.isStopPressEdge(prev, curr)) {
            val emitted = synchronized(stateLock) {
                val next = when {
                    countdown != Countdown.NONE -> {
                        TreadmillLogic.enterPaused(
                            logicVars,
                            fromBoard = true,
                            reason = "physical STOP (KeyObject)",
                            nowMs = clock.elapsedMs(),
                        )
                        snapshotLocked(boardOk = true)
                    }
                    completedCountdownKind == Countdown.START -> {
                        abortStartLocked("physical STOP (KeyObject) at countdown boundary")
                        snapshotLocked(boardOk = true)
                    }
                    completedCountdownKind == Countdown.RESUME -> {
                        TreadmillLogic.enterPaused(
                            logicVars,
                            fromBoard = true,
                            reason = "physical STOP (KeyObject) at countdown boundary",
                            nowMs = clock.elapsedMs(),
                        )
                        snapshotLocked(boardOk = true)
                    }
                    else -> null
                }
                if (next != null) (++stateSeq) to next else null
            }
            if (emitted != null) {
                publishState(emitted.second, emitted.first)
                return true
            }
        }
        return false
    }

    private fun buildByteDiff(prev: ByteArray, curr: ByteArray): String {
        val max = maxOf(prev.size, curr.size)
        val parts = ArrayList<String>()
        for (i in 0 until max) {
            val a = if (i < prev.size) (prev[i].toInt() and 0xFF) else -1
            val b = if (i < curr.size) (curr[i].toInt() and 0xFF) else -1
            if (a != b) {
                val ah = if (a >= 0) "%02X".format(Locale.US, a) else "--"
                val bh = if (b >= 0) "%02X".format(Locale.US, b) else "--"
                parts.add("[$i]:$ah->$bh")
            }
        }
        return parts.joinToString(",")
    }

    private fun readFan() {
        if (synchronized(stateLock) { fanReadable == false }) return
        val reply = conn.exchange(FitPro.readWrite(deviceId, FAN_READ)) ?: return
        val why = FitPro.rejectReason(reply, FAN_READ)
        if (why != null) {
            synchronized(stateLock) {
                if (fanReadable == null) {
                    fanReadable = false
                    logger.info("fan: board does not report FAN_STATE ($why)")
                }
            }
            return
        }
        val v = FitPro.parse(reply, FAN_READ)[FitPro.Field.FAN_STATE] ?: return
        synchronized(stateLock) {
            if (fanReadable == null) fanReadable = true
            val level = v.toInt().coerceIn(0, 4)
            if (clock.elapsedMs() - lastWriteMs <= FOLLOW_SETTLE_MS) return
            fanOffConfirmed = (level == 0)
            if (level != fanState) fanState = level
        }
    }

    private fun reacquire(): Boolean {
        val now = clock.elapsedMs()
        lastReacquireMs = now
        flightRecorder.recordIncident(now, clock.wallMs(), "USB silent for >${SILENCE_MS}ms — attempting reacquire", autoDumpReason = "usb_silence")
        if (!conn.reacquire()) return false
        unlockWithRetries()
        if (!resolveDeviceId()) return false
        lastReplyMs = clock.elapsedMs()
        return true
    }
}
