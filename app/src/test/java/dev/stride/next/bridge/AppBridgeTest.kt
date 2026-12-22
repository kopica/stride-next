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

    private fun newFixture(): Triple<AppBridge, FakeTreadmillBox, FakeHeartRateController> {
        val repo = ProfileRepository(InMemoryConfigStore())
        val box = FakeTreadmillBox()
        val hr = FakeHeartRateController(
            devices = listOf(HeartRateDevice("AA:BB:CC:DD:EE:01", "Polar H10", -52))
        )
        val coord = SessionCoordinator(box, repo, hr)
        val host = FakeBridgeHost()
        return Triple(AppBridge(box, repo, coord, host), box, hr)
    }

    @Test
    fun fullBridgeFlowCreateSelectCustomizePairAndInspect() {
        val repo = ProfileRepository(InMemoryConfigStore())
        val box = FakeTreadmillBox()
        val hr = FakeHeartRateController(
            devices = listOf(HeartRateDevice("AA:BB:CC:DD:EE:01", "Polar H10", -52))
        )
        val coord = SessionCoordinator(box, repo, hr)
        val host = FakeBridgeHost()
        val bridge = AppBridge(box, repo, coord, host)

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
}
