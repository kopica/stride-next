package dev.stride.next.bridge

import dev.stride.next.FakeBridgeHost
import dev.stride.next.FakeHeartRateController
import dev.stride.next.FakeTreadmillBox
import dev.stride.next.InMemoryConfigStore
import dev.stride.next.data.AppConfigDefaults
import dev.stride.next.data.JsonCodec
import dev.stride.next.data.JsonCodec.arr
import dev.stride.next.data.JsonCodec.bool
import dev.stride.next.data.JsonCodec.int
import dev.stride.next.data.JsonCodec.obj
import dev.stride.next.data.JsonCodec.str
import dev.stride.next.data.ProfileRepository
import dev.stride.next.session.HeartRateDevice
import dev.stride.next.session.SessionCoordinator
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AppBridgeTest {

    private data class Fixture(
        val bridge: AppBridge,
        val box: FakeTreadmillBox,
        val hr: FakeHeartRateController,
        val host: FakeBridgeHost,
    )

    private fun newFixture(): Fixture {
        val repo = ProfileRepository(InMemoryConfigStore())
        val box = FakeTreadmillBox()
        val hr = FakeHeartRateController(
            devices = listOf(HeartRateDevice("AA:BB:CC:DD:EE:01", "Polar H10", -52))
        )
        val coord = SessionCoordinator(box, repo, hr)
        val host = FakeBridgeHost()
        return Fixture(AppBridge(box, repo, coord, host), box, hr, host)
    }

    @Test
    fun fullBridgeFlowCreateSelectCustomizePairAndInspect() {
        val (bridge, box, hr, host) = newFixture()

        // Update global settings
        val afterGlobal = JsonCodec.parseObject(
            bridge.saveGlobalJson("""{"language":"en","brightness":"bright","uiScale":115,"clock24h":false}""")
        )!!
        assertEquals(1, host.brightnessApplies)
        assertEquals("en", afterGlobal.obj("global")?.str("language"))
        assertEquals(115, afterGlobal.obj("global")?.int("uiScale"))
        assertEquals(false, afterGlobal.obj("global")?.bool("clock24h"))

        // Create two profiles
        val c1 = JsonCodec.parseObject(bridge.createProfile("Alice", "#39e0ff"))!!
        assertTrue(c1.bool("ok"))
        val aliceId = c1.obj("profile")!!.str("id")

        val c2 = JsonCodec.parseObject(bridge.createProfile("Bob", ""))!!
        assertTrue(c2.bool("ok"))
        val bobId = c2.obj("profile")!!.str("id")

        // Duplicate rejected
        val dup = JsonCodec.parseObject(bridge.createProfile("ALICE", ""))!!
        assertFalse(dup.bool("ok"))

        // Select Alice & save her exclusive settings including hr_chart + hrZoneConfig + icon
        val sel = JsonCodec.parseObject(bridge.selectProfile(aliceId))!!
        assertTrue(sel.bool("ok"))
        assertEquals(aliceId, sel.obj("state")?.str("activeProfileId"))

        val saved = JsonCodec.parseObject(
            bridge.saveProfileJson(
                aliceId,
                """{"language":"fr","unitSystem":"imperial","hudId":"pacer","centerView":"hr_chart","icon":"bolt","warmupMin":4,"warmupKph":4.5,"cooldownMin":3,"hrZoneConfig":{"age":40,"zoneCount":4,"calculationMethod":"KARVONEN_HRR"}}"""
            )
        )!!
        assertTrue(saved.bool("ok"))
        assertEquals("fr", saved.obj("state")?.str("activeLanguage"))
        assertEquals("hr_chart", saved.obj("profile")?.str("centerView"))
        assertEquals("bolt", saved.obj("profile")?.str("icon"))
        assertEquals(4, saved.obj("profile")?.obj("hr")?.obj("zoneConfig")?.int("zoneCount"))
        assertEquals(240_000L, box.lastWarmupMs)
        assertEquals(4.5, box.lastWarmupKph, 1e-6)
        assertEquals(180_000L, box.lastCooldownMs)

        // Pair strap exclusively to Alice
        bridge.hrScan()
        assertEquals(1, host.scanRequests)
        val found = JsonCodec.parseArray(bridge.hrFound())!!
        assertEquals(1, found.size)

        val paired = JsonCodec.parseObject(bridge.hrPairForProfile(aliceId, "AA:BB:CC:DD:EE:01", "Polar H10"))!!
        assertTrue(paired.bool("ok"))
        assertEquals("AA:BB:CC:DD:EE:01", hr.activeAddress())

        // Bob has no strap and keeps default settings
        val bobStatus = JsonCodec.parseObject(bridge.hrStatusForProfile(bobId))!!
        assertEquals("", bobStatus.str("address"))
        assertFalse(bobStatus.bool("connected"))

        // Developer inspector exposes live box metadata
        val insp = JsonCodec.parseObject(bridge.inspectorJson())!!
        assertEquals("CONNECTED", insp.str("usbState"))
        assertEquals("core12345678", insp.str("coreHash"))
        assertEquals(aliceId, insp.str("activeProfileId"))

        // Deleting Alice clears active profile & disconnects BLE
        val del = JsonCodec.parseObject(bridge.deleteProfile(aliceId))!!
        assertTrue(del.bool("ok"))
        assertNull(del.obj("state")?.get("activeProfileId"))
        assertEquals("", hr.activeAddress())
        assertEquals(1, del.obj("state")?.arr("profiles")?.size)

        assertEquals("/tmp/flight.jsonl", bridge.dumpFlightBox())
    }

    @Test
    fun recordSessionSanitizesAndRespectsGuardsAndWorkoutProtectsProfileDeletion() {
        val (bridge, box, _) = newFixture()
        val aliceId = JsonCodec.parseObject(bridge.createProfile("Alice", ""))!!.obj("profile")!!.str("id")

        // No active profile -> rejected
        assertFalse(JsonCodec.parseObject(bridge.recordSession(600, 1500.0, "free", ""))!!.bool("ok"))

        // Guest -> ignored
        bridge.selectProfile(AppConfigDefaults.GUEST_ID)
        assertFalse(JsonCodec.parseObject(bridge.recordSession(600, 1500.0, "free", ""))!!.bool("ok"))

        // Active saved profile: < 10s ignored; valid session persisted with sanitized HR snapshot
        bridge.selectProfile(aliceId)
        assertFalse(JsonCodec.parseObject(bridge.recordSession(9, 100.0, "free", ""))!!.bool("ok"))

        val rec = JsonCodec.parseObject(
            bridge.recordSession(
                1200,
                Double.NaN,
                null,
                """{"method":"KARVONEN_HRR","boundsBpm":[110,130,150,170,999],"zoneSecs":[-5,120,600,480,0,99]}"""
            )
        )!!
        assertTrue(rec.bool("ok"))
        val hist = rec.obj("profile")!!.arr("history")!!
        assertEquals(1, hist.size)
        @Suppress("UNCHECKED_CAST")
        val first = hist[0] as Map<String, Any?>
        assertEquals(1200, first.int("durationSec"))
        assertEquals(0, first.int("distanceM"))
        assertEquals("free", first.str("mode"))
        assertEquals("KARVONEN_HRR", first.str("hrMethod"))
        assertEquals(listOf(110L, 130L, 150L, 170L), first.arr("hrBoundsBpm"))
        assertEquals(listOf(0L, 120L, 600L, 480L, 0L), first.arr("hrZoneSecs"))

        // Active workout blocks deleting active profile and blocks wiping profiles via resetGlobal(false)
        bridge.startWorkout()
        assertTrue(box.currentState().hasActiveSession)
        val blockedDel = JsonCodec.parseObject(bridge.deleteProfile(aliceId))!!
        assertFalse(blockedDel.bool("ok"))
        assertEquals("workout_active", blockedDel.str("error"))

        val afterBlockedReset = JsonCodec.parseObject(bridge.resetGlobal(false))!!
        assertEquals(1, afterBlockedReset.arr("profiles")?.size)

        // Null params from JS never throw NullPointerException
        assertFalse(JsonCodec.parseObject(bridge.createProfile(null, null))!!.bool("ok"))
        assertFalse(JsonCodec.parseObject(bridge.saveProfileJson(null, null))!!.bool("ok"))
    }

    @Test
    fun speedAppliesFineStepsViaSetSpeedInMetricAndImperial() {
        val (bridge, box, _) = newFixture()
        val aliceId = JsonCodec.parseObject(bridge.createProfile("Alice", ""))!!.obj("profile")!!.str("id")
        bridge.selectProfile(aliceId)
        bridge.startWorkout()
        box.state = box.state.copy(
            speedKph = 4.99,
            targetSpeedKph = 4.99,
            minKph = 1.6,
            maxKph = 19.31,
        )

        // Metric fine steps (0.1 km/h) and coarse step (0.5 km/h)
        bridge.speed(0.1)
        assertEquals(5.1, box.setSpeedCalls.last(), 1e-6)
        bridge.speed(0.1)
        assertEquals(5.2, box.setSpeedCalls.last(), 1e-6)
        bridge.speed(-0.1)
        assertEquals(5.1, box.setSpeedCalls.last(), 1e-6)
        bridge.speed(0.5)
        assertEquals(5.6, box.setSpeedCalls.last(), 1e-6)
        assertTrue(box.stepSpeedCalls.isEmpty())

        // Clamped to hardware [minKph..maxKph]
        box.state = box.state.copy(targetSpeedKph = 1.65, speedKph = 1.65)
        bridge.speed(-0.5)
        assertEquals(1.6, box.setSpeedCalls.last(), 1e-6)

        // Imperial fine step (0.1 mph = 0.1609344 km/h)
        bridge.saveProfileJson(aliceId, """{"unitSystem":"imperial"}""")
        box.state = box.state.copy(targetSpeedKph = 4.828032, speedKph = 4.828032) // 3.0 mph
        bridge.speed(0.1 * 1.609344)
        assertEquals(4.99, box.setSpeedCalls.last(), 1e-6) // 3.1 mph = 4.9889 -> 4.99 km/h

        // During awaitingStart countdown, delegates back to box.stepSpeed
        box.state = box.state.copy(awaitingStart = true)
        bridge.speed(0.1)
        assertEquals(listOf(0.1), box.stepSpeedCalls)
    }

    @Test
    fun fanCyclesCleanlyBetweenOffAndHighWithoutDeadLevel4() {
        val (bridge, box, _) = newFixture()
        box.state = box.state.copy(fanLevel = 0)
        bridge.fan()
        bridge.fan()
        bridge.fan()
        bridge.fan()
        assertEquals(listOf(1, 2, 3, 0), box.setFanCalls)

        // If board reports level 4, reset cleanly to 0 rather than getting stuck on "HIGH"
        box.state = box.state.copy(fanLevel = 4)
        bridge.fan()
        assertEquals(listOf(1, 2, 3, 0, 0), box.setFanCalls)
    }

    @Test
    fun saveGlobalJsonKeepsAllowGuestTrueWhileGuestWorkoutIsActive() {
        val (bridge, box, _) = newFixture()
        assertTrue(JsonCodec.parseObject(bridge.selectProfile(AppConfigDefaults.GUEST_ID))!!.bool("ok"))
        bridge.startWorkout()
        assertTrue(box.currentState().hasActiveSession)

        val after = JsonCodec.parseObject(bridge.saveGlobalJson("""{"allowGuest":false}"""))!!
        assertTrue(after.obj("global")!!.bool("allowGuest"))
        assertEquals(AppConfigDefaults.GUEST_ID, after.str("activeProfileId"))
    }

    @Test
    fun setInclineComputesLiveDeltaClampsAndRejectsWhenInactiveOrNonFinite() {
        val (bridge, box, _, _) = newFixture()
        box.state = box.state.copy(minGrade = -3.0, maxGrade = 12.0, targetInclinePct = 1.0)

        // Ignored while idle
        bridge.setIncline(5.0)
        assertTrue(box.stepInclineCalls.isEmpty())

        bridge.startWorkout()
        bridge.setIncline(Double.NaN)
        bridge.setIncline(Double.POSITIVE_INFINITY)
        assertTrue(box.stepInclineCalls.isEmpty())

        bridge.setIncline(5.0)
        assertEquals(4.0, box.stepInclineCalls.last(), 1e-6)
        assertEquals(5.0, box.state.targetInclinePct, 1e-6)

        // Clamps above maxGrade and below minGrade
        bridge.setIncline(25.0)
        assertEquals(12.0, box.state.targetInclinePct, 1e-6)
        bridge.setIncline(-10.0)
        assertEquals(-3.0, box.state.targetInclinePct, 1e-6)

        // Ignored under DMK
        box.state = box.state.copy(dmk = true)
        val countBefore = box.stepInclineCalls.size
        bridge.setIncline(2.0)
        assertEquals(countBefore, box.stepInclineCalls.size)
    }

    @Test
    fun speedGuardsNonFiniteZeroDmkAndUpperClampAndBoardLimits() {
        val (bridge, box, _, _) = newFixture()
        bridge.startWorkout()
        box.state = box.state.copy(minKph = 1.6, maxKph = 19.0, speedKph = 18.8, targetSpeedKph = 18.8)

        bridge.speed(Double.NaN)
        bridge.speed(Double.POSITIVE_INFINITY)
        bridge.speed(0.0)
        assertTrue(box.setSpeedCalls.isEmpty())

        bridge.speed(0.5)
        assertEquals(19.0, box.setSpeedCalls.last(), 1e-6)

        box.state = box.state.copy(dmk = true)
        bridge.speed(0.5)
        assertEquals(listOf(0.5), box.stepSpeedCalls)

        val limits = JsonCodec.parseObject(bridge.boardLimits())!!
        assertEquals(1.6, (limits["minKph"] as Number).toDouble(), 1e-6)
        assertEquals(19.0, (limits["maxKph"] as Number).toDouble(), 1e-6)
    }
}
