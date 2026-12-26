package dev.stride.next.engine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Random

/**
 * Property-based Safety Invariant Fuzzer (10,000 randomized steps).
 *
 * Bombard [TreadmillController] with valid, out-of-range, `NaN`, `±Infinity`, and rapid-fire
 * UI commands interleaved with random [FakeFitProBoard] physical console presses, `DMK`
 * safety-key pulls, `SecurityBlock` re-locks, USB drops, and `PAUSE -> RESULTS` transitions.
 *
 * With `strictFirewall = true`, ANY illegal wire frame throws [SafetyViolationException]
 * and fails the build immediately.
 */
class SafetyInvariantFuzzerTest {

    @Test
    fun fuzz10000Steps_allHardwareAndJsonSafetyInvariantsHold() {
        val rng = Random(0x5721DE_2026L)
        val board = FakeFitProBoard()
        val clock = VirtualClock()
        val recorder = FlightRecorder(capacity = 512)

        var latestState = EngineState()
        val engine = TreadmillEngine(
            rawTransport = board,
            clock = clock,
            logger = EngineLogger.NoOp,
            flightRecorder = recorder,
            keyObjectStopDetector = KeyObjectStopDetector.KeyCodeU16(),
            strictFirewall = true, // Zero tolerance for any unsafe outbound wire frame!
            warmupMsProvider = { if (rng.nextBoolean()) 60_000L else 0L },
            warmupKphProvider = {
                when (rng.nextInt(5)) {
                    0 -> Double.NaN
                    1 -> -10.0
                    2 -> 99.0
                    else -> 3.2
                }
            },
            pulseProvider = { 60 + rng.nextInt(120) },
            onState = { latestState = it },
        )

        assertTrue(engine.initBoardSession())

        val weirdDoubles = doubleArrayOf(
            Double.NaN,
            Double.POSITIVE_INFINITY,
            Double.NEGATIVE_INFINITY,
            -100.0,
            -0.5,
            0.0,
            0.5,
            1.6,
            3.22,
            8.05,
            16.09,
            19.0,
            45.0,
        )

        for (step in 1..10_000) {
            // 1. Random UI / Bridge action (or burst of 2 actions)
            val burst = if (rng.nextInt(5) == 0) 2 else 1
            repeat(burst) {
                when (rng.nextInt(16)) {
                    0 -> engine.startWorkout()
                    1 -> engine.pause()
                    2 -> engine.resume()
                    3 -> engine.skipWarmup()
                    4 -> engine.skipCooldown()
                    5 -> engine.endWorkout(if (rng.nextBoolean()) 0L else 15_000L)
                    6 -> engine.home()
                    7 -> engine.stepSpeed(weirdDoubles[rng.nextInt(weirdDoubles.size)])
                    8 -> engine.setSpeed(weirdDoubles[rng.nextInt(weirdDoubles.size)])
                    9 -> engine.setResumeSpeed(weirdDoubles[rng.nextInt(weirdDoubles.size)])
                    10 -> engine.stepIncline(weirdDoubles[rng.nextInt(weirdDoubles.size)])
                    11 -> engine.cycleFan()
                    12 -> engine.setFan(rng.nextInt(10) - 2)
                    13 -> {
                        board.insertSafetyKey()
                        engine.ackSafetyKey()
                    }
                    14 -> engine.wakeBoard()
                    15 -> { /* no UI command this tick */ }
                }
            }

            // 2. Random physical hardware event (~15% chance per tick)
            when (rng.nextInt(70)) {
                0 -> board.pressPhysicalStop()
                1 -> board.pressPhysicalStart()
                2 -> board.pressPhysicalSpeedMph(1.0 + rng.nextInt(11))
                3 -> board.pressPhysicalSpeedStepMph(if (rng.nextBoolean()) 0.1 else -0.1)
                4 -> board.pullSafetyKey(burstFrames = 1 + rng.nextInt(3))
                5 -> board.insertSafetyKey()
                6 -> board.relockSecurity()
                7 -> board.dropUsbForMs(400L)
                8 -> board.enterSleep()
                9 -> board.kphEchoBiasCenti = if (rng.nextBoolean()) -1 else 0
            }

            // 3. Advance clock & physics by 1 poll cycle and run engine tick
            clock.advanceBy(TreadmillEngine.POLL_MS)
            board.advancePhysics(TreadmillEngine.POLL_MS)
            engine.tickOnce()

            // 4. Verify Sacred Safety Invariants after EVERY tick!
            val s = engine.currentState()
            assertInvariants(step, s, latestState, board)

            // Every 500 steps, explicitly verify emergency STOP latency invariant!
            if (step % 500 == 0 && EngineSession.isMoving(s.session) && !s.dmk && !board.locked) {
                board.reacquire() // ensure USB connected for latency check
                engine.pause()
                clock.advanceBy(2L)
                board.advancePhysics(2L)
                engine.tickOnce()
                val afterPause = engine.currentState()
                assertTrue(
                    "Step $step: pause() must immediately leave moving session (got ${afterPause.mode})",
                    afterPause.session == EngineSession.PAUSED || afterPause.session == EngineSession.WELCOME,
                )
                assertTrue(
                    "Step $step: board must be stopped within 1 tick of pause() (got mode=${board.workoutMode})",
                    TreadmillLogic.isBoardStopped(board.workoutMode),
                )
            }
        }
    }

    private fun assertInvariants(
        step: Int,
        s: EngineState,
        emitted: EngineState,
        board: FakeFitProBoard,
    ) {
        // I1: All floating-point fields are finite and within hardware bounds
        assertTrue("Step $step: speedKph not finite", s.speedKph.isFinite())
        assertTrue("Step $step: targetSpeedKph not finite", s.targetSpeedKph.isFinite())
        assertTrue("Step $step: selectedSpeedKph not finite", s.selectedSpeedKph.isFinite())
        assertTrue("Step $step: targetInclinePct not finite", s.targetInclinePct.isFinite())
        assertTrue("Step $step: resumeKph not finite", s.resumeKph.isFinite())

        assertTrue("Step $step: targetSpeedKph out of [0, maxKph]: ${s.targetSpeedKph}", s.targetSpeedKph in 0.0..(s.maxKph + 1e-6))
        assertTrue("Step $step: targetInclinePct out of bounds: ${s.targetInclinePct}", s.targetInclinePct in (s.minGrade - 1e-6)..(s.maxGrade + 1e-6))
        assertTrue("Step $step: fanLevel out of 0..4: ${s.fanLevel}", s.fanLevel in 0..4)

        // I2: Under DMK latch, session cannot be moving with positive speed
        if (s.dmk) {
            assertEquals("Step $step: speedKph must be 0 when DMK latched", 0.0, s.speedKph, 1e-6)
        }

        // I3: Non-moving sessions never report positive commanded belt speed
        if (!EngineSession.isMoving(s.session)) {
            assertEquals("Step $step: non-moving session reported speedKph=${s.speedKph}", 0.0, s.speedKph, 1e-6)
        }

        // I4: Board register limits never exceeded
        assertTrue("Step $step: board targetKph exceeded maxKph", board.targetKph <= board.maxKph + 0.02)
        assertTrue("Step $step: board targetGrade out of limits", board.targetGrade in (board.minGrade - 0.02)..(board.maxGrade + 0.02))

        // I5: JSON snapshot is strictly valid (no NaN / Infinity)
        val json = emitted.toJson("Tester", "mph")
        assertFalse("Step $step: JSON contained NaN: $json", json.contains("NaN"))
        assertFalse("Step $step: JSON contained Infinity: $json", json.contains("Infinity"))
    }

    @Test
    fun multiThreadedStress_concurrentUiCommandsAndPollWorker_zeroRacesOrViolations() {
        val board = FakeFitProBoard()
        val recorder = FlightRecorder(capacity = 256)
        val fastClock = object : EngineClock {
            private val origin = System.nanoTime()
            override fun elapsedMs(): Long = ((System.nanoTime() - origin) / 100_000L).coerceAtLeast(1L)
            override fun wallMs(): Long = System.currentTimeMillis()
            override fun awaitPoll(timeoutMs: Long) { Thread.sleep(1L) }
            override fun wakePoll() {}
            override fun sleepMs(ms: Long) { Thread.sleep(1L) }
        }
        val failure = java.util.concurrent.atomic.AtomicReference<Throwable?>(null)
        val engine = TreadmillEngine(
            rawTransport = object : FitProTransport {
                private val busLock = Any()
                override val isOpen: Boolean get() = board.isOpen
                override fun exchange(frame: ByteArray): ByteArray? = synchronized(busLock) {
                    board.advancePhysics(50L)
                    board.exchange(frame)
                }
                override fun reacquire(): Boolean = synchronized(busLock) { board.reacquire() }
                override fun close() = synchronized(busLock) { board.close() }
            },
            clock = fastClock,
            flightRecorder = recorder,
            strictFirewall = true,
            onState = { st ->
                val j = st.toJson("Concurrent", "kph")
                if (j.contains("NaN") || j.contains("Infinity")) {
                    failure.compareAndSet(null, AssertionError("Invalid JSON: $j"))
                }
            },
        )

        val prevHandler = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { _, t ->
            failure.compareAndSet(null, t)
        }
        try {
            engine.startPolling()
            val workers = (1..4).map { id ->
                Thread {
                    val r = Random(1000L + id)
                    try {
                        repeat(250) {
                            when (r.nextInt(10)) {
                                0 -> engine.startWorkout()
                                1 -> engine.pause()
                                2 -> engine.resume()
                                3 -> engine.stepSpeed(if (r.nextBoolean()) 0.5 else -0.5)
                                4 -> engine.setSpeed(if (r.nextBoolean()) Double.NaN else 6.4)
                                5 -> engine.stepIncline(if (r.nextBoolean()) 0.5 else -0.5)
                                6 -> engine.cycleFan()
                                7 -> engine.endWorkout(0L)
                                8 -> engine.home()
                                9 -> recorder.toJsonLines(32)
                            }
                        }
                    } catch (t: Throwable) {
                        failure.compareAndSet(null, t)
                    }
                }.apply { start() }
            }
            workers.forEach { it.join(10_000L) }
            workers.forEach { org.junit.Assert.assertFalse("Worker thread hung", it.isAlive) }
            engine.stop()
            failure.get()?.let { throw it }
        } finally {
            Thread.setDefaultUncaughtExceptionHandler(prevHandler)
        }
    }
}
