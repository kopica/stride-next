package dev.stride.next.engine

import dev.stride.next.engine.TreadmillLogic.Countdown
import dev.stride.next.engine.TreadmillLogic.PhysicalEvent
import dev.stride.next.engine.TreadmillLogic.Session
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TreadmillLogicTest {

    private class FakeVars : TreadmillLogic.Vars {
        override var session: Int = Session.WELCOME
        override var countdown: Countdown = Countdown.NONE
        override var countdownSince: Long = 0L
        override var countdownBoardMoving: Boolean = false
        override var wantBoardRunning: Boolean = false
        override var startFrame: Map<FitPro.Field, Double>? = null
        override var pendingWrite: Map<FitPro.Field, Double>? = null
        override var dmk: Boolean = false
        override var dmkLatched: Boolean = false
        override var stopping: Boolean = false
        override var targetKph: Double = 0.0
        override var pausedKph: Double = 0.0
        override var rampTo: Double = 0.0
        override var rampReason: String = ""
        override var accumulatedMs: Long = 0L
        override var activeSince: Long = 0L
        override var phaseEndsAt: Long = 0L
        override var lastBoardMode: Int? = FitPro.Mode.IDLE
        override var lastBoardKph: Double = 0.0
        override val warmupMs: Long = 120_000L
        override val warmupKph: Double = 3.0
        override val minKph: Double = 1.0
        override val maxKph: Double = 19.31

        var writeEpochs: Int = 0

        override fun queueWrite(w: Map<FitPro.Field, Double>?) {
            pendingWrite = w
            writeEpochs++
        }

        override fun abortStart(why: String) {
            countdown = Countdown.NONE
            countdownBoardMoving = false
            wantBoardRunning = false
            startFrame = null
            targetKph = 0.0
            rampTo = 0.0
            session = Session.WELCOME
            queueWrite(null)
        }
    }

    @Test
    fun snapHalfMph_snaps3KphTo2Mph() {
        assertEquals(2.0 * TreadmillLogic.KM_PER_MI, TreadmillLogic.snapHalfMph(3.0), 1e-6)
    }

    @Test
    fun stepHalfMph_neverStallsOnFitProWireEchoesOrRoundedKph() {
        val cases = listOf(
            1.0 to listOf(1.60, 1.61, 1.6),
            1.5 to listOf(2.41, 2.42, 2.4),
            2.0 to listOf(3.21, 3.22, 3.2),
            2.5 to listOf(4.02, 4.03, 4.0),
            3.0 to listOf(4.82, 4.83, 4.8),
            3.5 to listOf(5.63, 5.64, 5.6),
            4.0 to listOf(6.43, 6.44, 6.4),
            5.5 to listOf(8.85, 8.9),
            6.0 to listOf(9.65, 9.66, 9.7),
        )
        for ((mph, echoes) in cases) {
            for (echoKph in echoes) {
                val upMph = TreadmillLogic.stepHalfMph(echoKph, +0.5) / TreadmillLogic.KM_PER_MI
                val downMph = TreadmillLogic.stepHalfMph(echoKph, -0.5) / TreadmillLogic.KM_PER_MI
                assertEquals("Failed +0.5 from $echoKph km/h ($mph mph)", mph + 0.5, upMph, 1e-6)
                assertEquals("Failed -0.5 from $echoKph km/h ($mph mph)", mph - 0.5, downMph, 1e-6)
            }
        }
    }

    @Test
    fun stepHalfMph_snapsOffGridPhysicalSpeedsCleanly() {
        val offGrid = 2.2 * TreadmillLogic.KM_PER_MI // 3.54 km/h
        assertEquals(2.5 * TreadmillLogic.KM_PER_MI, TreadmillLogic.stepHalfMph(offGrid, +0.5), 1e-6)
        assertEquals(2.0 * TreadmillLogic.KM_PER_MI, TreadmillLogic.stepHalfMph(offGrid, -0.5), 1e-6)
    }

    @Test
    fun normalizeBoardKph_snapsHalfMphEchoesAndPreservesTenthMphPhysicalSteps() {
        assertEquals(2.0 * TreadmillLogic.KM_PER_MI, TreadmillLogic.normalizeBoardKph(3.21), 1e-6)
        assertEquals(2.0 * TreadmillLogic.KM_PER_MI, TreadmillLogic.normalizeBoardKph(3.22), 1e-6)
        assertEquals(3.54, TreadmillLogic.normalizeBoardKph(3.54), 1e-6) // 2.2 mph physical +
    }

    @Test
    fun staleStoppedStates_neverFirePhysicalStop() {
        assertEquals(PhysicalEvent.NONE, TreadmillLogic.detectPhysicalEvent(FitPro.Mode.RESULTS, FitPro.Mode.RESULTS))
        assertEquals(PhysicalEvent.NONE, TreadmillLogic.detectPhysicalEvent(FitPro.Mode.IDLE, FitPro.Mode.IDLE))
        assertEquals(PhysicalEvent.NONE, TreadmillLogic.detectPhysicalEvent(FitPro.Mode.PAUSE, FitPro.Mode.PAUSE))
        assertEquals(PhysicalEvent.NONE, TreadmillLogic.detectPhysicalEvent(FitPro.Mode.RESULTS, FitPro.Mode.IDLE))
    }

    @Test
    fun adjustedBaseline_preservesDistanceAcrossBoardOdometerReset() {
        var base = 0.0
        var session = 48.0
        base = TreadmillLogic.adjustedBaseline(rawValue = 0.0, currentBaseline = base, sessionValue = session)
        session = (0.0 - base).coerceAtLeast(0.0)
        assertEquals(48.0, session, 1e-6)

        base = TreadmillLogic.adjustedBaseline(rawValue = 4.0, currentBaseline = base, sessionValue = session)
        session = (4.0 - base).coerceAtLeast(0.0)
        assertEquals(52.0, session, 1e-6)
    }

    @Test
    fun scenario_secondPhysicalStopDuringResumeCountdown_thenResumeFromResults() {
        val v = FakeVars()
        v.session = Session.ACTIVE
        v.activeSince = 10_000L
        v.targetKph = 6.0 * TreadmillLogic.KM_PER_MI
        v.lastBoardMode = FitPro.Mode.RUNNING

        TreadmillLogic.applyBoardMode(v, FitPro.Mode.RUNNING, FitPro.Mode.PAUSE, nowMs = 40_000L)
        v.lastBoardMode = FitPro.Mode.PAUSE
        assertEquals(Session.PAUSED, v.session)
        assertEquals(30_000L, v.accumulatedMs)
        assertEquals(6.0 * TreadmillLogic.KM_PER_MI, v.pausedKph, 1e-6)

        assertTrue(TreadmillLogic.beginResume(v, fromBoard = false, nowMs = 100_000L))
        assertTrue(TreadmillLogic.tickCountdown(v, nowMs = 101_000L, durationMs = 3_000L))

        TreadmillLogic.applyBoardMode(v, FitPro.Mode.PAUSE, FitPro.Mode.RESULTS, nowMs = 102_000L)
        v.lastBoardMode = FitPro.Mode.RESULTS
        assertEquals(Session.PAUSED, v.session)
        assertEquals(Countdown.NONE, v.countdown)
        assertEquals(30_000L, v.accumulatedMs)
        assertEquals(6.0 * TreadmillLogic.KM_PER_MI, v.pausedKph, 1e-6)

        assertTrue(TreadmillLogic.beginResume(v, fromBoard = false, nowMs = 105_000L))
        TreadmillLogic.applyBoardMode(v, FitPro.Mode.RESULTS, FitPro.Mode.RESULTS, nowMs = 106_000L)
        assertEquals(Countdown.RESUME, v.countdown)

        assertFalse(TreadmillLogic.tickCountdown(v, nowMs = 108_000L, durationMs = 3_000L))
        assertTrue(v.wantBoardRunning)
        assertEquals(6.0 * TreadmillLogic.KM_PER_MI, v.rampTo, 1e-6)
    }

    @Test
    fun scenario_physicalStartFromPauseResultsAndIdle_resumesToSelectedSpeed() {
        for (stoppedMode in listOf(FitPro.Mode.PAUSE, FitPro.Mode.RESULTS, FitPro.Mode.IDLE)) {
            val v = FakeVars()
            v.session = Session.PAUSED
            v.lastBoardMode = stoppedMode
            v.pausedKph = 4.0 * TreadmillLogic.KM_PER_MI

            TreadmillLogic.applyBoardMode(v, stoppedMode, FitPro.Mode.RUNNING, nowMs = 5_000L)
            v.lastBoardMode = FitPro.Mode.RUNNING
            assertEquals(Session.ACTIVE, v.session)
            assertEquals(Countdown.RESUME, v.countdown)
            assertTrue(v.countdownBoardMoving)

            assertFalse(TreadmillLogic.tickCountdown(v, nowMs = 8_000L, durationMs = 3_000L))
            assertFalse(v.wantBoardRunning)
            assertEquals(4.0 * TreadmillLogic.KM_PER_MI, v.rampTo, 1e-6)
        }
    }

    @Test
    fun scenario_safetyKeyDmk_wipesPausedSpeedAndBlocksResumeUntilAcked() {
        val v = FakeVars()
        v.session = Session.ACTIVE
        v.activeSince = 0L
        v.targetKph = 8.0 * TreadmillLogic.KM_PER_MI
        v.pausedKph = 8.0 * TreadmillLogic.KM_PER_MI

        TreadmillLogic.applyBoardMode(v, FitPro.Mode.RUNNING, FitPro.Mode.DMK, nowMs = 15_000L)
        assertTrue(v.dmk)
        assertEquals(Session.PAUSED, v.session)
        assertEquals(0.0, v.pausedKph, 1e-6)
        assertEquals(15_000L, v.accumulatedMs)

        TreadmillLogic.applyBoardMode(v, FitPro.Mode.DMK, FitPro.Mode.PAUSE, nowMs = 15_200L)
        assertFalse(TreadmillLogic.beginResume(v, fromBoard = false, nowMs = 16_000L))

        v.dmkLatched = false
        v.dmk = false
        assertTrue(TreadmillLogic.beginResume(v, fromBoard = false, nowMs = 17_000L))
        assertFalse(TreadmillLogic.tickCountdown(v, nowMs = 20_000L, durationMs = 3_000L))
        assertEquals(2.0 * TreadmillLogic.KM_PER_MI, v.rampTo, 1e-6)
    }

    @Test
    fun scenario_physicalStopDuringStartCountdown_abortsToWelcome() {
        val v = FakeVars()
        v.session = Session.WARMUP
        TreadmillLogic.beginStartCountdown(v, nowMs = 1_000L)
        TreadmillLogic.applyBoardMode(v, FitPro.Mode.IDLE, FitPro.Mode.PAUSE, nowMs = 2_000L)
        assertEquals(Session.WELCOME, v.session)
        assertEquals(Countdown.NONE, v.countdown)
        assertNull(v.pendingWrite)
    }

    @Test
    fun scenario_screenStopSendsPauseImmediatelyAtHighSpeedWithoutZeroKph() {
        val v = FakeVars()
        v.session = Session.ACTIVE
        v.targetKph = 10.0 * TreadmillLogic.KM_PER_MI // 16.09 km/h (10 mph)
        TreadmillLogic.enterPaused(v, fromBoard = false, reason = "stop pressed", nowMs = 10_000L)
        assertFalse(v.stopping)
        assertEquals(10.0 * TreadmillLogic.KM_PER_MI, v.pausedKph, 1e-6)
        assertEquals(mapOf(FitPro.Field.WORKOUT_MODE to FitPro.Mode.PAUSE.toDouble()), v.pendingWrite)
        assertFalse(v.pendingWrite!!.containsKey(FitPro.Field.KPH))
    }

    @Test
    fun scenario_pauseMidRamp_preservesFinalRampTargetSpeed() {
        val v = FakeVars()
        v.session = Session.ACTIVE
        v.targetKph = 2.4 // mid-ramp step
        v.rampTo = 6.0 * TreadmillLogic.KM_PER_MI
        v.rampReason = "resuming"
        TreadmillLogic.enterPaused(v, fromBoard = true, reason = "physical STOP", nowMs = 20_000L)
        assertEquals(6.0 * TreadmillLogic.KM_PER_MI, v.pausedKph, 1e-6)
    }

    @Test
    fun scenario_virtualStopDuringResumeCountdownAfterPhysicalStart_sendsPauseAlone() {
        val v = FakeVars()
        v.session = Session.PAUSED
        v.accumulatedMs = 45_000L
        v.pausedKph = 5.0 * TreadmillLogic.KM_PER_MI

        TreadmillLogic.applyBoardMode(v, FitPro.Mode.PAUSE, FitPro.Mode.RUNNING, nowMs = 50_000L)
        TreadmillLogic.enterPaused(v, fromBoard = false, reason = "stop pressed", nowMs = 51_000L)
        assertEquals(Session.PAUSED, v.session)
        assertEquals(45_000L, v.accumulatedMs)
        assertEquals(5.0 * TreadmillLogic.KM_PER_MI, v.pausedKph, 1e-6)
        assertEquals(mapOf(FitPro.Field.WORKOUT_MODE to FitPro.Mode.PAUSE.toDouble()), v.pendingWrite)
    }

    @Test
    fun nextStartMode_wakesSleepIntoIdle() {
        assertEquals(FitPro.Mode.IDLE, TreadmillLogic.nextStartMode(FitPro.Mode.SLEEP))
        assertEquals(FitPro.Mode.IDLE, TreadmillLogic.nextStartMode(FitPro.Mode.RESULTS))
        assertEquals(FitPro.Mode.WARM_UP, TreadmillLogic.nextStartMode(FitPro.Mode.IDLE))
        assertEquals(FitPro.Mode.RESUME, TreadmillLogic.nextStartMode(FitPro.Mode.PAUSE))
        assertNull(TreadmillLogic.nextStartMode(FitPro.Mode.RUNNING))
    }
}
