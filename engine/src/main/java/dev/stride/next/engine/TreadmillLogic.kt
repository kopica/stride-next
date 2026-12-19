package dev.stride.next.engine

import java.util.Locale
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.round
import kotlin.math.roundToLong

/**
 * Pure, hardware-independent treadmill state machine & speed-grid rules.
 * Kept 100% free of Android dependencies so every safety, button-precedence,
 * countdown, and speed-grid rule is unit-tested directly on the JVM.
 */
internal object TreadmillLogic {
    const val KM_PER_MI = 1.60934
    const val HALF_MPH_KPH = KM_PER_MI * 0.5

    /**
     * Tolerance in 0.5-mph step units (~0.10 km/h) when stepping `+` or `−`.
     * Absorbs FitPro's 0.01 km/h wire quantization (e.g. 2.0 mph = 3.21868 -> 3.21 or 3.22,
     * 2.5 mph = 4.02335 -> 4.02, 3.0 mph = 4.82802 -> 4.83) so `+` and `−` never stall
     * on the current grid point, while still snapping genuinely off-grid speeds (like 2.2 mph)
     * cleanly to the next/previous 0.5 mph step.
     */
    const val STEP_TOLERANCE = 0.12

    object Session {
        const val WELCOME = EngineSession.WELCOME
        const val WARMUP = EngineSession.WARMUP
        const val ACTIVE = EngineSession.ACTIVE
        const val PAUSED = EngineSession.PAUSED
        const val COOLDOWN = EngineSession.COOLDOWN
        const val SUMMARY = EngineSession.SUMMARY
        fun name(v: Int): String = EngineSession.name(v)
        fun isMoving(v: Int): Boolean = EngineSession.isMoving(v)
    }

    enum class Countdown { NONE, START, RESUME }
    enum class PhysicalEvent { NONE, STOP, START }

    interface Vars {
        var session: Int
        var countdown: Countdown
        var countdownSince: Long
        var countdownBoardMoving: Boolean
        var wantBoardRunning: Boolean
        var startFrame: Map<FitPro.Field, Double>?
        val pendingWrite: Map<FitPro.Field, Double>?
        var dmk: Boolean
        var dmkLatched: Boolean
        var stopping: Boolean
        var targetKph: Double
        var pausedKph: Double
        var rampTo: Double
        var rampReason: String
        var accumulatedMs: Long
        var activeSince: Long
        var phaseEndsAt: Long
        val lastBoardMode: Int?
        val lastBoardKph: Double
        val warmupMs: Long
        val warmupKph: Double
        val minKph: Double
        val maxKph: Double

        fun queueWrite(w: Map<FitPro.Field, Double>?)
        fun abortStart(why: String)
        fun finishFromBoard(reason: String, nowMs: Long) {}
        fun normalizeKph(kph: Double): Double = normalizeBoardKph(kph)
        fun log(msg: String) {}
    }

    /** Snap a km/h value to the nearest 0.5 mph grid point. */
    fun snapHalfMph(kph: Double): Double =
        (kph / HALF_MPH_KPH).roundToLong() * HALF_MPH_KPH

    /** Step up (+0.5 mph) or down (-0.5 mph) cleanly across the 0.5 mph grid. */
    fun stepHalfMph(currentKph: Double, delta: Double): Double =
        if (delta > 0) (floor(currentKph / HALF_MPH_KPH + STEP_TOLERANCE) + 1.0) * HALF_MPH_KPH
        else (ceil(currentKph / HALF_MPH_KPH - STEP_TOLERANCE) - 1.0) * HALF_MPH_KPH

    /**
     * Normalize a board KPH reading: if within ±0.03 km/h of an exact 0.5 mph grid point
     * (FitPro's 0.01 km/h rounding error), snap to that exact grid point; otherwise keep
     * 0.01 km/h precision so 0.1 mph physical console steps (e.g. 2.2 mph = 3.54 km/h) remain intact.
     */
    fun normalizeBoardKph(kph: Double): Double {
        val grid = snapHalfMph(kph)
        return if (abs(kph - grid) <= 0.03) grid else round(kph * 100.0) / 100.0
    }

    fun isBoardMoving(mode: Int?): Boolean =
        mode == FitPro.Mode.RUNNING || mode == FitPro.Mode.WARM_UP ||
        mode == FitPro.Mode.RESUME || mode == FitPro.Mode.COOL_DOWN

    fun isBoardStopped(mode: Int?): Boolean =
        mode == FitPro.Mode.IDLE || mode == FitPro.Mode.PAUSE ||
        mode == FitPro.Mode.RESULTS || mode == FitPro.Mode.SLEEP

    /** Strictly edge-triggered physical button detection from board WorkoutMode transitions. */
    fun detectPhysicalEvent(prevMode: Int?, currMode: Int?): PhysicalEvent {
        if (prevMode == null || currMode == null || prevMode == currMode) return PhysicalEvent.NONE
        val stoppedFromMoving = isBoardMoving(prevMode) && isBoardStopped(currMode)
        val secondStop = prevMode == FitPro.Mode.PAUSE &&
                         (currMode == FitPro.Mode.RESULTS || currMode == FitPro.Mode.IDLE)
        val stopFromIdle = prevMode == FitPro.Mode.IDLE &&
                           (currMode == FitPro.Mode.PAUSE || currMode == FitPro.Mode.RESULTS)
        if (stoppedFromMoving || secondStop || stopFromIdle) return PhysicalEvent.STOP
        if (isBoardStopped(prevMode) && isBoardMoving(currMode)) return PhysicalEvent.START
        return PhysicalEvent.NONE
    }

    /** Next board command required to bring a stopped board back to Running. */
    fun nextStartMode(boardMode: Int?): Int? = when (boardMode) {
        FitPro.Mode.PAUSE -> FitPro.Mode.RESUME
        FitPro.Mode.RESULTS, FitPro.Mode.SLEEP -> FitPro.Mode.IDLE
        FitPro.Mode.IDLE -> FitPro.Mode.WARM_UP
        else -> null
    }

    /** Preserve cumulative session distance/calories across board odometer resets (Results -> Idle). */
    fun adjustedBaseline(rawValue: Double, currentBaseline: Double, sessionValue: Double): Double =
        if (rawValue - currentBaseline < sessionValue) rawValue - sessionValue else currentBaseline

    fun resumeTargetKph(v: Vars): Double =
        if (v.pausedKph > 0.0) v.pausedKph else snapHalfMph(v.warmupKph)

    fun startPending(v: Vars): Boolean =
        v.countdown != Countdown.NONE || v.startFrame != null || v.wantBoardRunning

    fun beginStartCountdown(v: Vars, nowMs: Long) {
        v.countdown = Countdown.START
        v.countdownSince = nowMs
        v.countdownBoardMoving = false
        v.wantBoardRunning = false
        v.startFrame = null
        v.queueWrite(null)
    }

    fun beginResume(v: Vars, fromBoard: Boolean, nowMs: Long): Boolean {
        if (v.dmk || v.session != Session.PAUSED) return false
        if (v.stopping) {
            v.stopping = false
            v.session = Session.ACTIVE
            v.activeSince = nowMs
            v.rampTo = resumeTargetKph(v)
            v.rampReason = "resuming"
            v.wantBoardRunning = !fromBoard && !isBoardMoving(v.lastBoardMode)
            v.queueWrite(null)
            v.log("resumed mid wind-down at ${"%.1f".format(Locale.US, v.targetKph)} km/h")
            return true
        }
        v.session = Session.ACTIVE
        v.countdown = Countdown.RESUME
        v.countdownSince = nowMs
        v.countdownBoardMoving = fromBoard || isBoardMoving(v.lastBoardMode)
        v.wantBoardRunning = false
        v.startFrame = null
        v.rampTo = 0.0
        v.rampReason = ""
        v.queueWrite(null)
        v.log("resume: counting down (fromBoard=$fromBoard) -> ${"%.1f".format(Locale.US, resumeTargetKph(v))} km/h")
        return true
    }

    /**
     * Transition immediately into `PAUSED`.
     *
     * Per `SAFETY.md`, user STOP (both physical and screen) is exempt from software wind-down:
     * screen STOP sends `{WORKOUT_MODE: PAUSE}` immediately (0 ms, without `KPH: 0`) so the
     * FitPro motor controller engages its own hardware braking ramp with zero software latency.
     */
    fun enterPaused(v: Vars, fromBoard: Boolean, reason: String, nowMs: Long) {
        if (v.countdown == Countdown.START) {
            v.abortStart("$reason during start countdown")
            return
        }
        if (v.countdown == Countdown.RESUME) {
            val wasMoving = v.countdownBoardMoving
            v.countdown = Countdown.NONE
            v.countdownBoardMoving = false
            v.wantBoardRunning = false
            v.startFrame = null
            v.session = Session.PAUSED
            v.rampTo = 0.0
            v.rampReason = ""
            v.stopping = false
            v.targetKph = 0.0
            v.queueWrite(if (!fromBoard && wasMoving) {
                mapOf(FitPro.Field.WORKOUT_MODE to FitPro.Mode.PAUSE.toDouble())
            } else null)
            v.log("resume: cancelled during countdown ($reason)")
            return
        }
        val wasPending = startPending(v)
        v.wantBoardRunning = false
        v.startFrame = null
        if (Session.isMoving(v.session)) {
            if (!wasPending) v.accumulatedMs += (nowMs - v.activeSince).coerceAtLeast(0L)
            v.session = Session.PAUSED
            v.phaseEndsAt = 0L
        }
        val selectedBeforeStop = if (v.rampTo > 0.0) v.rampTo else v.targetKph
        if (selectedBeforeStop > 0.0) v.pausedKph = selectedBeforeStop
        v.rampTo = 0.0
        v.rampReason = ""
        v.stopping = false
        v.targetKph = 0.0
        if (fromBoard) {
            v.queueWrite(null)
            return
        }
        v.queueWrite(mapOf(FitPro.Field.WORKOUT_MODE to FitPro.Mode.PAUSE.toDouble()))
    }

    fun tickCountdown(v: Vars, nowMs: Long, durationMs: Long): Boolean {
        if (v.countdown == Countdown.NONE) return false
        if (v.dmk || !Session.isMoving(v.session)) {
            v.countdown = Countdown.NONE
            v.countdownBoardMoving = false
            return false
        }
        if (nowMs - v.countdownSince < durationMs) return true

        val kind = v.countdown
        val alreadyMoving = v.countdownBoardMoving || isBoardMoving(v.lastBoardMode)
        v.countdown = Countdown.NONE
        v.countdownBoardMoving = false
        v.activeSince = nowMs
        if (kind == Countdown.START) {
            if (v.session == Session.WARMUP) v.phaseEndsAt = nowMs + v.warmupMs
            v.wantBoardRunning = !alreadyMoving
            v.log("start countdown complete (alreadyMoving=$alreadyMoving)")
        } else {
            v.rampTo = resumeTargetKph(v)
            v.rampReason = "resuming"
            if (!alreadyMoving) {
                v.targetKph = 0.0
                v.wantBoardRunning = true
            } else if (v.lastBoardKph > 0.0) {
                v.targetKph = v.normalizeKph(v.lastBoardKph)
            }
            v.log("resume countdown complete (alreadyMoving=$alreadyMoving) -> ramping to ${"%.1f".format(Locale.US, v.rampTo)} km/h")
        }
        return false
    }

    fun applyBoardMode(v: Vars, prevBoardMode: Int?, boardMode: Int?, nowMs: Long) {
        val keyOut = boardMode == FitPro.Mode.DMK
        if (keyOut) v.dmkLatched = true
        v.dmk = v.dmkLatched

        if (keyOut && v.countdown == Countdown.START) {
            v.abortStart("safety key removed during start countdown")
            return
        }
        if (keyOut && Session.isMoving(v.session)) {
            val wasPending = startPending(v)
            v.countdown = Countdown.NONE
            v.countdownBoardMoving = false
            v.wantBoardRunning = false
            v.startFrame = null
            if (!wasPending) v.accumulatedMs += (nowMs - v.activeSince).coerceAtLeast(0L)
            v.session = Session.PAUSED
            v.phaseEndsAt = 0L
            v.targetKph = 0.0
            v.stopping = false
            v.pausedKph = 0.0
            v.rampTo = 0.0
            v.rampReason = ""
            return
        }
        if (keyOut) return

        when (detectPhysicalEvent(prevBoardMode, boardMode)) {
            PhysicalEvent.STOP -> {
                if (v.countdown == Countdown.START || Session.isMoving(v.session)) {
                    val label = "${FitPro.Mode.name(prevBoardMode!!)} -> ${FitPro.Mode.name(boardMode!!)}"
                    v.log("physical STOP detected ($label)")
                    enterPaused(v, fromBoard = true, reason = "physical STOP ($label)", nowMs = nowMs)
                } else if (v.session == Session.PAUSED && !v.dmk &&
                    prevBoardMode == FitPro.Mode.PAUSE &&
                    (boardMode == FitPro.Mode.RESULTS || boardMode == FitPro.Mode.IDLE)) {
                    val label = "${FitPro.Mode.name(prevBoardMode)} -> ${FitPro.Mode.name(boardMode)}"
                    v.log("2nd physical STOP detected ($label) — ending workout to SUMMARY")
                    v.finishFromBoard("2nd physical STOP ($label)", nowMs)
                }
            }
            PhysicalEvent.START -> {
                val pauseQueued = v.pendingWrite?.get(FitPro.Field.WORKOUT_MODE) == FitPro.Mode.PAUSE.toDouble()
                if (!v.dmk && !pauseQueued) {
                    val label = "${FitPro.Mode.name(prevBoardMode!!)} -> ${FitPro.Mode.name(boardMode!!)}"
                    when {
                        v.session == Session.PAUSED && !v.stopping -> {
                            v.log("physical START detected ($label) — resuming workout")
                            beginResume(v, fromBoard = true, nowMs = nowMs)
                        }
                        v.countdown == Countdown.START -> {
                            v.log("physical START detected ($label) — starting immediately")
                            v.countdown = Countdown.NONE
                            v.wantBoardRunning = false
                            v.activeSince = nowMs
                            if (v.session == Session.WARMUP) v.phaseEndsAt = nowMs + v.warmupMs
                        }
                        v.countdown == Countdown.RESUME && !v.countdownBoardMoving -> {
                            v.log("physical START detected during resume countdown ($label)")
                            v.countdownBoardMoving = true
                        }
                    }
                }
            }
            PhysicalEvent.NONE -> {}
        }
    }
}
