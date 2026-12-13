package dev.stride.next

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.ParcelUuid
import android.os.SystemClock
import android.util.Log
import dev.stride.next.session.HeartRateController
import dev.stride.next.session.HeartRateDevice
import java.util.UUID

/**
 * Standard BLE Heart Rate Service (`0x180D` / `0x2A37`) chest-strap manager.
 */
class HeartRate(
    private val context: Context,
    var onBpmChanged: ((Int) -> Unit)? = null,
) : HeartRateController {

    companion object {
        private const val TAG = "StrideNext"
        val SERVICE: UUID = UUID.fromString("0000180d-0000-1000-8000-00805f9b34fb")
        val MEASUREMENT: UUID = UUID.fromString("00002a37-0000-1000-8000-00805f9b34fb")
        val BATTERY_SERVICE: UUID = UUID.fromString("0000180f-0000-1000-8000-00805f9b34fb")
        val BATTERY_LEVEL: UUID = UUID.fromString("00002a19-0000-1000-8000-00805f9b34fb")
        val CCCD: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")

        const val SCAN_MS = 8_000L
        const val DISCOVERY_DELAY_MS = 600L
        const val DISCOVERY_RETRY_MS = 1_000L
        const val DISCOVERY_TRIES = 5
        const val SEEK_MS = 60_000L
        const val BACKGROUND_GIVE_UP_MS = 5 * 60_000L
        const val STALE_MS = 10_000L
    }

    data class Found(val address: String, val name: String, val rssi: Int)

    private val handler = Handler(Looper.getMainLooper())
    private val adapter: BluetoothAdapter? =
        (context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter

    @Volatile private var gatt: BluetoothGatt? = null
    private val seen = LinkedHashMap<String, Found>()
    @Volatile private var wanted = ""
    @Volatile private var seeking = false
    @Volatile private var lastBpm = 0
    @Volatile private var lastAt = 0L

    @Volatile override var battery = -1
        private set
    @Volatile override var connected = false
        private set
    @Volatile override var scanning = false
        private set

    override val available: Boolean get() = adapter?.isEnabled == true

    override fun bpm(): Int =
        if (lastBpm > 0 && SystemClock.elapsedRealtime() - lastAt < STALE_MS) lastBpm else 0

    override fun activeAddress(): String = wanted

    @SuppressLint("MissingPermission")
    override fun scan() {
        val scanner = adapter?.bluetoothLeScanner ?: return
        if (scanning) return
        seen.clear()
        scanning = true
        val filter = ScanFilter.Builder().setServiceUuid(ParcelUuid(SERVICE)).build()
        val settings = ScanSettings.Builder()
            .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build()
        try {
            scanner.startScan(listOf(filter), settings, scanCallback)
        } catch (e: SecurityException) {
            Log.w(TAG, "hr: no scan permission (${e.message})")
            scanning = false
            return
        }
        handler.postDelayed({ stopScan() }, SCAN_MS)
    }

    @SuppressLint("MissingPermission")
    override fun stopScan() {
        if (!scanning) return
        scanning = false
        try {
            adapter?.bluetoothLeScanner?.stopScan(scanCallback)
        } catch (_: SecurityException) {}
    }

    private val scanCallback = object : ScanCallback() {
        @SuppressLint("MissingPermission")
        override fun onScanResult(type: Int, result: ScanResult) {
            val dev = result.device ?: return
            val name = try {
                dev.name ?: result.scanRecord?.deviceName ?: "Heart rate strap"
            } catch (_: SecurityException) {
                "Heart rate strap"
            }
            seen[dev.address] = Found(dev.address, name, result.rssi)
        }

        override fun onScanFailed(code: Int) {
            Log.w(TAG, "hr: scan failed ($code)")
            scanning = false
        }
    }

    fun found(): List<Found> = seen.values.sortedByDescending { it.rssi }

    override fun discoveredDevices(): List<HeartRateDevice> =
        found().map { HeartRateDevice(it.address, it.name, it.rssi) }

    @SuppressLint("MissingPermission")
    override fun connect(address: String) {
        if (address.isBlank()) return
        if (address == wanted && (connected || seeking)) return
        disconnect()
        wanted = address
        seek()
    }

    @SuppressLint("MissingPermission")
    private fun seek() {
        val address = wanted
        if (address.isBlank() || seeking) return
        val a = adapter ?: return
        val scanner = a.bluetoothLeScanner ?: return

        val filter = ScanFilter.Builder().setDeviceAddress(address).build()
        val settings = ScanSettings.Builder()
            .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build()
        try {
            scanner.startScan(listOf(filter), settings, seekCallback)
        } catch (_: SecurityException) {
            return
        } catch (_: IllegalArgumentException) {
            return
        }
        seeking = true
        Log.i(TAG, "hr: looking for $address")

        handler.postDelayed({
            if (!seeking) return@postDelayed
            stopSeek()
            if (wanted.isNotBlank() && gatt == null) {
                open(a.getRemoteDevice(wanted), autoConnect = true)
            }
        }, SEEK_MS)
    }

    @SuppressLint("MissingPermission")
    private fun stopSeek() {
        if (!seeking) return
        seeking = false
        try {
            adapter?.bluetoothLeScanner?.stopScan(seekCallback)
        } catch (_: SecurityException) {}
    }

    private val seekCallback = object : ScanCallback() {
        @SuppressLint("MissingPermission")
        override fun onScanResult(type: Int, result: ScanResult) {
            if (!seeking || gatt != null) return
            stopSeek()
            open(result.device, autoConnect = false)
        }

        override fun onScanFailed(code: Int) {
            seeking = false
            handler.postDelayed({
                val a = adapter
                if (wanted.isNotBlank() && gatt == null && a != null) {
                    open(a.getRemoteDevice(wanted), autoConnect = true)
                }
            }, DISCOVERY_RETRY_MS)
        }
    }

    @SuppressLint("MissingPermission")
    private fun open(dev: BluetoothDevice?, autoConnect: Boolean) {
        if (dev == null || wanted.isBlank()) return
        gatt = try {
            dev.connectGatt(context, autoConnect, callback, BluetoothDevice.TRANSPORT_LE)
        } catch (_: SecurityException) {
            null
        }
        if (autoConnect) giveBackgroundUpEventually(gatt)
    }

    @SuppressLint("MissingPermission")
    private fun giveBackgroundUpEventually(g: BluetoothGatt?) {
        if (g == null) return
        handler.postDelayed({
            if (g !== gatt || wanted.isBlank() || connected) return@postDelayed
            try { g.close() } catch (_: SecurityException) {}
            gatt = null
            seek()
        }, BACKGROUND_GIVE_UP_MS)
    }

    @SuppressLint("MissingPermission")
    override fun disconnect() {
        wanted = ""
        stopScan()
        stopSeek()
        try { gatt?.close() } catch (_: SecurityException) {}
        gatt = null
        connected = false
        lastBpm = 0
        battery = -1
        onBpmChanged?.invoke(0)
    }

    @SuppressLint("MissingPermission")
    private fun discover(g: BluetoothGatt, attempt: Int) {
        handler.postDelayed({
            if (g !== gatt) return@postDelayed
            val ok = try { g.discoverServices() } catch (_: SecurityException) { false }
            if (!ok && attempt < DISCOVERY_TRIES) discover(g, attempt + 1)
        }, if (attempt == 1) DISCOVERY_DELAY_MS else DISCOVERY_RETRY_MS)
    }

    private val callback = object : BluetoothGattCallback() {
        @SuppressLint("MissingPermission")
        override fun onConnectionStateChange(g: BluetoothGatt, status: Int, newState: Int) {
            if (g !== gatt) return
            connected = newState == BluetoothProfile.STATE_CONNECTED
            if (connected) {
                discover(g, attempt = 1)
                return
            }
            lastBpm = 0
            onBpmChanged?.invoke(0)
            if (wanted.isBlank()) return
            try { g.close() } catch (_: SecurityException) {}
            gatt = null
            handler.postDelayed({ if (wanted.isNotBlank()) seek() }, DISCOVERY_RETRY_MS)
        }

        @SuppressLint("MissingPermission")
        override fun onServicesDiscovered(g: BluetoothGatt, status: Int) {
            if (status != BluetoothGatt.GATT_SUCCESS) return
            val ch = g.getService(SERVICE)?.getCharacteristic(MEASUREMENT) ?: return
            try {
                g.setCharacteristicNotification(ch, true)
                val d = ch.getDescriptor(CCCD) ?: return
                @Suppress("DEPRECATION")
                d.value = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
                @Suppress("DEPRECATION")
                g.writeDescriptor(d)
            } catch (_: SecurityException) {}
        }

        @SuppressLint("MissingPermission")
        override fun onDescriptorWrite(g: BluetoothGatt, d: BluetoothGattDescriptor, status: Int) {
            if (d.uuid != CCCD || status != BluetoothGatt.GATT_SUCCESS) return
            val ch = g.getService(BATTERY_SERVICE)?.getCharacteristic(BATTERY_LEVEL) ?: return
            try { g.readCharacteristic(ch) } catch (_: SecurityException) {}
        }

        @Deprecated("Deprecated in Java")
        @Suppress("DEPRECATION")
        override fun onCharacteristicChanged(g: BluetoothGatt, ch: BluetoothGattCharacteristic) {
            if (ch.uuid == MEASUREMENT) parse(ch.value)
        }

        override fun onCharacteristicChanged(
            g: BluetoothGatt, ch: BluetoothGattCharacteristic, value: ByteArray
        ) {
            if (ch.uuid == MEASUREMENT) parse(value)
        }

        @Deprecated("Deprecated in Java")
        @Suppress("DEPRECATION")
        override fun onCharacteristicRead(
            g: BluetoothGatt, ch: BluetoothGattCharacteristic, status: Int
        ) {
            if (ch.uuid == BATTERY_LEVEL) battery = ch.value?.firstOrNull()?.toInt() ?: -1
        }
    }

    private fun parse(data: ByteArray?) {
        if (data == null || data.isEmpty()) return
        val wide = (data[0].toInt() and 0x01) != 0
        val bpm = if (wide) {
            if (data.size < 3) return
            (data[1].toInt() and 0xFF) or ((data[2].toInt() and 0xFF) shl 8)
        } else {
            if (data.size < 2) return
            data[1].toInt() and 0xFF
        }
        if (bpm <= 0 || bpm > 250) return
        if (lastBpm == 0) Log.i(TAG, "hr: reading $bpm bpm")
        lastBpm = bpm
        lastAt = SystemClock.elapsedRealtime()
        onBpmChanged?.invoke(bpm)
    }
}
