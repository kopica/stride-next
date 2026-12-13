package dev.stride.next.bridge

import dev.stride.next.core.HrSourceMode
import dev.stride.next.core.TreadmillBox
import dev.stride.next.core.UsbLinkState
import dev.stride.next.data.ConfigStore
import dev.stride.next.data.JsonCodec
import dev.stride.next.data.JsonCodec.arr
import dev.stride.next.data.JsonCodec.bool
import dev.stride.next.data.JsonCodec.int
import dev.stride.next.data.JsonCodec.obj
import dev.stride.next.data.JsonCodec.str
import dev.stride.next.data.ProfileRepository
import dev.stride.next.engine.EngineSession
import dev.stride.next.engine.EngineState
import dev.stride.next.engine.FlightRecorder
import dev.stride.next.session.HeartRateController
import dev.stride.next.session.HeartRateDevice
import dev.stride.next.session.SessionCoordinator
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AppBridgeTest {

    private class MemStore : ConfigStore {
        var data: String? = null
        override fun readDocument(): String? = data
        override fun writeDocument(json: String) { data = json }
    }

    private class StubHr : HeartRateController {
        override var available = true
        override var scanning = false
        override var connected = false
        override var battery = -1
        var addr = ""
        override fun bpm(): Int = 0
        override fun activeAddress(): String = addr
        override fun scan() { scanning = true }
        override fun stopScan() { scanning = false }
        override fun discoveredDevices(): List<HeartRateDevice> =
            listOf(HeartRateDevice("AA:BB:CC:DD:EE:01", "Polar H10", -52))
        override fun connect(address: String) { addr = address; connected = true }
        override fun disconnect() { addr = ""; connected = false }
    }

    private class StubBox : TreadmillBox {
        override val coreHash = "core12345678"
        override val engineHash = "eng123456789"
        var st = EngineState(session = EngineSession.WELCOME, boardMode = 1, boardOk = true)
        var lastWarmupMs = 0L
        var lastWarmupKph = 0.0
        var lastCooldownMs = 0L
        var lastHrMode = HrSourceMode.AUTO
        var lastExternalBpm = 0

        override fun currentState(): EngineState = st
        override fun usbState(): UsbLinkState = UsbLinkState.CONNECTED
        override fun usbError(): String? = null
        override fun addListener(listener: TreadmillBox.Listener) {}
        override fun removeListener(listener: TreadmillBox.Listener) {}
        override fun startWorkout() { st = st.copy(session = EngineSession.ACTIVE) }
        override fun skipWarmup() {}
        override fun skipCooldown() {}
        override fun pauseBelt() { st = st.copy(session = EngineSession.PAUSED) }
        override fun resumeBelt() { st = st.copy(session = EngineSession.ACTIVE) }
        override fun endWorkout() { st = st.copy(session = EngineSession.SUMMARY) }
        override fun endWorkout(cooldownMs: Long) { lastCooldownMs = cooldownMs; st = st.copy(session = EngineSession.SUMMARY) }
        override fun home() { st = st.copy(session = EngineSession.WELCOME) }
        override fun stepSpeed(deltaKph: Double) {}
        override fun setSpeed(kph: Double) {}
        override fun setResumeSpeed(kph: Double) {}
        override fun stepIncline(deltaPct: Double) {}
        override fun cycleFan() {}
        override fun setFan(level: Int) {}
        override fun ackSafetyKey() {}
        override fun wakeState(): String = "awake"
        override fun wakeBoard() {}
        override fun configureWorkout(warmupMs: Long, warmupKph: Double, cooldownMs: Long) {
            lastWarmupMs = warmupMs; lastWarmupKph = warmupKph; lastCooldownMs = cooldownMs
        }
        override fun setHeartRateMode(mode: HrSourceMode) { lastHrMode = mode }
        override fun reportExternalHeartRate(bpm: Int) { lastExternalBpm = bpm }
        override fun dumpFlightBox(reason: String): String? = "/tmp/flight.jsonl"
        override fun recordMarker(tag: String, text: String) {}
        override fun flightSnapshot(): List<FlightRecorder.Event> = emptyList()
    }

    private class StubHost : BridgeHost {
        var brightnessApplies = 0
        var scanRequests = 0
        var quitCalls = 0
        override fun applyBrightness() { brightnessApplies++ }
        override fun dimScreen(on: Boolean) {}
        override fun requestHrScan() { scanRequests++ }
        override fun quitApp() { quitCalls++ }
        override fun buildMetadata(): Map<String, Any?> = linkedMapOf("version" to "2.0.0", "build" to 2, "android" to "7.0")
        override fun labScenarios(): String = """{"scenarios":[]}"""
        override fun labBuild(): String = """{"version":"2.0.0"}"""
        override fun labAutostart(): String = ""
        override fun labStartRun(ids: String, language: String): String = "run-1"
        override fun labBegin(id: String) {}
        override fun labMark(text: String) {}
        override fun labEnd(id: String, resultJson: String) {}
        override fun labFinish(summaryJson: String): String = "/tmp/report.json"
        override fun labReports(): String = "[]"
    }

    @Test
    fun fullBridgeFlowCreateSelectCustomizePairAndInspect() {
        val repo = ProfileRepository(MemStore())
        val box = StubBox()
        val hr = StubHr()
        val coord = SessionCoordinator(box, repo, hr)
        val host = StubHost()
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

        // Select Alice & save her exclusive settings
        val sel = JsonCodec.parseObject(bridge.selectProfile(aliceId))!!
        assertTrue(sel.bool("ok"))
        assertEquals(aliceId, sel.obj("state")?.str("activeProfileId"))

        val saved = JsonCodec.parseObject(
            bridge.saveProfileJson(
                aliceId,
                """{"language":"fr","unitSystem":"imperial","hudId":"pacer","warmupMin":4,"warmupKph":4.5,"cooldownMin":3}"""
            )
        )!!
        assertTrue(saved.bool("ok"))
        assertEquals("fr", saved.obj("state")?.str("activeLanguage"))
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

        assertNotNull(bridge.about())
        assertEquals("/tmp/flight.jsonl", bridge.dumpFlightBox())
    }
}
