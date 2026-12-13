package dev.stride.next.session

/** Lightweight BLE heart-rate scan result decoupled from Android Bluetooth types. */
data class HeartRateDevice(
    val address: String,
    val name: String,
    val rssi: Int,
)

/**
 * Abstraction over the BLE Heart Rate strap manager ([dev.stride.next.HeartRate])
 * so [SessionCoordinator] can be thoroughly unit-tested on the JVM without hardware.
 */
interface HeartRateController {
    val available: Boolean
    val scanning: Boolean
    val connected: Boolean
    val battery: Int

    fun bpm(): Int
    fun activeAddress(): String
    fun scan()
    fun stopScan()
    fun discoveredDevices(): List<HeartRateDevice>
    fun connect(address: String)
    fun disconnect()
}
