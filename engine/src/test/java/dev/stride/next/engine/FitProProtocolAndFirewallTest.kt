package dev.stride.next.engine

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class FitProProtocolAndFirewallTest {

    @Test
    fun fitPro_workedExampleFromProtocolSpec_matchesExactHex() {
        // FITPRO_PROTOCOL.md: read ActualKph (16) + ActualIncline (17) -> 04 09 02 00 03 00 00 03 15
        val req = FitPro.readWrite(
            device = FitPro.Dev.TREADMILL,
            reads = listOf(FitPro.Field.ACTUAL_INCLINE, FitPro.Field.ACTUAL_KPH),
        )
        assertEquals("04 09 02 00 03 00 00 03 15", FitPro.hex(req))
        assertTrue(FitPro.isValid(req))
    }

    @Test
    fun fitPro_signedNegativeGradeAndUnsignedSpeed_roundTrip() {
        val writes = mapOf(
            FitPro.Field.KPH to 16.09,
            FitPro.Field.GRADE to -3.0,
        )
        val reads = listOf(FitPro.Field.KPH, FitPro.Field.GRADE)
        val req = FitPro.readWrite(FitPro.Dev.TREADMILL, reads = reads, writes = writes)
        val decodedReq = FitPro.decodeReadWriteRequest(req)
        assertNotNull(decodedReq)
        assertEquals(16.09, decodedReq!!.writes.getValue(FitPro.Field.KPH), 1e-6)
        assertEquals(-3.0, decodedReq.writes.getValue(FitPro.Field.GRADE), 1e-6)
        assertEquals(listOf(0, 1), decodedReq.readFieldIds)

        val payload = FitPro.Field.KPH.encode(16.09) + FitPro.Field.GRADE.encode(-3.0)
        val reply = FitPro.replyFrame(FitPro.Dev.TREADMILL, FitPro.Cmd.READ_WRITE_DATA, FitPro.Status.DONE, payload)
        assertNull(FitPro.rejectReason(reply, reads))
        val parsed = FitPro.parse(reply, reads)
        assertEquals(16.09, parsed.getValue(FitPro.Field.KPH), 1e-6)
        assertEquals(-3.0, parsed.getValue(FitPro.Field.GRADE), 1e-6)
    }

    @Test
    fun fitPro_rawSingleFieldProbe_accepts14ByteAllFfKeyObjectWithoutSentinelRejection() {
        val req = FitPro.readSingleRawFieldRequest(FitPro.Dev.TREADMILL, FitPro.KEY_OBJECT_FIELD_ID)
        assertTrue(FitPro.isValid(req))
        val decoded = FitPro.decodeReadWriteRequest(req)
        assertNotNull(decoded)
        assertEquals(listOf(FitPro.KEY_OBJECT_FIELD_ID), decoded!!.readFieldIds)

        val restingFf = ByteArray(14) { 0xFF.toByte() }
        val reply = FitPro.replyFrame(FitPro.Dev.TREADMILL, FitPro.Cmd.READ_WRITE_DATA, FitPro.Status.DONE, restingFf)
        val raw = FitPro.parseSingleRawFieldReply(reply, FitPro.KEY_OBJECT_FIELD_ID)
        assertNotNull(raw)
        assertTrue(raw!!.ok)
        assertEquals(14, raw.payload.size)
        assertArrayEquals(restingFf, raw.payload)
    }

    @Test
    fun fitPro_systemInfoPartNumberFixup_applies370357To374677() {
        val payload = ByteArray(15)
        FitPro.putIntLe(payload, 3, 39915)
        FitPro.putIntLe(payload, 7, 370357)
        val reply = FitPro.replyFrame(FitPro.Dev.MAIN, FitPro.Cmd.SYSTEM_INFO, FitPro.Status.DONE, payload)
        val sys = FitPro.parseSystemInfo(reply)
        assertNotNull(sys)
        assertEquals(39915, sys!!.model)
        assertEquals(374677, sys.partNumber)
    }

    @Test
    fun firewall_blocksForbiddenFirmwareCommandsAndIllegalWrites() {
        val board = FakeFitProBoard(locked = false)
        val clock = VirtualClock()
        val recorder = FlightRecorder(capacity = 64)
        var dmkOut = false
        val firewall = SafetyFrameFirewall(
            delegate = board,
            clock = clock,
            recorder = recorder,
            logger = EngineLogger.NoOp,
            strictThrow = true,
            dmkLatchedProvider = { dmkOut },
            limitsProvider = { SafetyFrameFirewall.HardwareLimits(1.6, 19.0, -3.0, 12.0) },
        )

        // 1. Brainboard reset frame `02 04 09 0F` (Cmd.UPDATE = 9) MUST be blocked!
        val updateFrame = FitPro.command(FitPro.Dev.MAIN, FitPro.Cmd.UPDATE)
        assertEquals("02 04 09 0F", FitPro.hex(updateFrame))
        assertBlocked(firewall, updateFrame, "forbiddenCommand:9")

        // 2. EnterBootloader = 56 & Calibrate = 6 MUST be blocked!
        assertBlocked(firewall, FitPro.command(FitPro.Dev.MAIN, FitPro.Cmd.ENTER_BOOTLOADER), "forbiddenCommand:56")
        assertBlocked(firewall, FitPro.command(FitPro.Dev.TREADMILL, FitPro.Cmd.CALIBRATE), "forbiddenCommand:6")

        // 3. {KPH: 0, WORKOUT_MODE: PAUSE} MUST be blocked!
        val zeroKphPause = FitPro.readWrite(
            FitPro.Dev.TREADMILL,
            writes = mapOf(FitPro.Field.KPH to 0.0, FitPro.Field.WORKOUT_MODE to FitPro.Mode.PAUSE.toDouble()),
        )
        assertBlocked(firewall, zeroKphPause, "illegalCombo:zeroKphWithPause")

        // 4. Out-of-limits speed & incline MUST be blocked!
        assertBlocked(
            firewall,
            FitPro.readWrite(FitPro.Dev.TREADMILL, writes = mapOf(FitPro.Field.KPH to 22.0)),
            "kphOutOfLimits",
        )
        assertBlocked(
            firewall,
            FitPro.readWrite(FitPro.Dev.TREADMILL, writes = mapOf(FitPro.Field.KPH to 0.8)),
            "kphBelowMin",
        )
        assertBlocked(
            firewall,
            FitPro.readWrite(FitPro.Dev.TREADMILL, writes = mapOf(FitPro.Field.GRADE to -5.0)),
            "gradeOutOfLimits",
        )

        // 5. Under DMK latch, positive KPH and moving WorkoutMode MUST be blocked!
        dmkOut = true
        assertBlocked(
            firewall,
            FitPro.readWrite(FitPro.Dev.TREADMILL, writes = mapOf(FitPro.Field.KPH to 3.22)),
            "dmkLatched:positiveKph",
        )
        assertBlocked(
            firewall,
            FitPro.readWrite(FitPro.Dev.TREADMILL, writes = mapOf(FitPro.Field.WORKOUT_MODE to FitPro.Mode.RUNNING.toDouble())),
            "dmkLatched:movingMode",
        )
        // While PAUSE under DMK remains allowed:
        val pauseReply = firewall.exchange(
            FitPro.readWrite(FitPro.Dev.TREADMILL, writes = mapOf(FitPro.Field.WORKOUT_MODE to FitPro.Mode.PAUSE.toDouble()))
        )
        assertNotNull(pauseReply)
        assertEquals(1, board.history.size) // None of the 8 blocked frames ever touched FakeFitProBoard!
    }

    private fun assertBlocked(fw: SafetyFrameFirewall, frame: ByteArray, expectedSubstring: String) {
        try {
            fw.exchange(frame)
            fail("Expected SafetyViolationException containing '$expectedSubstring'")
        } catch (e: SafetyViolationException) {
            assertTrue("Got '${e.reason}', expected '$expectedSubstring'", e.reason.contains(expectedSubstring))
        }
    }

    @Test
    fun flightRecorder_ringBufferWrapsCleanlyAndEmitsValidJsonl() {
        var dumps = 0
        var lastReason = ""
        val rec = FlightRecorder(
            capacity = 20,
            autoDumpCooldownMs = 5_000L,
            dumpSink = { reason, jsonl ->
                dumps++
                lastReason = reason
                assertTrue(jsonl.lines().filter { it.isNotBlank() }.all { it.startsWith("{") && it.endsWith("}") })
                "/tmp/$reason.jsonl"
            },
        )
        for (i in 1..55) {
            rec.recordCommand(monoMs = i * 100L, wallMs = 1_000_000L + i, command = "cmd\"$i")
        }
        val snap = rec.snapshot()
        assertEquals(20, snap.size)
        assertEquals(36L, snap.first().seq)
        assertEquals(55L, snap.last().seq)

        rec.recordIncident(monoMs = 10_000L, wallMs = 2_000_000L, line = "test incident 1")
        rec.recordIncident(monoMs = 11_000L, wallMs = 2_001_000L, line = "rate-limited incident 2")
        assertEquals(1, dumps)
        assertEquals("incident", lastReason)

        rec.recordIncident(monoMs = 16_000L, wallMs = 2_006_000L, line = "after cooldown")
        assertEquals(2, dumps)
    }

    @Test
    fun engineState_toJson_neverEmitsInvalidJsonForNonFiniteValues() {
        val corrupted = EngineState(
            speedKph = Double.NaN,
            targetSpeedKph = Double.POSITIVE_INFINITY,
            selectedSpeedKph = Double.NEGATIVE_INFINITY,
            actualInclinePct = Double.NaN,
        )
        val json = corrupted.toJson(who = "Eve \"Test\"", speedUnit = "mph")
        assertFalse("JSON must never contain NaN: $json", json.contains("NaN"))
        assertFalse("JSON must never contain Infinity: $json", json.contains("Infinity"))
        assertTrue(json.contains("\"who\":\"Eve \\\"Test\\\"\""))
    }
}
