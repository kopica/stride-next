package dev.stride.next.engine

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Replays raw USB `XCHG` frames from a [FlightRecorder] `.jsonl` black-box dump
 * captured on the physical ProForm MP10-ARGON treadmill.
 */
internal class TraceReplayTransport(
    private val pairs: List<Pair<ByteArray, ByteArray?>>,
) : FitProTransport {

    var cursor: Int = 0
        private set

    override val isOpen: Boolean get() = cursor < pairs.size

    override fun exchange(frame: ByteArray): ByteArray? {
        check(cursor < pairs.size) { "Trace exhausted at index $cursor for TX=${FitPro.hex(frame)}" }
        val (expectedTx, recordedRx) = pairs[cursor++]
        assertArrayEquals(
            "Replay TX mismatch at exchange #${cursor - 1}: expected [${FitPro.hex(expectedTx)}], got [${FitPro.hex(frame)}]",
            expectedTx,
            frame,
        )
        return recordedRx?.copyOf()
    }

    companion object {
        private val KIND_XCHG = Regex("\"kind\"\\s*:\\s*\"XCHG\"")
        private val TX_FIELD = Regex("\"tx\"\\s*:\\s*\"([0-9A-Fa-f ]+)\"")
        private val RX_FIELD = Regex("\"rx\"\\s*:\\s*\"(null|[0-9A-Fa-f ]+)\"")

        fun parseHex(hex: String): ByteArray =
            hex.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
                .map { it.toInt(16).toByte() }.toByteArray()

        fun fromJsonLines(jsonl: String): TraceReplayTransport {
            val list = ArrayList<Pair<ByteArray, ByteArray?>>()
            for (line in jsonl.lineSequence()) {
                if (!KIND_XCHG.containsMatchIn(line)) continue
                val txMatch = TX_FIELD.find(line) ?: continue
                val rxMatch = RX_FIELD.find(line) ?: continue
                val tx = parseHex(txMatch.groupValues[1])
                val rxStr = rxMatch.groupValues[1]
                val rx = if (rxStr == "null") null else parseHex(rxStr)
                list.add(tx to rx)
            }
            return TraceReplayTransport(list)
        }
    }
}

class TraceReplayTest {

    @Test
    fun flightRecorderJsonl_roundTripsIntoDeterministicTraceReplay() {
        // 1. Record a full black-box trace from an active workout + physical KeyObject press + pause
        val board = FakeFitProBoard()
        val recClock = VirtualClock()
        val recorder = FlightRecorder(capacity = 500)
        val recEngine = TreadmillEngine(
            rawTransport = board,
            clock = recClock,
            flightRecorder = recorder,
            strictFirewall = true,
            warmupMsProvider = { 0L },
            warmupKphProvider = { 3.22 },
        )
        assertTrue(recEngine.initBoardSession())
        recEngine.startWorkout()
        repeat(20) {
            recClock.advanceBy(TreadmillEngine.POLL_MS)
            board.advancePhysics(TreadmillEngine.POLL_MS)
            recEngine.tickOnce()
        }
        recEngine.pause()
        recClock.advanceBy(TreadmillEngine.POLL_MS)
        board.advancePhysics(TreadmillEngine.POLL_MS)
        recEngine.tickOnce()
        val recordedFinal = recEngine.currentState()

        val jsonl = recorder.toJsonLines()
        assertTrue(jsonl.isNotBlank())

        // 2. Replay the exact JSONL trace into a fresh TreadmillEngine without FakeFitProBoard!
        val replayTransport = TraceReplayTransport.fromJsonLines(jsonl)
        val replayClock = VirtualClock()
        val replayEngine = TreadmillEngine(
            rawTransport = replayTransport,
            clock = replayClock,
            strictFirewall = true,
            warmupMsProvider = { 0L },
            warmupKphProvider = { 3.22 },
        )
        assertTrue(replayEngine.initBoardSession())
        replayEngine.startWorkout()
        repeat(20) {
            replayClock.advanceBy(TreadmillEngine.POLL_MS)
            replayEngine.tickOnce()
        }
        replayEngine.pause()
        replayClock.advanceBy(TreadmillEngine.POLL_MS)
        replayEngine.tickOnce()

        val replayedFinal = replayEngine.currentState()
        assertEquals(recordedFinal.session, replayedFinal.session)
        assertEquals(recordedFinal.resumeKph, replayedFinal.resumeKph, 1e-6)
        assertEquals(recordedFinal.distanceM, replayedFinal.distanceM, 1e-6)
        assertFalse("All recorded exchanges must be consumed", replayTransport.isOpen)
    }

    private fun assertFalse(msg: String, cond: Boolean) = org.junit.Assert.assertFalse(msg, cond)
}
