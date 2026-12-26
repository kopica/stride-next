package dev.stride.next.engine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * End-to-end deterministic tests driving the complete [TreadmillEngine] against
 * [FakeFitProBoard] + [VirtualClock] with `strictFirewall = true`.
 *
 * Covers all 5 physical hardware bugs reported on STRIDE Next and all critical
 * FitPro sw 83 edge cases (DMK bursts, SecurityBlock re-locks, USB loss, sleep/wake,
 * unattended belt runaway, and NaN/Infinity UI boundary attacks).
 */
class TreadmillEngineQuirksAndBugsTest {

    private class Harness(
        val board: FakeFitProBoard = FakeFitProBoard(),
        val clock: VirtualClock = VirtualClock(),
        var warmupMs: Long = 120_000L,
        var warmupKph: Double = 3.0,
        keyDetector: KeyObjectStopDetector = KeyObjectStopDetector.KeyCodeU16(),
    ) {
        val states = ArrayList<EngineState>()
        val dumpedFiles = ArrayList<Pair<String, String>>()
        val incidents = ArrayList<String>()

        val recorder = FlightRecorder(
            capacity = 1000,
            dumpSink = { reason, jsonl ->
                dumpedFiles.add(reason to jsonl)
                "/virtual/flight-$reason.jsonl"
            },
            incidentSink = { _, _, line -> incidents.add(line) },
        )

        val engine = TreadmillEngine(
            rawTransport = board,
            clock = clock,
            logger = EngineLogger.NoOp,
            flightRecorder = recorder,
            keyObjectStopDetector = keyDetector,
            strictFirewall = true,
            warmupMsProvider = { warmupMs },
            warmupKphProvider = { warmupKph },
            pulseProvider = { if (it > 0) it else 72 },
            onState = { states.add(it) },
        )

        fun boot() {
            assertTrue("initBoardSession must succeed", engine.initBoardSession())
            assertFalse("board must be unlocked after initBoardSession", board.locked)
            assertEquals("IDLE_MODE_LOCKOUT must be cleared to 0", 0, board.idleModeLockout)
        }

        fun stepTicks(ticks: Int) {
            repeat(ticks) {
                clock.advanceBy(TreadmillEngine.POLL_MS)
                board.advancePhysics(TreadmillEngine.POLL_MS)
                engine.tickOnce()
            }
        }

        fun advanceMs(totalMs: Long) {
            val ticks = (totalMs / TreadmillEngine.POLL_MS).toInt()
            stepTicks(ticks)
            val rem = totalMs % TreadmillEngine.POLL_MS
            if (rem > 0L) {
                clock.advanceBy(rem)
                board.advancePhysics(rem)
                engine.tickOnce()
            }
        }

        /** Simulate immediate wakeup poll triggered by `clock.wakePoll()` (< 5 ms latency). */
        fun serviceImmediateWake() {
            if (clock.consumeWake()) {
                clock.advanceBy(2L)
                board.advancePhysics(2L)
                engine.tickOnce()
            }
        }
    }

    @Test
    fun coldBoot_whenBoardStartsSecurityLocked_unlocksBeforeReadWriteProbe() {
        val board = FakeFitProBoard(softwareVersion = 83, locked = true)
        assertTrue(board.locked)
        val h = Harness(board = board)
        h.boot()
        assertEquals(FitPro.Dev.TREADMILL, h.engine.currentState().deviceId)
        assertFalse(h.engine.currentState().boardLocked)
    }

    // =========================================================================
    // Bug #1: Resume after pause must ramp back to the previous speed (e.g. 6 mph),
    // NEVER get aborted & stuck at 2 mph (3.22 km/h) when RESUME resets board KPH!
    // =========================================================================
    @Test
    fun bug1_resumeAfterPause_rampsBackToMemorizedSpeedInsteadOfStallingAt2Mph() {
        val h = Harness()
        h.board.kphEchoBiasCenti = -1 // Also test FitPro's -0.01 km/h echo (3.21 for 3.22)
        h.board.delayedResumeStartCentiKph = null // Exercise immediate 3.22 km/h (2 mph) reset quirk
        h.boot()

        // Start workout, pass 3s countdown + initial warmup ramp
        h.engine.startWorkout()
        h.advanceMs(3_200L) // complete 3s countdown -> sends WarmUp
        h.advanceMs(4_000L) // complete warmup ramp to 2.0 mph (3.22 km/h)
        h.engine.skipWarmup()

        // User sets speed to 6.0 mph (9.656 km/h) and runs for 10 seconds
        val sixMphKph = 6.0 * TreadmillLogic.KM_PER_MI
        h.engine.setSpeed(sixMphKph)
        h.advanceMs(10_000L)
        assertEquals(sixMphKph, h.engine.currentState().targetSpeedKph, 0.05)

        // User pauses via screen STOP
        h.engine.pause()
        h.serviceImmediateWake()
        assertEquals(EngineSession.PAUSED, h.engine.currentState().session)
        assertEquals(FitPro.Mode.PAUSE, h.board.workoutMode)
        assertEquals(sixMphKph, h.engine.currentState().resumeKph, 0.05)

        // User taps RESUME: during 3s countdown AND throughout resume ramp,
        // `selectedSpeedKph` must stay at 6.0 mph (never drop to 2 mph)
        h.engine.resume()
        h.advanceMs(1_000L)
        assertTrue(h.engine.currentState().awaitingStart)
        assertEquals(sixMphKph, h.engine.currentState().selectedSpeedKph, 0.05)

        // Complete countdown: board receives WORKOUT_MODE=RESUME and resets its KPH to 3.22 (2 mph)!
        h.advanceMs(2_400L)
        assertEquals(FitPro.Mode.RUNNING, h.board.workoutMode)
        assertEquals("selectedSpeedKph must stay 6 mph during ramp", sixMphKph, h.engine.currentState().selectedSpeedKph, 0.05)

        // Advance 10 seconds for the 1.0 km/h/s ramp (1.6 -> 9.66 km/h takes ~8.2 s)
        h.advanceMs(10_000L)
        val finalState = h.engine.currentState()
        assertEquals(EngineSession.ACTIVE, finalState.session)
        assertEquals("", finalState.ramping)
        assertEquals("Belt target speed must reach 6.0 mph (not stuck at 2.0 mph!)", sixMphKph, finalState.targetSpeedKph, 0.05)
        assertEquals("Board KPH register must reach 6.0 mph", sixMphKph, h.board.targetKph, 0.05)
    }

    // =========================================================================
    // Bug #2: Physical STOP pressed during initial 3s start countdown while board
    // is already in IDLE (1) — detected via isolated KeyObject (field 7) probe!
    // =========================================================================
    @Test
    fun bug2_physicalStopDuringInitialStartCountdownInIdle_cancelsViaKeyObjectProbe() {
        val h = Harness()
        h.boot()
        assertEquals(FitPro.Mode.IDLE, h.board.workoutMode)

        h.engine.startWorkout()
        h.advanceMs(1_000L)
        assertEquals(EngineSession.WARMUP, h.engine.currentState().session)
        assertTrue(h.engine.currentState().awaitingStart)

        // Non-STOP physical key (e.g. code 0x0004) must NOT cancel start countdown
        h.board.pressKeyObjectCode(0x0004, holdDurationMs = 180)
        h.stepTicks(1)
        assertTrue("Non-STOP key must not abort start countdown", h.engine.currentState().awaitingStart)

        // User presses physical STOP on the console: board stays in IDLE (1), pulses KeyObject [0..1]=0x0001, [12..13]=0x00F0
        h.board.pressPhysicalStop()
        assertEquals(FitPro.Mode.IDLE, h.board.workoutMode)

        h.stepTicks(1)
        val after = h.engine.currentState()
        assertEquals("Start countdown must abort back to WELCOME", EngineSession.WELCOME, after.session)
        assertFalse(after.awaitingStart)
        assertEquals(0.0, h.board.actualKph, 1e-6)

        // Verify FlightRecorder captured the exact real-hardware KeyObject diff `[0]:04->01` or `[0]:00->01`
        val probeEvents = h.recorder.snapshot().filter { it.kind == FlightRecorder.Kind.PROBE }
        assertTrue("FlightRecorder must log KeyObject STOP payload", probeEvents.any { it.summary.contains("01 00 FF FF") })
    }

    @Test
    fun bug2_observeOnlyKeyObjectMode_recordsRawDiffWithoutBreakingTelemetry() {
        val h = Harness(keyDetector = KeyObjectStopDetector.ObserveOnly)
        h.boot()
        h.board.pressPhysicalStop() // KeyObject changes from 00 00... to 01 00... F0 00 while idle
        h.advanceMs(600L)
        assertTrue(h.engine.currentState().boardOk)
        val probeEvents = h.recorder.snapshot().filter { it.kind == FlightRecorder.Kind.PROBE }
        assertTrue(probeEvents.any { it.summary.contains("[0]:00->01,[12]:00->F0") })
    }

    // =========================================================================
    // Bug #3: Screen STOP at high speed (10 mph / 16.09 km/h) must send
    // WORKOUT_MODE = PAUSE immediately (0 ms / 1st frame), NOT after 1.03s wind-down!
    // =========================================================================
    @Test
    fun bug3_screenStopAt10Mph_sendsPauseImmediatelyOnFirstFrame() {
        val h = Harness(warmupMs = 0L)
        h.boot()

        h.engine.startWorkout()
        h.advanceMs(4_000L)
        val tenMphKph = 10.0 * TreadmillLogic.KM_PER_MI // 16.0934 km/h
        h.engine.setSpeed(tenMphKph)
        h.advanceMs(2_000L)
        assertEquals(FitPro.Mode.RUNNING, h.board.workoutMode)
        assertEquals(tenMphKph, h.board.targetKph, 0.05)

        val historyBeforeStop = h.board.history.size
        val stopPressedAtMs = h.clock.elapsedMs()

        // User presses STOP on screen at 10 mph!
        h.engine.pause()
        h.serviceImmediateWake()

        val stopLatencyMs = h.clock.elapsedMs() - stopPressedAtMs
        assertTrue("PAUSE must transmit within < 10 ms on wakeup, took ${stopLatencyMs}ms", stopLatencyMs <= 10L)
        assertEquals("Board must be in PAUSE after a single frame", FitPro.Mode.PAUSE, h.board.workoutMode)

        // Inspect the exact wire frame sent upon pause(): must write ONLY WORKOUT_MODE=PAUSE (no KPH=0!)
        val sentFrames = h.board.history.subList(historyBeforeStop, h.board.history.size)
        assertEquals(1, sentFrames.size)
        val decoded = FitPro.decodeReadWriteRequest(sentFrames.single().tx)
        assertNotNull(decoded)
        assertEquals(mapOf(FitPro.Field.WORKOUT_MODE to FitPro.Mode.PAUSE.toDouble()), decoded!!.writes)
    }

    @Test
    fun automaticCooldownEnd_stillPerformsGentleSoftwareWindDownPerSafetyMd() {
        val h = Harness(warmupMs = 0L, warmupKph = 4.83) // 3.0 mph cooldown speed
        h.boot()
        h.engine.startWorkout()
        h.advanceMs(8_000L)

        // Start a 5-second cooldown
        h.engine.endWorkout(cooldownMs = 5_000L)
        h.advanceMs(4_800L)
        assertEquals(EngineSession.COOLDOWN, h.engine.currentState().session)

        // Cross the 5s cooldown boundary -> transitions to SUMMARY with gentle 2 km/h/s decel before PAUSE
        h.advanceMs(400L)
        assertEquals(EngineSession.SUMMARY, h.engine.currentState().session)
        // Within ~2s of gentle decel, board transitions cleanly to PAUSE
        h.advanceMs(2_400L)
        assertEquals(FitPro.Mode.PAUSE, h.board.workoutMode)
    }

    // =========================================================================
    // Bug #4: Physical LOWER speed button pressed during resume ramp must NEVER
    // be clobbered by FitPro's Write-before-Read ordering!
    // =========================================================================
    @Test
    fun bug4_physicalLowerSpeedButtonDuringResumeRamp_winsImmediatelyWithoutBeingClobbered() {
        val h = Harness(warmupMs = 0L)
        h.boot()

        h.engine.startWorkout()
        h.advanceMs(4_000L)
        val eightMphKph = 8.0 * TreadmillLogic.KM_PER_MI // 12.87 km/h
        h.engine.setSpeed(eightMphKph)
        h.advanceMs(1_000L)

        // Pause & Resume toward 8.0 mph
        h.engine.pause()
        h.serviceImmediateWake()
        h.engine.resume()
        h.advanceMs(3_400L) // countdown ends + RESUME sent
        h.advanceMs(4_400L) // ramp climbs up to ~5.8 km/h
        assertEquals("resuming", h.engine.currentState().ramping)
        assertTrue(h.engine.currentState().targetSpeedKph > 5.0)

        // Between two 200 ms polls, user presses physical `2 mph` (3.22 km/h — LOWER than 5.8 km/h!)
        val twoMphKph = 2.0 * TreadmillLogic.KM_PER_MI
        h.board.pressPhysicalSpeedMph(2.0)

        // Next single poll tick: Read-Then-Write must see 3.22 km/h BEFORE writing the next ramp step!
        h.stepTicks(1)

        val st = h.engine.currentState()
        assertEquals("Ramp must be cancelled immediately", "", st.ramping)
        assertEquals("Engine must adopt physical 2.0 mph", twoMphKph, st.targetSpeedKph, 0.05)
        assertEquals("Board KPH must NOT have been overwritten", 3.22, h.board.targetKph, 0.02)

        // Verify ramp stays cancelled on subsequent ticks
        h.advanceMs(2_000L)
        assertEquals(twoMphKph, h.engine.currentState().targetSpeedKph, 0.05)
    }

    @Test
    fun bug4_physicalMinusTenthMphButtonDuringRamp_alsoCancelsRampCleanly() {
        val h = Harness(warmupMs = 0L)
        h.boot()

        h.engine.startWorkout()
        h.advanceMs(4_000L)
        h.engine.setSpeed(7.0 * TreadmillLogic.KM_PER_MI)
        h.advanceMs(600L)
        h.engine.pause()
        h.serviceImmediateWake()
        h.engine.resume()
        h.advanceMs(6_000L) // mid-ramp
        assertEquals("resuming", h.engine.currentState().ramping)

        val beforePress = h.board.targetKph
        // Physical `-` button steps down by -0.1 mph (-0.16 km/h)
        h.board.pressPhysicalSpeedStepMph(-0.1)
        val expectedKph = h.board.targetKph
        assertTrue(expectedKph < beforePress - 0.10)

        h.stepTicks(1)
        assertEquals("", h.engine.currentState().ramping)
        assertEquals(expectedKph, h.engine.currentState().targetSpeedKph, 0.04)
    }

    // =========================================================================
    // Bug #5: Fast PAUSE -> RESULTS recovery (2 tries + immediate pure-read resync
    // + RESULTS -> IDLE -> WARM_UP -> RUNNING while preserving odometer!)
    // =========================================================================
    @Test
    fun bug5_resumeFromResults_recoversViaIdleWarmUpRunningUnder1SecondAndPreservesOdometer() {
        val h = Harness(warmupMs = 0L)
        h.boot()

        h.engine.startWorkout()
        h.advanceMs(4_000L)
        val fiveMphKph = 5.0 * TreadmillLogic.KM_PER_MI
        h.engine.setSpeed(fiveMphKph)
        h.advanceMs(20_000L) // accumulate ~40+ metres of distance
        val distBeforePause = h.engine.currentState().distanceM
        assertTrue("Must have accumulated distance > 30 m", distBeforePause > 30.0)

        // 1st physical STOP -> PAUSE; user taps RESUME, then cancels countdown with 2nd physical STOP -> RESULTS
        h.board.pressPhysicalStop()
        h.stepTicks(1)
        assertEquals(EngineSession.PAUSED, h.engine.currentState().session)
        h.engine.resume()
        h.stepTicks(1)
        h.board.pressPhysicalStop()
        h.stepTicks(1)
        assertEquals(FitPro.Mode.RESULTS, h.board.workoutMode)
        assertEquals(EngineSession.PAUSED, h.engine.currentState().session)

        // User taps RESUME from RESULTS
        h.engine.resume()
        h.advanceMs(3_000L) // finish 3s resume countdown

        val tStartRecovery = h.clock.elapsedMs()
        // Within <= 4 ticks (800 ms, vs 3,000 ms before!), board steps RESULTS -> IDLE (odometer resets to 0!) -> WARM_UP -> RUNNING
        h.stepTicks(4)
        val recoveryMs = h.clock.elapsedMs() - tStartRecovery
        assertTrue("Recovery must take <= 800 ms, took ${recoveryMs}ms", recoveryMs <= 800L)
        assertEquals(FitPro.Mode.RUNNING, h.board.workoutMode)

        // Raw board distance was wiped to ~0 on RESULTS -> IDLE, but session distance MUST be preserved!
        assertTrue("Raw board odometer reset to near 0", h.board.distanceMetres < 5.0)
        assertTrue(
            "Session distance must be preserved across odometer reset (was $distBeforePause, now ${h.engine.currentState().distanceM})",
            h.engine.currentState().distanceM >= distBeforePause - 0.1,
        )

        // And ramp continues smoothly up to 5.0 mph!
        h.advanceMs(8_000L)
        assertEquals(fiveMphKph, h.engine.currentState().targetSpeedKph, 0.05)
    }

    @Test
    fun bug1_resumeAfterPause_withProFormMinKph080AndDelayedZeroThen160Reply_rampsWithoutDipOrAbort() {
        val h = Harness(warmupMs = 0L)
        h.board.minKph = 0.80 // Confirmed ProForm MP10-ARGON MIN_KPH = 0.5 mph
        h.board.delayedResumeStartCentiKph = 160 // Replies KPH=0.0 on RESUME, then 1.60 on next poll
        h.boot()

        h.engine.startWorkout()
        h.advanceMs(4_000L)
        val fiveMphKph = 5.0 * TreadmillLogic.KM_PER_MI // 8.05 km/h
        h.engine.setSpeed(fiveMphKph)
        h.advanceMs(2_000L)

        h.engine.pause()
        h.serviceImmediateWake()
        assertEquals(FitPro.Mode.PAUSE, h.board.workoutMode)

        h.engine.resume()
        h.advanceMs(3_200L) // complete 3s countdown -> sends RESUME (board replies KPH=0.0)
        assertEquals(FitPro.Mode.RUNNING, h.board.workoutMode)
        assertEquals("resuming", h.engine.currentState().ramping)

        // Next tick reads KPH=1.60: must NOT falsely abort ramp as a physical button press,
        // and must NOT dip down to minKph (0.80)!
        h.stepTicks(1)
        assertEquals("resuming", h.engine.currentState().ramping)
        assertTrue("First ramp step must climb above 1.60, got ${h.board.targetKph}", h.board.targetKph >= 1.75)

        h.advanceMs(8_000L)
        val finalState = h.engine.currentState()
        assertEquals("", finalState.ramping)
        assertEquals(fiveMphKph, finalState.targetSpeedKph, 0.05)
        assertEquals(fiveMphKph, h.board.targetKph, 0.05)
    }

    @Test
    fun bug5_secondPhysicalStopInPause_transitionsImmediatelyToSummaryAndAllowsCleanNewWorkout() {
        val h = Harness(warmupMs = 0L)
        h.boot()

        h.engine.startWorkout()
        h.advanceMs(4_000L)
        h.engine.setSpeed(3.22)
        h.advanceMs(2_000L)

        // 1st physical STOP -> PAUSE, then let belt coast to a full stop (like S5/settle)
        h.board.pressPhysicalStop()
        h.stepTicks(1)
        assertEquals(EngineSession.PAUSED, h.engine.currentState().session)
        assertEquals(FitPro.Mode.PAUSE, h.board.workoutMode)
        h.advanceMs(2_000L)

        // 2nd physical STOP while paused -> board enters RESULTS, engine must enter SUMMARY immediately
        h.board.pressPhysicalStop()
        h.stepTicks(1)
        assertEquals(FitPro.Mode.RESULTS, h.board.workoutMode)
        assertEquals(EngineSession.SUMMARY, h.engine.currentState().session)

        // Engine automatically transitions board RESULTS -> IDLE
        h.stepTicks(2)
        assertEquals(FitPro.Mode.IDLE, h.board.workoutMode)

        // User taps DONE (home) then starts a brand new workout cleanly
        h.engine.home()
        h.stepTicks(1)
        assertEquals(EngineSession.WELCOME, h.engine.currentState().session)

        h.engine.startWorkout()
        h.advanceMs(4_000L)
        assertEquals(EngineSession.ACTIVE, h.engine.currentState().session)
        assertEquals(FitPro.Mode.RUNNING, h.board.workoutMode)
        assertTrue(
            "No rejected-frame incidents expected, got: ${h.incidents}",
            h.incidents.none { it.contains("frame rejected") },
        )
    }

    @Test
    fun stepSpeedDownAtMinKph_clampsToMinKphInsteadOfSendingRejectedZeroKph() {
        val h = Harness(warmupMs = 0L)
        h.board.minKph = 0.80
        h.boot()

        h.engine.startWorkout()
        h.advanceMs(4_000L)
        h.engine.setSpeed(1.61)
        h.stepTicks(1)
        assertEquals(1.61, h.board.targetKph, 0.02)

        // Step down once -> 0.80 km/h (0.5 mph = minKph)
        h.engine.stepSpeed(-0.5)
        h.stepTicks(1)
        assertEquals(0.80, h.engine.currentState().targetSpeedKph, 0.02)
        assertEquals(0.80, h.board.targetKph, 0.02)

        // Step down again at minKph -> must stay at 0.80 and NEVER write KPH=0.0!
        h.engine.stepSpeed(-0.5)
        h.stepTicks(2)
        assertEquals(0.80, h.engine.currentState().targetSpeedKph, 0.02)
        assertEquals(0.80, h.board.targetKph, 0.02)
        assertTrue("Must trigger zero frame-rejected incidents, got: ${h.incidents}", h.incidents.isEmpty())
    }

    @Test
    fun bug5_whenBoardRefusesResumeInPause_fallsBackWithin2TriesViaResultsIdleWarmUpRunning() {
        val h = Harness(warmupMs = 0L)
        h.board.rejectResumeFromPause = true // Simulate firmware rejecting RESUME (13) in PAUSE (3)!
        h.boot()

        h.engine.startWorkout()
        h.advanceMs(4_000L)
        val fourMphKph = 4.0 * TreadmillLogic.KM_PER_MI
        h.engine.setSpeed(fourMphKph)
        h.advanceMs(6_000L)

        h.engine.pause()
        h.serviceImmediateWake()
        assertEquals(FitPro.Mode.PAUSE, h.board.workoutMode)

        h.engine.resume()
        h.advanceMs(3_000L) // finish countdown

        // 2 rejected RESUME tries (400 ms) + RESULTS -> IDLE -> WARM_UP -> RUNNING (800 ms) = ~1.2 s total (never 3s + abort!)
        h.advanceMs(1_400L)
        assertEquals(FitPro.Mode.RUNNING, h.board.workoutMode)
        assertEquals(EngineSession.ACTIVE, h.engine.currentState().session)

        h.advanceMs(6_000L)
        assertEquals(fourMphKph, h.engine.currentState().targetSpeedKph, 0.05)
    }

    // =========================================================================
    // Edge Cases: DMK Burst, SecurityBlock Mid-Run, USB Drop, Sleep, Runaway, NaN
    // =========================================================================
    @Test
    fun edgeCase_dmkBurstLatchesAndForcesSafeWarmupSpeedAfterAck() {
        val h = Harness(warmupMs = 0L, warmupKph = 3.22)
        h.boot()

        h.engine.startWorkout()
        h.advanceMs(4_000L)
        h.engine.setSpeed(9.0 * TreadmillLogic.KM_PER_MI) // 14.48 km/h
        h.advanceMs(2_000L)

        // Safety key pulled! Board emits Mode.DMK for ONLY 2 frames, then drops to Mode.PAUSE
        h.board.pullSafetyKey(burstFrames = 2)
        h.stepTicks(3)

        assertEquals(FitPro.Mode.PAUSE, h.board.workoutMode)
        assertTrue("DMK must stay latched even after burst ends", h.engine.currentState().dmk)
        assertEquals(EngineSession.PAUSED, h.engine.currentState().session)

        // Attempting to resume or set speed before ackSafetyKey() MUST be refused
        h.engine.resume()
        h.engine.setSpeed(10.0)
        h.stepTicks(3)
        assertEquals(EngineSession.PAUSED, h.engine.currentState().session)
        assertEquals(0.0, h.board.targetKph, 1e-6)

        // Re-insert key & ack on UI -> resume must ramp only to safe warmupKph (2.0 mph), NEVER 9.0 mph!
        h.board.insertSafetyKey()
        h.engine.ackSafetyKey()
        assertFalse(h.engine.currentState().dmk)

        h.engine.resume()
        h.advanceMs(8_000L)
        assertEquals(2.0 * TreadmillLogic.KM_PER_MI, h.engine.currentState().targetSpeedKph, 0.05)
    }

    @Test
    fun edgeCase_spontaneousSecurityBlockMidWorkout_reUnlocksWithoutDroppingSession() {
        val h = Harness(warmupMs = 0L)
        h.boot()

        h.engine.startWorkout()
        h.advanceMs(4_000L)
        val fiveMph = 5.0 * TreadmillLogic.KM_PER_MI
        h.engine.setSpeed(fiveMph)
        h.advanceMs(2_000L)

        // Board spontaneously re-locks mid-run!
        h.board.relockSecurity()
        assertTrue(h.board.locked)

        h.stepTicks(2)
        assertFalse("Engine must automatically re-authenticate via VerifySecurity", h.board.locked)
        assertEquals(EngineSession.ACTIVE, h.engine.currentState().session)
        assertFalse(h.engine.currentState().boardLocked)
        assertEquals(fiveMph, h.engine.currentState().targetSpeedKph, 0.05)
    }

    @Test
    fun edgeCase_usbDropBeyondSilenceThreshold_triggersReacquireAndRecovers() {
        val h = Harness()
        h.boot()
        assertEquals(0, h.board.reacquireCount)

        h.board.disconnectUsbBus()
        h.advanceMs(5_600L) // > SILENCE_MS (5,000 ms)

        assertEquals("Engine must call transport.reacquire()", 1, h.board.reacquireCount)
        h.stepTicks(1)
        assertTrue("boardOk must recover after reacquire", h.engine.currentState().boardOk)
    }

    @Test
    fun edgeCase_sleepAndWakeBoard_transitionsCleanly() {
        val h = Harness()
        h.boot()
        assertEquals("awake", h.engine.wakeState())

        h.board.enterSleep()
        h.stepTicks(1)
        assertEquals("asleep", h.engine.wakeState())

        h.engine.wakeBoard()
        assertEquals("waking", h.engine.wakeState())
        h.serviceImmediateWake()
        h.stepTicks(1)
        assertEquals(FitPro.Mode.IDLE, h.board.workoutMode)
        assertEquals("awake", h.engine.wakeState())
    }

    @Test
    fun edgeCase_unattendedBeltMovementInWelcome_commandsImmediateStopAndDumpsFlightBox() {
        val h = Harness()
        h.boot()
        assertEquals(EngineSession.WELCOME, h.engine.currentState().session)

        // Rogue hardware motion outside any workout!
        h.board.workoutMode = FitPro.Mode.RUNNING
        h.board.kphCenti = 500
        h.board.actualKph = 5.0

        h.stepTicks(2)
        assertEquals("Safety enforcer must force board into PAUSE", FitPro.Mode.PAUSE, h.board.workoutMode)
        assertTrue("Incident must be logged", h.incidents.any { it.contains("BELT RUNNING UNATTENDED") })
        assertTrue("FlightRecorder must auto-dump JSONL on incident", h.dumpedFiles.any { it.first == "incident" })
    }

    @Test
    fun edgeCase_nanAndInfinityFromUiBridge_neverCorruptEngineOrDelayStop() {
        val h = Harness(warmupMs = 0L, warmupKph = Double.NaN) // even corrupted prefs!
        h.boot()

        h.engine.startWorkout()
        h.advanceMs(5_000L)
        h.engine.setSpeed(8.0)
        h.advanceMs(400L)

        // Adversarial / buggy JS UI calls via Bridge
        h.engine.setSpeed(Double.NaN)
        h.engine.setSpeed(Double.POSITIVE_INFINITY)
        h.engine.setSpeed(-50.0)
        h.engine.stepSpeed(Double.NaN)
        h.engine.stepSpeed(Double.NEGATIVE_INFINITY)
        h.engine.stepIncline(Double.NaN)
        h.engine.setResumeSpeed(Double.NaN)
        h.stepTicks(2)

        val st = h.engine.currentState()
        assertTrue(st.targetSpeedKph.isFinite())
        assertTrue(st.targetInclinePct.isFinite())
        assertEquals(8.0, st.targetSpeedKph, 0.05)

        val json = st.toJson("Paulo", "kph")
        assertFalse(json.contains("NaN"))
        assertFalse(json.contains("Infinity"))

        // And screen STOP still stops immediately on 1st tick!
        h.engine.pause()
        h.serviceImmediateWake()
        assertEquals(FitPro.Mode.PAUSE, h.board.workoutMode)
    }

    @Test
    fun warmupAndPostDmkSpeed_cappedAt6KphEvenIfProviderReturnsHigher() {
        val h = Harness(warmupMs = 120_000L, warmupKph = 15.0) // malicious / buggy UI config > 6.0 km/h
        h.boot()

        h.engine.startWorkout()
        assertTrue(
            "Warmup selectedSpeedKph must be capped <= 6.0 km/h (was ${h.engine.currentState().selectedSpeedKph})",
            h.engine.currentState().selectedSpeedKph <= TreadmillEngine.MAX_WARMUP_KPH + 0.05,
        )
        h.advanceMs(12_000L)
        assertTrue(
            "Warmup targetSpeedKph must never exceed 6.0 km/h (was ${h.engine.currentState().targetSpeedKph})",
            h.engine.currentState().targetSpeedKph <= TreadmillEngine.MAX_WARMUP_KPH + 0.05,
        )

        // Post-DMK recovery must also stay capped <= 6.0 km/h
        h.engine.setSpeed(12.0)
        h.advanceMs(1_000L)
        h.board.pullSafetyKey(burstFrames = 2)
        h.stepTicks(3)
        h.board.insertSafetyKey()
        h.engine.ackSafetyKey()
        assertTrue(
            "Post-DMK resumeKph must stay <= 6.0 km/h (was ${h.engine.currentState().resumeKph})",
            h.engine.currentState().resumeKph <= TreadmillEngine.MAX_WARMUP_KPH + 0.05,
        )
    }

    @Test
    fun bug2_physicalStopHeldMaskFfEd_andBoundaryTickBeforeWarmUp_cancelStartWithoutMovingBelt() {
        // 1. Held-down STOP signature `00 00 FF ED` during countdown aborts immediately
        val h1 = Harness()
        h1.boot()
        h1.engine.startWorkout()
        h1.advanceMs(1_000L)
        h1.board.pressKeyObjectStopHeldMask()
        h1.stepTicks(1)
        assertEquals(EngineSession.WELCOME, h1.engine.currentState().session)
        assertEquals(0.0, h1.board.actualKph, 1e-6)

        // 2. Physical STOP arriving at the exact 3,000 ms boundary tick before WarmUp is sent
        val h2 = Harness()
        h2.boot()
        h2.engine.startWorkout()
        h2.advanceMs(2_800L)
        assertTrue(h2.engine.currentState().awaitingStart)
        // STOP pressed right before the final tick crosses 3,000 ms!
        h2.board.pressPhysicalStop()
        h2.stepTicks(1) // crosses 3,000 ms -> boundary KeyObject check must abort BEFORE WarmUp!
        assertEquals(EngineSession.WELCOME, h2.engine.currentState().session)
        assertEquals(FitPro.Mode.IDLE, h2.board.workoutMode)
        assertEquals(0.0, h2.board.targetKph, 1e-6)
    }

    @Test
    fun edgeCase_wakeBoard_retriesThroughTransientSleepRejections() {
        val h = Harness()
        h.boot()
        h.board.enterSleep()
        h.stepTicks(1)
        assertEquals("asleep", h.engine.wakeState())

        h.board.sleepWakeRejectionsRemaining = 3
        h.engine.wakeBoard()
        h.stepTicks(10)

        assertEquals(FitPro.Mode.IDLE, h.board.workoutMode)
        assertEquals("awake", h.engine.wakeState())
    }

    @Test
    fun edgeCase_startWorkoutWhileBoardInSleep_wakesBoardAndRuns() {
        val h = Harness()
        h.boot()
        h.board.enterSleep()
        h.stepTicks(1)
        assertEquals("asleep", h.engine.wakeState())

        h.engine.startWorkout()
        h.advanceMs(5_000L) // 3 s start countdown + SLEEP -> IDLE -> WARM_UP -> RUNNING

        assertEquals(FitPro.Mode.RUNNING, h.board.workoutMode)
        assertTrue(EngineSession.isMoving(h.engine.currentState().session))
    }

    @Test
    fun edgeCase_startWorkoutWhileBoardStuckInSleep_abortsCleanlyAfterWakeTimeout() {
        val h = Harness()
        h.boot()
        h.board.enterSleep()
        h.stepTicks(1)
        h.board.sleepWakeRejectionsRemaining = 100

        h.engine.startWorkout()
        h.advanceMs(TreadmillEngine.START_COUNTDOWN_MS + TreadmillEngine.WAKE_WAIT_MS + 600L)

        assertEquals(EngineSession.WELCOME, h.engine.currentState().session)
        assertEquals(FitPro.Mode.SLEEP, h.board.workoutMode)
    }

    @Test
    fun edgeCase_resumeFromPauseWhileBoardStuckInSleep_preservesWorkoutAndReturnsToPaused() {
        val h = Harness(warmupMs = 0L, warmupKph = 5.0)
        h.boot()
        h.engine.startWorkout()
        h.advanceMs(TreadmillEngine.START_COUNTDOWN_MS + 10_000L)
        h.engine.setSpeed(6.0)
        h.advanceMs(10_000L)

        // Pause after accumulating real workout time & distance
        h.engine.pause()
        h.stepTicks(2)
        val pausedBefore = h.engine.currentState()
        assertEquals(EngineSession.PAUSED, pausedBefore.session)
        assertTrue("expected accumulated elapsedSec > 10", pausedBefore.elapsedSec > 10.0)
        assertTrue("expected accumulated distanceM > 0", pausedBefore.distanceM > 0.0)

        // Board enters SLEEP during long pause and refuses to wake
        h.board.enterSleep()
        h.stepTicks(2)
        h.board.sleepWakeRejectionsRemaining = 100

        // Resume times out on SLEEP -> must return to PAUSED with stats intact (not WELCOME / wiped)
        h.engine.resume()
        h.advanceMs(TreadmillEngine.START_COUNTDOWN_MS + TreadmillEngine.WAKE_WAIT_MS + 600L)

        val after = h.engine.currentState()
        assertEquals(EngineSession.PAUSED, after.session)
        assertEquals(pausedBefore.elapsedSec, after.elapsedSec, 0.5)
        assertEquals(pausedBefore.distanceM, after.distanceM, 1.0)
        assertEquals(pausedBefore.resumeKph, after.resumeKph, 0.05)
    }

    @Test
    fun edgeCase_startWorkoutDelayedInSleep_doesNotJumpElapsedAndHonorsPhysicalStop() {
        // 1. Delayed SLEEP -> IDLE wake must not inflate elapsedSec by stationary wake time
        val h1 = Harness(warmupMs = 60_000L, warmupKph = 3.0)
        h1.boot()
        h1.board.enterSleep()
        h1.stepTicks(1)
        h1.board.sleepWakeRejectionsRemaining = 6

        h1.engine.startWorkout()
        h1.advanceMs(TreadmillEngine.START_COUNTDOWN_MS + 3_000L)
        val st1 = h1.engine.currentState()
        assertEquals(EngineSession.WARMUP, st1.session)
        assertTrue("elapsedSec should not jump by full wake wait (got ${st1.elapsedSec})", st1.elapsedSec < 2.0)

        // 2. Physical STOP pressed while still waiting in SLEEP after countdown aborts cleanly
        val h2 = Harness(warmupMs = 60_000L, warmupKph = 3.0)
        h2.boot()
        h2.board.enterSleep()
        h2.stepTicks(1)
        h2.board.sleepWakeRejectionsRemaining = 50

        h2.engine.startWorkout()
        h2.advanceMs(TreadmillEngine.START_COUNTDOWN_MS + 600L)
        assertEquals(FitPro.Mode.SLEEP, h2.board.workoutMode)
        h2.board.pressPhysicalStop()
        h2.stepTicks(1)

        assertEquals(EngineSession.WELCOME, h2.engine.currentState().session)
        assertEquals(0.0, h2.board.targetKph, 1e-6)
    }

    @Test
    fun fanlessBoard_endWorkoutEmitsZeroRejectedFanWrites() {
        val board = FakeFitProBoard()
        board.fanSupported = false
        var fanWritesAfterEnd = 0
        var countFanWrites = false
        val clock = VirtualClock()
        val transport = object : FitProTransport {
            override val isOpen: Boolean get() = board.isOpen
            override fun exchange(frame: ByteArray): ByteArray? {
                val parsed = FitPro.decodeReadWriteRequest(frame)
                if (countFanWrites && parsed != null && parsed.writes.containsKey(FitPro.Field.FAN_STATE)) {
                    fanWritesAfterEnd++
                }
                return board.exchange(frame)
            }
            override fun reacquire(): Boolean = board.reacquire()
            override fun close() = board.close()
        }
        val engine = TreadmillEngine(rawTransport = transport, clock = clock, warmupMsProvider = { 0L })
        assertTrue(engine.initBoardSession())
        // Advance past FAN_EVERY_MS so readFan() discovers fanReadable = false
        repeat(30) { clock.advanceBy(TreadmillEngine.POLL_MS); board.advancePhysics(TreadmillEngine.POLL_MS); engine.tickOnce() }

        engine.startWorkout()
        repeat(17) { clock.advanceBy(TreadmillEngine.POLL_MS); board.advancePhysics(TreadmillEngine.POLL_MS); engine.tickOnce() }
        engine.setSpeed(6.0)
        repeat(5) { clock.advanceBy(TreadmillEngine.POLL_MS); board.advancePhysics(TreadmillEngine.POLL_MS); engine.tickOnce() }
        engine.pause()
        repeat(3) { clock.advanceBy(TreadmillEngine.POLL_MS); board.advancePhysics(TreadmillEngine.POLL_MS); engine.tickOnce() }
        countFanWrites = true
        engine.endWorkout(0L)
        repeat(30) { clock.advanceBy(TreadmillEngine.POLL_MS); board.advancePhysics(TreadmillEngine.POLL_MS); engine.tickOnce() }
        assertEquals("Fanless board must not send rejected FAN_STATE=0 writes on endWorkout", 0, fanWritesAfterEnd)
    }

    @Test
    fun truncatedIdleLockoutClearReply_doesNotThrowDuringInit() {
        val board = FakeFitProBoard()
        board.idleModeLockout = 1
        val transport = object : FitProTransport {
            override val isOpen: Boolean get() = board.isOpen
            override fun exchange(frame: ByteArray): ByteArray? {
                val parsed = FitPro.decodeReadWriteRequest(frame)
                if (parsed != null && parsed.writes.containsKey(FitPro.Field.IDLE_MODE_LOCKOUT)) {
                    return byteArrayOf(0x04, 0x03, 0x01) // truncated 3-byte packet
                }
                return board.exchange(frame)
            }
            override fun reacquire(): Boolean = board.reacquire()
            override fun close() = board.close()
        }
        val engine = TreadmillEngine(rawTransport = transport, clock = VirtualClock())
        assertTrue("initBoardSession should survive truncated IDLE_MODE_LOCKOUT clear reply", engine.initBoardSession())
    }
}
