package dev.stride.next.session

import dev.stride.next.core.HrSourceMode
import dev.stride.next.core.TreadmillBox
import dev.stride.next.core.UsbLinkState
import dev.stride.next.data.AppConfigDefaults
import dev.stride.next.data.ConfigStore
import dev.stride.next.data.HrPrefs
import dev.stride.next.data.JsonCodec
import dev.stride.next.data.JsonCodec.bool
import dev.stride.next.data.JsonCodec.int
import dev.stride.next.data.JsonCodec.str
import dev.stride.next.data.ProfileRepository
import dev.stride.next.data.WorkoutPrefs
import dev.stride.next.engine.EngineSession
import dev.stride.next.engine.EngineState
import dev.stride.next.engine.FlightRecorder
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SessionCoordinatorTest {

    private class FakeStore : ConfigStore {
        var data: String? = null
        override fun readDocument(): String? = data
        override fun writeDocument(json: String) { data = json }
    }

    private class FakeHeartRateController : HeartRateController {
        override var available: Boolean = true
        override var scanning: Boolean = false
        override var connected: Boolean = false
        override var battery: Int = -1

        var currentBpm: Int = 0
        var address: String = ""
        var devices: List<HeartRateDevice> = emptyList()
        val events = mutableListOf<String>()

        override fun bpm(): Int = currentBpm
        override fun activeAddress(): String = address
        override fun scan() { scanning = true; events += "scan" }
        override fun stopScan() { scanning = false; events += "stopScan" }
        override fun discoveredDevices(): List<HeartRateDevice> = devices
        override fun connect(address: String) {
            this.address = address
            this.connected = true
            events += "connect:$address"
        }
        override fun disconnect() {
            this.address = ""
            this.connected = false
            this.currentBpm = 0
            this.battery = -1
            events += "disconnect"
        }
    }

    private class FakeTreadmillBox : TreadmillBox {
        override val coreHash: String = "fake-core"
        override val engineHash: String = "fake-engine"

        var state: EngineState = EngineState(session = EngineSession.WELCOME)
        var lastWarmupMs: Long = -1L
        var lastWarmupKph: Double = -1.0
        var lastCooldownMs: Long = -1L
        var lastHrMode: HrSourceMode = HrSourceMode.AUTO
        var lastExternalBpm: Int = -1
        var endedWithCooldownMs: Long = -1L
        var startCalls: Int = 0

        override fun currentState(): EngineState = state
        override fun usbState(): UsbLinkState = UsbLinkState.CONNECTED
        override fun usbError(): String? = null
        override fun addListener(listener: TreadmillBox.Listener) {}
        override fun removeListener(listener: TreadmillBox.Listener) {}
        override fun startWorkout() {
            startCalls++
            state = state.copy(session = EngineSession.ACTIVE)
        }
        override fun skipWarmup() {}
        override fun skipCooldown() {}
        override fun pauseBelt() { state = state.copy(session = EngineSession.PAUSED) }
        override fun resumeBelt() { state = state.copy(session = EngineSession.ACTIVE) }
        override fun endWorkout() { endedWithCooldownMs = lastCooldownMs; state = state.copy(session = EngineSession.SUMMARY) }
        override fun endWorkout(cooldownMs: Long) { endedWithCooldownMs = cooldownMs; state = state.copy(session = EngineSession.SUMMARY) }
        override fun home() { state = state.copy(session = EngineSession.WELCOME) }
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
            lastWarmupMs = warmupMs
            lastWarmupKph = warmupKph
            lastCooldownMs = cooldownMs
        }
        override fun setHeartRateMode(mode: HrSourceMode) { lastHrMode = mode }
        override fun reportExternalHeartRate(bpm: Int) { lastExternalBpm = bpm }
        override fun dumpFlightBox(reason: String): String? = null
        override fun recordMarker(tag: String, text: String) {}
        override fun flightSnapshot(): List<FlightRecorder.Event> = emptyList()
    }

    @Test
    fun switchingProfilesAppliesExclusiveWorkoutAndBleStrap() {
        val repo = ProfileRepository(FakeStore())
        val box = FakeTreadmillBox()
        val hr = FakeHeartRateController()
        val coord = SessionCoordinator(box, repo, hr)

        val alice = repo.addProfile("Alice")!!
        repo.updateProfile(alice.id) {
            it.copy(
                language = "en",
                workout = WorkoutPrefs(warmupMin = 3, warmupKph = 4.2, cooldownMin = 4),
                hr = HrPrefs(source = "strap", address = "AA:AA:AA:AA:AA:01", name = "Alice Polar"),
            )
        }
        val bob = repo.addProfile("Bob")!!
        repo.updateProfile(bob.id) {
            it.copy(
                language = "fr",
                workout = WorkoutPrefs(warmupMin = 1, warmupKph = 2.5, cooldownMin = 0),
                hr = HrPrefs(source = "auto", address = "BB:BB:BB:BB:BB:02", name = "Bob Garmin"),
            )
        }
        val charlie = repo.addProfile("Charlie")!!
        repo.updateProfile(charlie.id) {
            it.copy(hr = HrPrefs(source = "grips", address = "", name = ""))
        }

        // Home uses global language ("fr")
        assertEquals("fr", coord.activeLanguage())

        // Select Alice -> English, 3 min @ 4.2, 4 min cooldown, Alice strap connected
        assertNotNull(coord.selectProfile(alice.id))
        assertEquals("en", coord.activeLanguage())
        assertEquals(180_000L, box.lastWarmupMs)
        assertEquals(4.2, box.lastWarmupKph, 1e-6)
        assertEquals(240_000L, box.lastCooldownMs)
        assertEquals(HrSourceMode.STRAP, box.lastHrMode)
        assertEquals("AA:AA:AA:AA:AA:01", hr.activeAddress())

        // Live BPM from Alice's strap reaches TreadmillBox
        hr.currentBpm = 142
        hr.battery = 88
        coord.onExternalBpm(142)
        assertEquals(142, box.lastExternalBpm)

        val aliceHrStatus = JsonCodec.parseObject(coord.hrStatusJson(alice.id))!!
        assertTrue(aliceHrStatus.bool("connected"))
        assertEquals(142, aliceHrStatus.int("bpm"))
        assertEquals(88, aliceHrStatus.int("battery"))
        // Bob's status does NOT show Alice's live connection
        val bobHrStatusWhileAliceActive = JsonCodec.parseObject(coord.hrStatusJson(bob.id))!!
        assertFalse(bobHrStatusWhileAliceActive.bool("connected"))
        assertEquals(0, bobHrStatusWhileAliceActive.int("bpm"))

        // Switch to Bob -> external BPM zeroed immediately, strap switched to Bob's MAC
        assertNotNull(coord.selectProfile(bob.id))
        assertEquals("fr", coord.activeLanguage())
        assertEquals(0, box.lastExternalBpm)
        assertEquals(60_000L, box.lastWarmupMs)
        assertEquals(2.5, box.lastWarmupKph, 1e-6)
        assertEquals(0L, box.lastCooldownMs)
        assertEquals(HrSourceMode.AUTO, box.lastHrMode)
        assertEquals("BB:BB:BB:BB:BB:02", hr.activeAddress())

        // Switch to Charlie (grips only) -> disconnects BLE strap and zeroes external BPM
        coord.onExternalBpm(128)
        assertEquals(128, box.lastExternalBpm)
        assertNotNull(coord.selectProfile(charlie.id))
        assertEquals(HrSourceMode.GRIPS, box.lastHrMode)
        assertEquals("", hr.activeAddress())
        assertEquals(0, box.lastExternalBpm)

        // Stray late BLE callback while Charlie is on grips is filtered out
        coord.onExternalBpm(155)
        assertEquals(0, box.lastExternalBpm)
    }

    @Test
    fun activeWorkoutBlocksProfileSwitchAndUsesPersonalCooldown() {
        val repo = ProfileRepository(FakeStore())
        val box = FakeTreadmillBox()
        val hr = FakeHeartRateController()
        val coord = SessionCoordinator(box, repo, hr)

        val alice = repo.addProfile("Alice")!!
        repo.updateProfile(alice.id) {
            it.copy(
                workout = WorkoutPrefs(warmupMin = 2, warmupKph = 3.5, cooldownMin = 5),
                hr = HrPrefs(source = "auto", address = "AA:00:00:00:00:01", name = "Alice Strap"),
            )
        }
        val bob = repo.addProfile("Bob")!!

        coord.selectProfile(alice.id)
        coord.startWorkout()
        assertTrue(box.currentState().hasActiveSession)

        // Mid-workout: cannot switch to Bob or return to Home accidentally
        assertNull(coord.selectProfile(bob.id))
        assertFalse(coord.clearActiveProfile())
        assertEquals(alice.id, coord.activeProfileId())
        assertEquals("AA:00:00:00:00:01", hr.activeAddress())

        // End workout uses Alice's personal 5-min cooldown
        coord.endActiveWorkout()
        assertEquals(300_000L, box.endedWithCooldownMs)

        // Now in SUMMARY (not active session) -> returning to Home disconnects strap cleanly
        assertTrue(coord.clearActiveProfile())
        assertNull(coord.activeProfileId())
        assertEquals("", hr.activeAddress())
        assertEquals(0, box.lastExternalBpm)
    }

    @Test
    fun pairAndForgetStrapForActiveProfileAndRemovalCleanup() {
        val repo = ProfileRepository(FakeStore())
        val box = FakeTreadmillBox()
        val hr = FakeHeartRateController()
        val coord = SessionCoordinator(box, repo, hr)

        val alice = repo.addProfile("Alice")!!
        coord.selectProfile(alice.id)
        assertEquals("", hr.activeAddress())

        // Pairing while active immediately connects Alice's new strap
        coord.startHrScan()
        assertTrue(hr.scanning)
        val paired = coord.pairStrapForProfile(alice.id, "cc:dd:ee:ff:00:11", "Wahoo TICKR")
        assertNotNull(paired)
        assertFalse(hr.scanning)
        assertEquals("CC:DD:EE:FF:00:11", hr.activeAddress())
        assertEquals("Wahoo TICKR", JsonCodec.parseObject(coord.hrStatusJson())!!.str("name"))

        // Forgetting disconnects immediately
        coord.forgetStrapForProfile(alice.id)
        assertEquals("", hr.activeAddress())
        assertEquals(0, box.lastExternalBpm)

        // Removing active profile clears active session cleanly
        repo.removeProfile(alice.id)
        coord.onProfileRemoved(alice.id)
        assertNull(coord.activeProfileId())
    }

    @Test
    fun guestProfileResetsWhenReturningHome() {
        val repo = ProfileRepository(FakeStore())
        val box = FakeTreadmillBox()
        val hr = FakeHeartRateController()
        val coord = SessionCoordinator(box, repo, hr)

        assertNotNull(coord.selectProfile(AppConfigDefaults.GUEST_ID))
        repo.updateProfile(AppConfigDefaults.GUEST_ID) { it.copy(language = "en", unitSystem = "imperial") }
        coord.refreshActiveProfile()
        assertEquals("en", coord.activeLanguage())

        assertTrue(coord.clearActiveProfile(resetGuest = true))
        assertEquals("fr", repo.guestProfile().language)
        assertEquals("metric", repo.guestProfile().unitSystem)
    }

    @Test
    fun reconnectHrForProfileNoOpsWhenConnectedAndRejectsInactiveProfile() {
        val repo = ProfileRepository(FakeStore())
        val box = FakeTreadmillBox()
        val hr = FakeHeartRateController()
        val coord = SessionCoordinator(box, repo, hr)

        val alice = repo.addProfile("Alice")!!
        val bob = repo.addProfile("Bob")!!
        repo.pairHeartRateStrap(alice.id, "AA:AA:AA:AA:AA:01", "Alice Fitbit")
        repo.pairHeartRateStrap(bob.id, "BB:BB:BB:BB:BB:02", "Bob Polar")

        // From Home (no active profile) -> refused
        assertFalse(coord.reconnectHrForProfile(alice.id))
        assertEquals("", hr.activeAddress())

        // Select Alice -> strap connected; calling reconnect while already connected must be a no-op
        coord.selectProfile(alice.id)
        hr.connected = true
        hr.currentBpm = 128
        coord.onExternalBpm(128)
        val eventsBefore = hr.events.size
        assertFalse(coord.reconnectHrForProfile(alice.id))
        assertTrue(hr.connected)
        assertEquals(eventsBefore, hr.events.size)

        // Calling reconnect for inactive Bob must NOT hijack Alice's live strap
        assertFalse(coord.reconnectHrForProfile(bob.id))
        assertEquals("AA:AA:AA:AA:AA:01", hr.activeAddress())
        assertTrue(hr.connected)

        // When Alice's strap is disconnected -> reconnect triggers fresh connect and zeroes BPM
        hr.connected = false
        assertTrue(coord.reconnectHrForProfile(alice.id))
        assertEquals("connect:AA:AA:AA:AA:AA:01", hr.events.last())
        assertEquals(0, box.lastExternalBpm)
    }
}
