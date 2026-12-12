package dev.stride.next.core

import android.os.FakeAndroidScheduler
import dev.stride.next.engine.EngineSession
import dev.stride.next.engine.EngineState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class SimulatedTreadmillBoxTest {

    private lateinit var box: SimulatedTreadmillBox

    @Before
    fun setUp() {
        FakeAndroidScheduler.reset()
        box = TreadmillBox.createSimulated()
    }

    @Test
    fun initialStateAndMetadataMatchContract() {
        val s = box.currentState()
        assertEquals(EngineSession.WELCOME, s.session)
        assertEquals("welcome", s.mode)
        assertFalse(s.hasActiveSession)
        assertTrue(s.boardOk)
        assertEquals(1, s.boardMode)
        assertEquals(UsbLinkState.CONNECTED, box.usbState())
        assertNull(box.usbError())
        assertEquals("awake", box.wakeState())
        assertTrue(box.coreHash.endsWith("-sim"))
        assertTrue(box.engineHash.endsWith("-sim"))
        assertNull(box.dumpFlightBox("test"))
    }

    @Test
    fun listenerReceivesInitialAndUpdatedStatesAndIsolatesExceptions() {
        val seen = mutableListOf<Pair<EngineState, UsbLinkState>>()
        val goodListener = TreadmillBox.Listener { st, usb -> seen += st to usb }

        // Initial delivery is posted to main looper
        box.addListener(goodListener)
        assertEquals(0, seen.size)
        FakeAndroidScheduler.drainDue()
        assertEquals(1, seen.size)
        assertEquals(EngineSession.WELCOME, seen.last().first.session)
        assertEquals(UsbLinkState.CONNECTED, seen.last().second)

        // A listener throwing during emitCurrent() must not crash or block sibling listeners
        var badCalls = 0
        val throwingOnUpdate = TreadmillBox.Listener { _, _ ->
            badCalls++
            if (badCalls > 1) throw RuntimeException("simulated UI crash")
        }
        box.addListener(throwingOnUpdate)
        FakeAndroidScheduler.drainDue()

        box.setFan(2)
        FakeAndroidScheduler.drainDue()
        assertEquals(2, badCalls)
        assertEquals(2, seen.last().first.fanLevel)

        box.removeListener(goodListener)
        val countBefore = seen.size
        box.setFan(3)
        FakeAndroidScheduler.drainDue()
        assertEquals(countBefore, seen.size)
    }

    @Test
    fun fullWorkoutLifecycleCountdownWarmupActivePauseResumeCooldownSummaryHome() {
        box.configureWorkout(warmupMs = 4_000L, warmupKph = 3.5, cooldownMs = 3_000L)
        box.startWorkout()

        // Immediately after startWorkout: 3-second pre-start countdown in WARMUP
        var s = box.currentState()
        assertEquals(EngineSession.WARMUP, s.session)
        assertTrue(s.awaitingStart)
        assertEquals(3, s.startInSec)
        assertEquals(3.5, s.selectedSpeedKph, 1e-6)
        assertEquals(3.5, s.targetSpeedKph, 1e-6)

        // Advance 1.2 s -> countdown still active (2 s left), belt still at 0
        FakeAndroidScheduler.advanceBy(1_200L)
        s = box.currentState()
        assertTrue(s.awaitingStart)
        assertEquals(2, s.startInSec)
        assertEquals(0.0, s.speedKph, 1e-6)

        // Finish 3 s countdown + 1 s into warmup -> belt moving, phaseLeft ticking down
        FakeAndroidScheduler.advanceBy(2_800L)
        s = box.currentState()
        assertFalse(s.awaitingStart)
        assertEquals(0, s.startInSec)
        assertEquals(EngineSession.WARMUP, s.session)
        assertTrue(s.speedKph > 0.5)
        assertTrue(s.distanceM > 0.0)
        assertTrue(s.elapsedSec > 0.5)
        assertTrue(s.phaseLeftSec in 2.5..3.5)

        // Let remaining 3 s of warmup finish -> automatic transition to ACTIVE
        FakeAndroidScheduler.advanceBy(3_200L)
        s = box.currentState()
        assertEquals(EngineSession.ACTIVE, s.session)
        assertEquals(0.0, s.phaseLeftSec, 1e-6)
        assertEquals(3.5, s.speedKph, 0.05)

        // Increase speed to 8.0 km/h and let belt reach target
        box.setSpeed(8.0)
        FakeAndroidScheduler.advanceBy(5_000L)
        s = box.currentState()
        assertEquals(8.0, s.speedKph, 0.05)
        assertEquals(8.0, s.maxSpeedKph, 0.05)
        assertTrue(s.caloriesKcal > 0.0)

        // Pause belt (primary red STOP action)
        box.pauseBelt()
        s = box.currentState()
        assertEquals(EngineSession.PAUSED, s.session)
        assertEquals(0.0, s.speedKph, 1e-6)
        assertEquals(0.0, s.targetSpeedKph, 1e-6)
        assertEquals(8.0, s.resumeKph, 1e-6)
        assertEquals(3, s.boardMode)

        // Adjust resume speed while paused, then resume
        box.setResumeSpeed(6.4)
        assertEquals(6.4, box.currentState().resumeKph, 1e-6)
        box.resumeBelt()
        s = box.currentState()
        assertEquals(EngineSession.ACTIVE, s.session)
        assertTrue(s.awaitingStart)
        assertEquals("resume", s.ramping)
        assertEquals(6.4, s.targetSpeedKph, 1e-6)

        // Advance through 3 s resume countdown + ramp up
        FakeAndroidScheduler.advanceBy(9_000L)
        s = box.currentState()
        assertFalse(s.awaitingStart)
        assertEquals(6.4, s.speedKph, 0.05)

        // End workout -> enters COOLDOWN for 3 s and returns target incline to 0
        box.stepIncline(4.0)
        FakeAndroidScheduler.advanceBy(2_000L)
        box.endWorkout()
        s = box.currentState()
        assertEquals(EngineSession.COOLDOWN, s.session)
        assertEquals(3.5, s.targetSpeedKph, 1e-6)
        assertEquals(0.0, s.targetInclinePct, 1e-6)
        assertEquals("cooldown", s.ramping)

        // Wait out 3 s cooldown -> automatic transition to SUMMARY
        FakeAndroidScheduler.advanceBy(3_200L)
        s = box.currentState()
        assertEquals(EngineSession.SUMMARY, s.session)
        assertEquals(0.0, s.speedKph, 1e-6)
        assertEquals(4, s.boardMode)
        assertTrue(s.distanceM > 0.0)
        assertTrue(s.elapsedSec > 10.0)

        // Return home -> clean WELCOME state
        box.home()
        s = box.currentState()
        assertEquals(EngineSession.WELCOME, s.session)
        assertEquals(0.0, s.distanceM, 1e-6)
        assertEquals(0.0, s.elapsedSec, 1e-6)
    }

    @Test
    fun zeroWarmupSkipsDirectlyToActiveAndSkipHelpersWork() {
        box.configureWorkout(warmupMs = 0L, warmupKph = 4.0, cooldownMs = 60_000L)
        box.startWorkout()
        assertEquals(EngineSession.ACTIVE, box.currentState().session)

        // Skip warmup is a no-op when already ACTIVE
        box.skipWarmup()
        assertEquals(EngineSession.ACTIVE, box.currentState().session)

        // End with explicit 0 ms cooldown goes straight to SUMMARY
        box.endWorkout(0L)
        assertEquals(EngineSession.SUMMARY, box.currentState().session)

        // Restart with warmup, then skipWarmup and skipCooldown
        box.home()
        box.configureWorkout(warmupMs = 60_000L, warmupKph = 3.0, cooldownMs = 60_000L)
        box.startWorkout()
        assertEquals(EngineSession.WARMUP, box.currentState().session)
        box.skipWarmup()
        assertEquals(EngineSession.ACTIVE, box.currentState().session)

        FakeAndroidScheduler.advanceBy(4_000L)
        box.endWorkout()
        assertEquals(EngineSession.COOLDOWN, box.currentState().session)
        box.skipCooldown()
        assertEquals(EngineSession.SUMMARY, box.currentState().session)
    }

    @Test
    fun endWorkoutFromPausedGoesDirectlyToSummaryAndIdleEndIsNoOp() {
        box.endWorkout()
        assertEquals(EngineSession.WELCOME, box.currentState().session)

        box.configureWorkout(warmupMs = 0L, warmupKph = 3.0, cooldownMs = 60_000L)
        box.startWorkout()
        FakeAndroidScheduler.advanceBy(4_000L)
        box.pauseBelt()
        assertEquals(EngineSession.PAUSED, box.currentState().session)

        box.endWorkout()
        assertEquals(EngineSession.SUMMARY, box.currentState().session)

        // Calling endWorkout again from SUMMARY is a no-op
        box.endWorkout()
        assertEquals(EngineSession.SUMMARY, box.currentState().session)
    }

    @Test
    fun speedInclineFanAndConfigClampingRejectInvalidValues() {
        // Speed commands ignored in WELCOME
        box.setSpeed(10.0)
        box.stepSpeed(2.0)
        assertEquals(0.0, box.currentState().targetSpeedKph, 1e-6)

        // Incline adjusts even when stationary
        box.stepIncline(5.0)
        assertEquals(5.0, box.currentState().targetInclinePct, 1e-6)
        FakeAndroidScheduler.advanceBy(6_000L)
        assertEquals(5.0, box.currentState().actualInclinePct, 0.05)

        // Incline clamped to [minGrade..maxGrade] (-3..12) and NaN/Infinity ignored
        box.stepIncline(100.0)
        assertEquals(12.0, box.currentState().targetInclinePct, 1e-6)
        box.stepIncline(-100.0)
        assertEquals(-3.0, box.currentState().targetInclinePct, 1e-6)
        box.stepIncline(Double.NaN)
        box.stepIncline(Double.POSITIVE_INFINITY)
        assertEquals(-3.0, box.currentState().targetInclinePct, 1e-6)

        // Fan clamping and cycling
        box.setFan(99)
        assertEquals(3, box.currentState().fanLevel)
        box.cycleFan()
        assertEquals(0, box.currentState().fanLevel)
        box.cycleFan()
        assertEquals(1, box.currentState().fanLevel)
        box.setFan(-5)
        assertEquals(0, box.currentState().fanLevel)

        // Out-of-bounds configureWorkout values are safely clamped
        box.configureWorkout(warmupMs = -100L, warmupKph = Double.NaN, cooldownMs = 99_999_999L)
        box.startWorkout()
        assertEquals(EngineSession.ACTIVE, box.currentState().session)
        assertEquals(TreadmillBox.DEFAULT_WARMUP_KPH, box.currentState().targetSpeedKph, 1e-6)

        // Speed clamping while moving
        box.setSpeed(999.0)
        assertEquals(box.currentState().maxKph, box.currentState().targetSpeedKph, 1e-6)
        box.setSpeed(0.1)
        assertEquals(box.currentState().minKph, box.currentState().targetSpeedKph, 1e-6)
        box.setSpeed(Double.NaN)
        box.stepSpeed(Double.NEGATIVE_INFINITY)
        assertEquals(box.currentState().minKph, box.currentState().targetSpeedKph, 1e-6)
    }

    @Test
    fun heartRateModesAndTenSecondStalenessExpiration() {
        box.configureWorkout(warmupMs = 0L, warmupKph = 4.0, cooldownMs = 0L)
        box.startWorkout()
        FakeAndroidScheduler.advanceBy(3_400L) // past 3 s countdown

        // AUTO prefers fresh external strap over grips
        box.simulateGripPulse(110)
        box.reportExternalHeartRate(145, HrSourceMode.AUTO)
        FakeAndroidScheduler.advanceBy(400L)
        assertEquals(145, box.currentState().pulseBpm)

        // GRIPS ignores external strap
        box.setHeartRateMode(HrSourceMode.GRIPS)
        FakeAndroidScheduler.advanceBy(400L)
        assertEquals(110, box.currentState().pulseBpm)

        // STRAP uses only fresh external strap
        box.setHeartRateMode(HrSourceMode.STRAP)
        FakeAndroidScheduler.advanceBy(400L)
        assertEquals(145, box.currentState().pulseBpm)

        // After 10 s without refresh, external HR becomes stale -> STRAP drops to 0, AUTO falls back to grips
        FakeAndroidScheduler.advanceBy(TreadmillBox.EXTERNAL_HR_STALE_MS)
        assertEquals(0, box.currentState().pulseBpm)

        box.setHeartRateMode(HrSourceMode.AUTO)
        FakeAndroidScheduler.advanceBy(400L)
        assertEquals(110, box.currentState().pulseBpm)

        // Invalid BPM values (0, >250) clear external HR
        box.reportExternalHeartRate(300, HrSourceMode.STRAP)
        FakeAndroidScheduler.advanceBy(400L)
        assertEquals(0, box.currentState().pulseBpm)
    }

    @Test
    fun safetyKeyHaltsBeltAndBlocksStartAndResume() {
        box.configureWorkout(warmupMs = 0L, warmupKph = 5.0, cooldownMs = 60_000L)
        box.startWorkout()
        FakeAndroidScheduler.advanceBy(5_000L)
        assertTrue(box.currentState().speedKph > 1.0)

        // Pull virtual DMK safety key
        box.simulateSafetyKeyOut(true)
        var s = box.currentState()
        assertTrue(s.dmk)
        assertEquals(8, s.boardMode)
        assertEquals(EngineSession.PAUSED, s.session)
        assertEquals(0.0, s.speedKph, 1e-6)
        assertEquals(0.0, s.targetSpeedKph, 1e-6)
        assertFalse(s.awaitingStart)

        // Resume and startWorkout must be blocked while DMK is out
        box.resumeBelt()
        assertEquals(EngineSession.PAUSED, box.currentState().session)
        box.startWorkout()
        assertEquals(EngineSession.PAUSED, box.currentState().session)

        // endWorkout with DMK out forces SUMMARY (no cooldown)
        box.endWorkout(60_000L)
        assertEquals(EngineSession.SUMMARY, box.currentState().session)

        // Re-insert key and acknowledge
        box.simulateSafetyKeyOut(false)
        box.ackSafetyKey()
        s = box.currentState()
        assertFalse(s.dmk)
        assertEquals(1, s.boardMode)

        // Starting a new workout now succeeds
        box.startWorkout()
        assertEquals(EngineSession.ACTIVE, box.currentState().session)
        assertTrue(box.currentState().awaitingStart)
    }

    @Test
    fun markersAreRecordedInFlightSnapshot() {
        box.recordMarker("lab", "step-1-ok")
        box.startWorkout()
        val events = box.flightSnapshot()
        assertTrue(events.size >= 2)
        assertTrue(events.any { it.toJsonLine().contains("step-1-ok") })
        assertTrue(events.any { it.toJsonLine().contains("startWorkout") })
    }
}
