package dev.stride.next.core

import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import dev.stride.next.engine.EngineSession
import dev.stride.next.engine.EngineState
import dev.stride.next.engine.FlightRecorder
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min

/**
 * In-memory 5 Hz treadmill simulator implementing [TreadmillBox].
 *
 * Strictly opt-in via [TreadmillBox.createSimulated] so a brand-new UI can be developed
 * and exercised end-to-end on an Android emulator or tablet (3 s countdown, warm-up,
 * speed/incline ramps, DMK safety key pull, summary) with zero physical motor risk.
 */
class SimulatedTreadmillBox : TreadmillBox {

    override val coreHash: String = "${BuildConfig.CORE_HASH}-sim"
    override val engineHash: String = "${BuildConfig.ENGINE_HASH}-sim"

    private val mainHandler = Handler(Looper.getMainLooper())
    private val lock = Any()
    private val listeners = CopyOnWriteArrayList<TreadmillBox.Listener>()
    private val recorder = FlightRecorder(capacity = 1000)

    private var warmupMs: Long = TreadmillBox.DEFAULT_WARMUP_MS
    private var warmupKph: Double = TreadmillBox.DEFAULT_WARMUP_KPH
    private var cooldownMs: Long = TreadmillBox.DEFAULT_COOLDOWN_MS
    private var hrMode: HrSourceMode = HrSourceMode.AUTO
    private var externalBpm: Int = 0
    private var externalBpmAtMs: Long = 0L
    private var simulatedGripBpm: Int = 0

    private var state = EngineState(boardMode = 1, boardOk = true)
    private var countdownUntilMs = 0L
    private var phaseEndsAtMs = 0L
    private var lastTickMs = 0L
    private var speedSum = 0.0
    private var inclineSum = 0.0
    private var pulseSum = 0L
    private var samples = 0
    private var ticking = false

    private val tickRunnable = object : Runnable {
        override fun run() {
            val keepRunning = synchronized(lock) { stepSimulationLocked() }
            emitCurrent()
            if (keepRunning) {
                mainHandler.postDelayed(this, 200L)
            } else {
                synchronized(lock) { ticking = false }
            }
        }
    }

    private fun ensureTickingLocked() {
        if (ticking) return
        ticking = true
        lastTickMs = SystemClock.elapsedRealtime()
        mainHandler.postDelayed(tickRunnable, 200L)
    }

    private fun emitCurrent() {
        val snap = synchronized(lock) { state }
        mainHandler.post {
            for (l in listeners) {
                try {
                    l.onUpdate(snap, UsbLinkState.CONNECTED)
                } catch (_: Throwable) {}
            }
        }
    }

    /** Simulator-only helper: pull or re-insert the virtual DMK safety key on an emulator. */
    fun simulateSafetyKeyOut(out: Boolean) {
        synchronized(lock) {
            state = if (out) {
                countdownUntilMs = 0L
                state.copy(
                    dmk = true,
                    boardMode = 8,
                    session = if (state.hasActiveSession) EngineSession.PAUSED else state.session,
                    speedKph = 0.0,
                    targetSpeedKph = 0.0,
                    awaitingStart = false,
                    startInSec = 0,
                    ramping = "",
                )
            } else {
                state.copy(dmk = false, boardMode = 1)
            }
        }
        emitCurrent()
    }

    /** Simulator-only helper: set simulated hand-grip heart-rate BPM. */
    fun simulateGripPulse(bpm: Int) {
        synchronized(lock) { simulatedGripBpm = bpm.coerceIn(0, 240) }
    }

    override fun currentState(): EngineState = synchronized(lock) { state }
    override fun usbState(): UsbLinkState = UsbLinkState.CONNECTED
    override fun usbError(): String? = null

    override fun addListener(listener: TreadmillBox.Listener) {
        listeners.addIfAbsent(listener)
        val snap = currentState()
        mainHandler.post { listener.onUpdate(snap, UsbLinkState.CONNECTED) }
    }

    override fun removeListener(listener: TreadmillBox.Listener) {
        listeners.remove(listener)
    }

    override fun startWorkout() {
        recordMarker("sim", "startWorkout")
        synchronized(lock) {
            if (state.dmk) return
            val now = SystemClock.elapsedRealtime()
            val session = if (warmupMs > 0L) EngineSession.WARMUP else EngineSession.ACTIVE
            countdownUntilMs = now + 3_000L
            phaseEndsAtMs = if (warmupMs > 0L) countdownUntilMs + warmupMs else 0L
            speedSum = 0.0; inclineSum = 0.0; pulseSum = 0L; samples = 0
            val startKph = warmupKph.coerceIn(state.minKph, state.maxKph)
            state = EngineState(
                session = session,
                selectedSpeedKph = startKph,
                targetSpeedKph = startKph,
                awaitingStart = true,
                startInSec = 3,
                ramping = "warmup",
                phaseLeftSec = if (warmupMs > 0L) warmupMs / 1000.0 else 0.0,
                boardMode = 1,
            )
            ensureTickingLocked()
        }
        emitCurrent()
    }

    override fun skipWarmup() {
        synchronized(lock) {
            if (state.session != EngineSession.WARMUP) return
            phaseEndsAtMs = 0L
            state = state.copy(session = EngineSession.ACTIVE, phaseLeftSec = 0.0, ramping = "")
        }
        emitCurrent()
    }

    override fun skipCooldown() {
        synchronized(lock) {
            if (state.session != EngineSession.COOLDOWN) return
            finishToSummaryLocked()
        }
        emitCurrent()
    }

    override fun pauseBelt() {
        synchronized(lock) {
            if (!state.hasActiveSession) return
            countdownUntilMs = 0L
            val resume = if (state.selectedSpeedKph > 0.0) state.selectedSpeedKph else warmupKph
            state = state.copy(
                session = EngineSession.PAUSED,
                speedKph = 0.0,
                targetSpeedKph = 0.0,
                resumeKph = resume,
                awaitingStart = false,
                startInSec = 0,
                ramping = "",
                boardMode = 3,
            )
        }
        emitCurrent()
    }

    override fun resumeBelt() {
        synchronized(lock) {
            if (state.session != EngineSession.PAUSED || state.dmk) return
            val now = SystemClock.elapsedRealtime()
            val target = (if (state.resumeKph > 0.0) state.resumeKph else warmupKph)
                .coerceIn(state.minKph, state.maxKph)
            countdownUntilMs = now + 3_000L
            state = state.copy(
                session = EngineSession.ACTIVE,
                selectedSpeedKph = target,
                targetSpeedKph = target,
                awaitingStart = true,
                startInSec = 3,
                ramping = "resume",
            )
            ensureTickingLocked()
        }
        emitCurrent()
    }

    override fun endWorkout() = endWorkout(cooldownMs)

    override fun endWorkout(cooldownMs: Long) {
        synchronized(lock) {
            if (state.session == EngineSession.WELCOME || state.session == EngineSession.SUMMARY) return
            val safeCd = cooldownMs.coerceIn(0L, 3_600_000L)
            if (state.session == EngineSession.PAUSED || safeCd <= 0L || state.dmk) {
                finishToSummaryLocked()
            } else {
                val cdKph = warmupKph.coerceIn(state.minKph, state.maxKph)
                phaseEndsAtMs = SystemClock.elapsedRealtime() + safeCd
                state = state.copy(
                    session = EngineSession.COOLDOWN,
                    selectedSpeedKph = cdKph,
                    targetSpeedKph = cdKph,
                    targetInclinePct = 0.0,
                    phaseLeftSec = safeCd / 1000.0,
                    ramping = "cooldown",
                )
                ensureTickingLocked()
            }
        }
        emitCurrent()
    }

    override fun home() {
        synchronized(lock) {
            countdownUntilMs = 0L
            phaseEndsAtMs = 0L
            state = EngineState(session = EngineSession.WELCOME, boardMode = 1, boardOk = true)
        }
        emitCurrent()
    }

    override fun stepSpeed(deltaKph: Double) {
        if (!deltaKph.isFinite()) return
        synchronized(lock) { setSpeedLocked(state.selectedSpeedKph + deltaKph) }
        emitCurrent()
    }

    override fun setSpeed(kph: Double) {
        if (!kph.isFinite()) return
        synchronized(lock) { setSpeedLocked(kph) }
        emitCurrent()
    }

    private fun setSpeedLocked(kph: Double) {
        if (!EngineSession.isMoving(state.session)) return
        val clamped = kph.coerceIn(state.minKph, state.maxKph)
        state = state.copy(selectedSpeedKph = clamped, targetSpeedKph = clamped)
        ensureTickingLocked()
    }

    override fun setResumeSpeed(kph: Double) {
        if (!kph.isFinite()) return
        synchronized(lock) {
            if (state.session != EngineSession.PAUSED) return
            state = state.copy(resumeKph = kph.coerceIn(state.minKph, state.maxKph))
        }
        emitCurrent()
    }

    override fun stepIncline(deltaPct: Double) {
        if (!deltaPct.isFinite()) return
        synchronized(lock) {
            val target = (state.targetInclinePct + deltaPct).coerceIn(state.minGrade, state.maxGrade)
            state = state.copy(targetInclinePct = target)
            ensureTickingLocked()
        }
        emitCurrent()
    }

    override fun cycleFan() = setFan((synchronized(lock) { state.fanLevel } + 1) % 4)

    override fun setFan(level: Int) {
        synchronized(lock) { state = state.copy(fanLevel = level.coerceIn(0, 3)) }
        emitCurrent()
    }

    override fun ackSafetyKey() {
        synchronized(lock) {
            if (!state.dmk) state = state.copy(boardMode = 1)
        }
        emitCurrent()
    }

    override fun wakeState(): String = "awake"
    override fun wakeBoard() {}

    override fun configureWorkout(warmupMs: Long, warmupKph: Double, cooldownMs: Long) {
        synchronized(lock) {
            this.warmupMs = warmupMs.coerceIn(0L, 3_600_000L)
            this.warmupKph = if (warmupKph.isFinite() && warmupKph > 0.0) {
                warmupKph.coerceIn(TreadmillBox.MIN_WARMUP_KPH, TreadmillBox.MAX_WARMUP_KPH)
            } else {
                TreadmillBox.DEFAULT_WARMUP_KPH
            }
            this.cooldownMs = cooldownMs.coerceIn(0L, 3_600_000L)
        }
    }

    override fun setHeartRateMode(mode: HrSourceMode) {
        synchronized(lock) { this.hrMode = mode }
    }

    override fun reportExternalHeartRate(bpm: Int) {
        synchronized(lock) {
            externalBpm = if (bpm in 1..250) bpm else 0
            externalBpmAtMs = SystemClock.elapsedRealtime()
        }
    }

    override fun dumpFlightBox(reason: String): String? = recorder.dump(reason)

    override fun recordMarker(tag: String, text: String) {
        recorder.recordCommand(SystemClock.elapsedRealtime(), System.currentTimeMillis(), tag.take(24), text.take(200))
    }

    override fun flightSnapshot(): List<FlightRecorder.Event> = recorder.snapshot()

    private fun finishToSummaryLocked() {
        countdownUntilMs = 0L
        phaseEndsAtMs = 0L
        state = state.copy(
            session = EngineSession.SUMMARY,
            speedKph = 0.0,
            targetSpeedKph = 0.0,
            selectedSpeedKph = 0.0,
            targetInclinePct = 0.0,
            awaitingStart = false,
            startInSec = 0,
            phaseLeftSec = 0.0,
            ramping = "",
            boardMode = 4,
        )
    }

    private fun stepSimulationLocked(): Boolean {
        val now = SystemClock.elapsedRealtime()
        val dtSec = ((now - lastTickMs).coerceIn(0L, 1_000L)) / 1000.0
        lastTickMs = now

        if (!EngineSession.isMoving(state.session)) {
            if (abs(state.actualInclinePct - state.targetInclinePct) > 0.05) {
                val step = 1.0 * dtSec
                val nextInc = moveTowards(state.actualInclinePct, state.targetInclinePct, step)
                state = state.copy(actualInclinePct = nextInc)
                return true
            }
            return false
        }

        if (countdownUntilMs > now) {
            val left = ceil((countdownUntilMs - now) / 1000.0).toInt().coerceAtLeast(1)
            state = state.copy(awaitingStart = true, startInSec = left)
            return true
        }
        countdownUntilMs = 0L

        val nextKph = moveTowards(state.speedKph, state.targetSpeedKph, 1.2 * dtSec)
        val nextInc = moveTowards(state.actualInclinePct, state.targetInclinePct, 1.0 * dtSec)
        val dist = state.distanceM + (nextKph / 3.6) * dtSec
        val elapsed = state.elapsedSec + dtSec
        val kcal = state.caloriesKcal + (nextKph * 0.022) * dtSec

        val freshExt = if (externalBpm in 1..250 && now - externalBpmAtMs < TreadmillBox.EXTERNAL_HR_STALE_MS) externalBpm else 0
        val pulse = when (hrMode) {
            HrSourceMode.GRIPS -> simulatedGripBpm
            HrSourceMode.STRAP -> freshExt
            HrSourceMode.AUTO -> if (freshExt > 0) freshExt else simulatedGripBpm
        }

        samples++
        speedSum += nextKph
        inclineSum += nextInc
        if (pulse > 0) pulseSum += pulse

        var nextSession = state.session
        var phaseLeft = 0.0
        var ramping = if (abs(nextKph - state.targetSpeedKph) > 0.05) state.ramping.ifEmpty { "speed" } else ""

        if (nextSession == EngineSession.WARMUP && phaseEndsAtMs > 0L) {
            if (now >= phaseEndsAtMs) {
                nextSession = EngineSession.ACTIVE
                phaseEndsAtMs = 0L
                ramping = ""
            } else {
                phaseLeft = (phaseEndsAtMs - now) / 1000.0
            }
        } else if (nextSession == EngineSession.COOLDOWN && phaseEndsAtMs > 0L) {
            if (now >= phaseEndsAtMs) {
                state = state.copy(
                    distanceM = dist,
                    elapsedSec = elapsed,
                    caloriesKcal = kcal,
                )
                finishToSummaryLocked()
                return true
            } else {
                phaseLeft = (phaseEndsAtMs - now) / 1000.0
            }
        }

        state = state.copy(
            session = nextSession,
            speedKph = nextKph,
            actualInclinePct = nextInc,
            distanceM = dist,
            elapsedSec = elapsed,
            caloriesKcal = kcal,
            pulseBpm = pulse,
            awaitingStart = false,
            startInSec = 0,
            phaseLeftSec = phaseLeft,
            ramping = ramping,
            avgSpeedKph = speedSum / samples,
            maxSpeedKph = max(state.maxSpeedKph, nextKph),
            avgInclinePct = inclineSum / samples,
            maxInclinePct = max(state.maxInclinePct, nextInc),
            avgPulseBpm = if (pulseSum > 0) (pulseSum / samples).toInt() else state.avgPulseBpm,
            maxPulseBpm = max(state.maxPulseBpm, pulse),
            boardMode = 2,
        )
        return true
    }

    private fun moveTowards(curr: Double, target: Double, maxDelta: Double): Double =
        if (curr < target) min(target, curr + maxDelta) else max(target, curr - maxDelta)
}
