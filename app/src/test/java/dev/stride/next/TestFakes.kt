package dev.stride.next

import dev.stride.next.bridge.BridgeHost
import dev.stride.next.core.HrSourceMode
import dev.stride.next.core.TreadmillBox
import dev.stride.next.core.UsbLinkState
import dev.stride.next.data.ConfigStore
import dev.stride.next.data.LegacySettingsSnapshot
import dev.stride.next.engine.EngineSession
import dev.stride.next.engine.EngineState
import dev.stride.next.engine.FlightRecorder
import dev.stride.next.session.HeartRateController
import dev.stride.next.session.HeartRateDevice

/** Shared pure-JVM test doubles for `:app` unit tests. */
class InMemoryConfigStore(
    var json: String? = null,
    var legacy: LegacySettingsSnapshot? = null,
    var fileExists: Boolean? = null,
) : ConfigStore {
    var writes = 0
    var corruptBackups = 0
    override fun hasDocument(): Boolean = fileExists ?: (json != null)
    override fun readDocument(): String? = json
    override fun writeDocument(json: String) {
        this.json = json
        writes++
    }
    override fun backupCorruptDocument() {
        corruptBackups++
    }
    override fun readLegacySnapshot(): LegacySettingsSnapshot? = legacy
}

class FakeHeartRateController(
    var devices: List<HeartRateDevice> = emptyList(),
) : HeartRateController {
    override var available: Boolean = true
    override var scanning: Boolean = false
    override var connected: Boolean = false
    override var battery: Int = -1

    var currentBpm: Int = 0
    var address: String = ""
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

class FakeTreadmillBox(
    override val coreHash: String = "core12345678",
    override val engineHash: String = "eng123456789",
    var flightPath: String? = "/tmp/flight.jsonl",
) : TreadmillBox {
    var state: EngineState = EngineState(session = EngineSession.WELCOME, boardMode = 1, boardOk = true)
    var lastWarmupMs: Long = -1L
    var lastWarmupKph: Double = -1.0
    var lastCooldownMs: Long = -1L
    var lastHrMode: HrSourceMode = HrSourceMode.AUTO
    var lastExternalBpm: Int = -1
    var endedWithCooldownMs: Long = -1L
    var startCalls: Int = 0
    var pauseCalls: Int = 0
    var endWorkoutCalls: Int = 0
    var skipWarmupCalls: Int = 0
    var skipCooldownCalls: Int = 0
    var cycleFanCalls: Int = 0
    var ackSafetyKeyCalls: Int = 0
    var wakeBoardCalls: Int = 0
    var flightProvider: () -> List<FlightRecorder.Event> = { emptyList() }
    val stepSpeedCalls = mutableListOf<Double>()
    val setSpeedCalls = mutableListOf<Double>()
    val setResumeSpeedCalls = mutableListOf<Double>()
    val stepInclineCalls = mutableListOf<Double>()
    val setFanCalls = mutableListOf<Int>()

    override fun currentState(): EngineState = state
    override fun usbState(): UsbLinkState = UsbLinkState.CONNECTED
    override fun usbError(): String? = null
    override fun addListener(listener: TreadmillBox.Listener) {}
    override fun removeListener(listener: TreadmillBox.Listener) {}
    override fun startWorkout() {
        startCalls++
        state = state.copy(session = EngineSession.ACTIVE)
    }
    override fun skipWarmup() { skipWarmupCalls++ }
    override fun skipCooldown() { skipCooldownCalls++ }
    override fun pauseBelt() { pauseCalls++; state = state.copy(session = EngineSession.PAUSED) }
    override fun resumeBelt() { state = state.copy(session = EngineSession.ACTIVE) }
    override fun endWorkout() { endWorkoutCalls++; endedWithCooldownMs = lastCooldownMs; state = state.copy(session = EngineSession.SUMMARY) }
    override fun endWorkout(cooldownMs: Long) { endWorkoutCalls++; endedWithCooldownMs = cooldownMs; state = state.copy(session = EngineSession.SUMMARY) }
    override fun home() { state = state.copy(session = EngineSession.WELCOME) }
    override fun stepSpeed(deltaKph: Double) { stepSpeedCalls += deltaKph }
    override fun setSpeed(kph: Double) {
        setSpeedCalls += kph
        state = state.copy(targetSpeedKph = kph, speedKph = kph)
    }
    override fun setResumeSpeed(kph: Double) {
        setResumeSpeedCalls += kph
        state = state.copy(resumeKph = kph)
    }
    override fun stepIncline(deltaPct: Double) {
        stepInclineCalls += deltaPct
        val next = (state.targetInclinePct + deltaPct).coerceIn(state.minGrade, state.maxGrade)
        state = state.copy(targetInclinePct = next, actualInclinePct = next)
    }
    override fun cycleFan() { cycleFanCalls++ }
    override fun setFan(level: Int) {
        val clamped = level.coerceIn(0, 4)
        setFanCalls += clamped
        state = state.copy(fanLevel = clamped)
    }
    override fun ackSafetyKey() { ackSafetyKeyCalls++ }
    override fun wakeState(): String = "awake"
    override fun wakeBoard() { wakeBoardCalls++ }
    override fun configureWorkout(warmupMs: Long, warmupKph: Double, cooldownMs: Long) {
        lastWarmupMs = warmupMs
        lastWarmupKph = warmupKph
        lastCooldownMs = cooldownMs
    }
    override fun setHeartRateMode(mode: HrSourceMode) { lastHrMode = mode }
    override fun reportExternalHeartRate(bpm: Int) { lastExternalBpm = bpm }
    override fun dumpFlightBox(reason: String): String? = flightPath
    override fun recordMarker(tag: String, text: String) {}
    override fun flightSnapshot(): List<FlightRecorder.Event> = flightProvider()
}

class FakeBridgeHost : BridgeHost {
    var brightnessApplies = 0
    var scanRequests = 0
    var quitCalls = 0
    override fun applyBrightness() { brightnessApplies++ }
    override fun dimScreen(on: Boolean) {}
    override fun requestHrScan() { scanRequests++ }
    override fun quitApp() { quitCalls++ }
    override fun buildMetadata(): Map<String, Any?> = linkedMapOf("version" to "2.0.0", "build" to 2, "android" to "7.0")
}
