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
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import dev.stride.next.diag.AppLog
import dev.stride.next.session.HeartRateController
import dev.stride.next.session.HeartRateDevice
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/**
 * Standard BLE Heart Rate Service (`0x180D` / `0x2A37`) strap & watch manager.
 *
 * Hardened for Android 7.0 (API 24, MediaTek BLE stack):
 * - All mutable BLE state is synchronized under [bleLock]; [onBpmChanged] is always
 *   invoked outside [bleLock] to guarantee deadlock-free interaction with SessionCoordinator.
 * - All delayed [Handler] timers are tracked and cancelled cleanly on disconnect/re-entry.
 * - Bonded devices (e.g. Google Fitbit Air, Galaxy Fit3) connect directly via
 *   `autoConnect = true` (resolving rotating private addresses via Android's IRK with 0 scan quota).
 * - [connected] becomes true only once HR notifications are actually subscribed (CCCD ACK)
 *   or delivering BPM, preventing permanent "Connected · 0 bpm" zombie states.
 */
@SuppressLint("MissingPermission")
class HeartRate(
    context: Context,
    var onBpmChanged: ((String, Int) -> Unit)? = null,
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
        const val SUBSCRIBE_TRIES = 2
        const val SEEK_MS = 3_000L
        const val HANDSHAKE_TIMEOUT_MS = 15_000L
        const val BACKGROUND_GIVE_UP_MS = 5 * 60_000L
        const val STALE_MS = 10_000L
        private val BACKOFF_MS = longArrayOf(1_000L, 2_000L, 4_000L, 8_000L, 15_000L, 30_000L)

        internal fun parseBpm(data: ByteArray?): Int? {
            if (data == null || data.isEmpty()) return null
            val wide = (data[0].toInt() and 0x01) != 0
            val bpm = if (wide) {
                if (data.size < 3) return null
                (data[1].toInt() and 0xFF) or ((data[2].toInt() and 0xFF) shl 8)
            } else {
                if (data.size < 2) return null
                data[1].toInt() and 0xFF
            }
            return if (bpm in 1..250) bpm else null
        }
    }

    private data class Found(val address: String, val name: String, val rssi: Int, val advertisesHr: Boolean = false)

    private val appContext: Context = context.applicationContext
    private val bleLock = Any()
    private val handler = Handler(Looper.getMainLooper())
    private val adapter: BluetoothAdapter? =
        (appContext.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter

    private val seen = ConcurrentHashMap<String, Found>()

    @Volatile private var gatt: BluetoothGatt? = null
    @Volatile private var wanted = ""
    @Volatile private var seeking = false
    @Volatile private var lastBpm = 0
    @Volatile private var lastAt = 0L

    private var retryCount = 0
    private var subscribeRetries = 0

    private var scanTimeoutRunnable: Runnable? = null
    private var seekTimeoutRunnable: Runnable? = null
    private var bgGiveUpRunnable: Runnable? = null
    private var handshakeTimeoutRunnable: Runnable? = null
    private var retryRunnable: Runnable? = null
    private var discoverRunnable: Runnable? = null

    @Volatile override var battery = -1
        private set
    @Volatile override var connected = false
        private set
    @Volatile override var scanning = false
        private set

    override val available: Boolean get() = adapter?.isEnabled == true

    private val btStateReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action != BluetoothAdapter.ACTION_STATE_CHANGED) return
            when (intent.getIntExtra(BluetoothAdapter.EXTRA_STATE, BluetoothAdapter.ERROR)) {
                BluetoothAdapter.STATE_TURNING_OFF, BluetoothAdapter.STATE_OFF -> {
                    AppLog.w("BLE", "Bluetooth adapter turned OFF (wanted=$wanted, wasConnected=$connected)")
                    val notifyZero: Boolean
                    synchronized(bleLock) {
                        cancelRunnable(retryRunnable)
                        retryRunnable = null
                        stopScanLocked(resumeSeek = false)
                        stopSeekLocked()
                        closeGattLocked()
                        notifyZero = lastBpm > 0 || connected
                        connected = false
                        lastAt = 0L
                        lastBpm = 0
                        battery = -1
                        retryCount = 0
                        subscribeRetries = 0
                    }
                    if (notifyZero) onBpmChanged?.invoke("", 0)
                }
                BluetoothAdapter.STATE_ON -> {
                    AppLog.i("BLE", "Bluetooth adapter turned ON (wanted=$wanted)")
                    synchronized(bleLock) {
                        if (wanted.isNotBlank() && gatt == null && !seeking && !scanning && retryRunnable == null) {
                            retryCount = 0
                            seekLocked()
                        }
                    }
                }
            }
        }
    }

    init {
        val filter = IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED)
        try {
            if (Build.VERSION.SDK_INT >= 33) {
                appContext.registerReceiver(btStateReceiver, filter, Context.RECEIVER_EXPORTED)
            } else {
                @Suppress("UnspecifiedRegisterReceiverFlag")
                appContext.registerReceiver(btStateReceiver, filter)
            }
        } catch (e: Exception) {
            Log.w(TAG, "hr: failed to register Bluetooth state receiver (${e.message})")
        }
    }

    override fun bpm(): Int =
        if (lastBpm > 0 && SystemClock.elapsedRealtime() - lastAt < STALE_MS) lastBpm else 0

    override fun activeAddress(): String = wanted

    override fun scan() {
        synchronized(bleLock) {
            val a = adapter ?: return
            if (!a.isEnabled) return
            val scanner = a.bluetoothLeScanner ?: return
            if (scanning) return

            // Avoid running two concurrent LOW_LATENCY scans on Android 7.0
            stopSeekLocked()
            cancelRunnable(retryRunnable)
            retryRunnable = null
            if (!connected && gatt != null) {
                closeGattLocked()
            }

            seen.clear()
            // Include already-bonded BLE/dual Bluetooth devices (skip Classic-only audio/HID)
            try {
                a.bondedDevices?.forEach { dev ->
                    if (dev.type == BluetoothDevice.DEVICE_TYPE_CLASSIC) return@forEach
                    val bName = dev.name?.trim()
                    if (!bName.isNullOrEmpty()) {
                        seen[dev.address] = Found(dev.address, bName, -50, false)
                    }
                }
            } catch (_: Exception) {}

            scanning = true
            val settings = ScanSettings.Builder()
                .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build()
            try {
                scanner.startScan(emptyList(), settings, scanCallback)
                AppLog.i("BLE", "scan started (bondedSeed=${seen.size}, wanted=$wanted)")
            } catch (e: Exception) {
                Log.w(TAG, "hr: startScan failed (${e.message})")
                AppLog.w("BLE", "startScan failed: ${e.message}")
                scanning = false
                resumeSeekIfNeededLocked()
                return
            }
            cancelRunnable(scanTimeoutRunnable)
            val r = Runnable { stopScan() }
            scanTimeoutRunnable = r
            handler.postDelayed(r, SCAN_MS)
        }
    }

    override fun stopScan() {
        synchronized(bleLock) {
            stopScanLocked(resumeSeek = true)
        }
    }

    private fun stopScanLocked(resumeSeek: Boolean = false) {
        cancelRunnable(scanTimeoutRunnable)
        scanTimeoutRunnable = null
        if (scanning) {
            scanning = false
            try {
                adapter?.bluetoothLeScanner?.stopScan(scanCallback)
            } catch (_: Exception) {}
            AppLog.i("BLE", "scan stopped (found=${seen.size}, resumeSeek=$resumeSeek)")
        }
        if (resumeSeek) resumeSeekIfNeededLocked()
    }

    private fun resumeSeekIfNeededLocked() {
        if (wanted.isNotBlank() && gatt == null && !seeking && retryRunnable == null) {
            seekLocked()
        }
    }

    private val scanCallback = object : ScanCallback() {
        override fun onScanResult(type: Int, result: ScanResult) {
            val dev = result.device ?: return
            val hasHrUuid = result.scanRecord?.serviceUuids?.any { it.uuid == SERVICE } == true
            val rawName = try {
                dev.name ?: result.scanRecord?.deviceName
            } catch (_: Exception) {
                null
            }?.trim()
            if (rawName.isNullOrEmpty() && !hasHrUuid) return
            val prev = seen[dev.address]
            val label = rawName?.takeIf { it.isNotEmpty() }
                ?: prev?.name?.takeIf { it.isNotEmpty() }
                ?: "Heart rate strap"
            val mergedHr = hasHrUuid || (prev?.advertisesHr == true)
            seen[dev.address] = Found(dev.address, label, result.rssi, mergedHr)
        }

        override fun onScanFailed(code: Int) {
            Log.w(TAG, "hr: scan failed ($code)")
            AppLog.w("BLE", "scan failed (code=$code)")
            synchronized(bleLock) {
                cancelRunnable(scanTimeoutRunnable)
                scanTimeoutRunnable = null
                scanning = false
                resumeSeekIfNeededLocked()
            }
        }
    }

    override fun discoveredDevices(): List<HeartRateDevice> = seen.values
        .sortedWith(compareByDescending<Found> { it.advertisesHr }.thenByDescending { it.rssi })
        .take(25)
        .map { HeartRateDevice(it.address, it.name, it.rssi) }

    private fun findBonded(address: String): BluetoothDevice? = try {
        adapter?.bondedDevices?.firstOrNull {
            it.type != BluetoothDevice.DEVICE_TYPE_CLASSIC &&
                it.address.equals(address, ignoreCase = true)
        }
    } catch (_: Exception) {
        null
    }

    private fun safeRemoteDevice(a: BluetoothAdapter, address: String): BluetoothDevice? {
        val clean = address.trim().uppercase()
        if (!BluetoothAdapter.checkBluetoothAddress(clean)) {
            Log.w(TAG, "hr: invalid BLE address '$address'")
            return null
        }
        return try {
            a.getRemoteDevice(clean)
        } catch (e: Exception) {
            Log.w(TAG, "hr: getRemoteDevice failed for $clean (${e.message})")
            null
        }
    }

    override fun connect(address: String) {
        if (address.isBlank()) return
        val notifyZero: Boolean
        synchronized(bleLock) {
            if (address.equals(wanted, ignoreCase = true) &&
                (connected || seeking || scanning || gatt != null || retryRunnable != null)
            ) {
                return
            }
            notifyZero = lastBpm > 0
            disconnectLocked()
            wanted = address.trim().uppercase()
            retryCount = 0
            seekLocked()
        }
        if (notifyZero) onBpmChanged?.invoke("", 0)
    }

    private fun seekLocked() {
        val address = wanted
        if (address.isBlank() || seeking || scanning || gatt != null) return
        val a = adapter ?: return
        if (!a.isEnabled) return

        // Bonded devices (e.g. Google Fitbit Air, Galaxy Fit3) already have their IRK /
        // address type cached by Android's BLE stack, so connectGatt(autoConnect = true)
        // resolves rotating private addresses (RPA) directly without wasting a 3s scan or
        // Android 7.0's 5-scans/30s quota.
        val bonded = findBonded(address)
        if (bonded != null) {
            Log.i(TAG, "hr: bonded device $address -> opening autoConnect directly")
            AppLog.i("BLE", "bonded $address (${bonded.name.orEmpty()}) -> autoConnect=true")
            openLocked(bonded, autoConnect = true)
            return
        }

        val scanner = a.bluetoothLeScanner
        if (scanner == null) {
            openLocked(safeRemoteDevice(a, address), autoConnect = true)
            return
        }

        val settings = ScanSettings.Builder()
            .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build()
        try {
            scanner.startScan(emptyList(), settings, seekCallback)
        } catch (_: Exception) {
            openLocked(safeRemoteDevice(a, address), autoConnect = true)
            return
        }
        seeking = true
        Log.i(TAG, "hr: looking for $address")
        AppLog.i("BLE", "seeking $address (3s scan)")

        cancelRunnable(seekTimeoutRunnable)
        val r = Runnable {
            synchronized(bleLock) {
                if (!seeking) return@Runnable
                stopSeekLocked()
                if (wanted.isNotBlank() && gatt == null && a.isEnabled) {
                    openLocked(safeRemoteDevice(a, wanted), autoConnect = true)
                }
            }
        }
        seekTimeoutRunnable = r
        handler.postDelayed(r, SEEK_MS)
    }

    private fun stopSeekLocked() {
        cancelRunnable(seekTimeoutRunnable)
        seekTimeoutRunnable = null
        if (!seeking) return
        seeking = false
        try {
            adapter?.bluetoothLeScanner?.stopScan(seekCallback)
        } catch (_: Exception) {}
    }

    private val seekCallback = object : ScanCallback() {
        override fun onScanResult(type: Int, result: ScanResult) {
            val dev = result.device ?: return
            synchronized(bleLock) {
                if (!seeking || gatt != null) return
                if (!dev.address.equals(wanted, ignoreCase = true)) return
                stopSeekLocked()
                openLocked(dev, autoConnect = false)
            }
        }

        override fun onScanFailed(code: Int) {
            Log.w(TAG, "hr: seek scan failed ($code)")
            AppLog.w("BLE", "seek scan failed (code=$code)")
            synchronized(bleLock) {
                cancelRunnable(seekTimeoutRunnable)
                seekTimeoutRunnable = null
                seeking = false
                scheduleRetryLocked(fallbackAutoConnect = true)
            }
        }
    }

    private fun openLocked(dev: BluetoothDevice?, autoConnect: Boolean) {
        if (dev == null || wanted.isBlank()) return
        closeGattLocked()
        Log.i(TAG, "hr: open ${dev.address} (autoConnect=$autoConnect)")
        AppLog.i("BLE", "open ${dev.address} (autoConnect=$autoConnect)")
        subscribeRetries = 0
        val newGatt = try {
            dev.connectGatt(appContext, autoConnect, callback, BluetoothDevice.TRANSPORT_LE)
        } catch (e: Exception) {
            Log.w(TAG, "hr: connectGatt failed (${e.message})")
            AppLog.w("BLE", "connectGatt failed for ${dev.address}: ${e.message}")
            null
        }
        gatt = newGatt
        if (newGatt == null) {
            scheduleRetryLocked(fallbackAutoConnect = false)
            return
        }
        if (autoConnect) {
            giveBackgroundUpEventuallyLocked(newGatt)
        } else {
            armHandshakeWatchdogLocked(newGatt)
        }
    }

    private fun armHandshakeWatchdogLocked(g: BluetoothGatt) {
        cancelRunnable(handshakeTimeoutRunnable)
        val r = Runnable {
            val notifyZero: Boolean
            synchronized(bleLock) {
                if (g !== gatt || wanted.isBlank() || connected) return@Runnable
                Log.w(TAG, "hr: handshake timed out for ${g.device?.address}, reconnecting")
                AppLog.w("BLE", "handshake timeout for ${g.device?.address}, reconnecting")
                notifyZero = lastBpm > 0
                failAndReconnectLocked(g)
            }
            if (notifyZero) onBpmChanged?.invoke("", 0)
        }
        handshakeTimeoutRunnable = r
        handler.postDelayed(r, HANDSHAKE_TIMEOUT_MS)
    }

    private fun giveBackgroundUpEventuallyLocked(g: BluetoothGatt) {
        cancelRunnable(bgGiveUpRunnable)
        val r = Runnable {
            synchronized(bleLock) {
                if (g !== gatt || wanted.isBlank() || connected) return@Runnable
                Log.i(TAG, "hr: background connection timed out, retrying")
                AppLog.i("BLE", "background autoConnect timed out for $wanted, retrying")
                closeGattLocked()
                seekLocked()
            }
        }
        bgGiveUpRunnable = r
        handler.postDelayed(r, BACKGROUND_GIVE_UP_MS)
    }

    private fun closeGattLocked() {
        cancelRunnable(bgGiveUpRunnable)
        bgGiveUpRunnable = null
        cancelRunnable(handshakeTimeoutRunnable)
        handshakeTimeoutRunnable = null
        cancelRunnable(discoverRunnable)
        discoverRunnable = null
        val old = gatt
        gatt = null
        if (old != null) {
            try { old.disconnect() } catch (_: Exception) {}
            try { old.close() } catch (_: Exception) {}
        }
    }

    private fun scheduleRetryLocked(fallbackAutoConnect: Boolean) {
        val bt = adapter ?: return
        if (wanted.isBlank() || !bt.isEnabled) return
        cancelRunnable(retryRunnable)
        val delay = BACKOFF_MS[retryCount.coerceIn(0, BACKOFF_MS.lastIndex)]
        retryCount = (retryCount + 1).coerceAtMost(BACKOFF_MS.lastIndex)
        val r = Runnable {
            synchronized(bleLock) {
                retryRunnable = null
                if (wanted.isBlank() || gatt != null || scanning || !bt.isEnabled) return@Runnable
                if (fallbackAutoConnect) {
                    openLocked(safeRemoteDevice(bt, wanted), autoConnect = true)
                } else {
                    seekLocked()
                }
            }
        }
        retryRunnable = r
        handler.postDelayed(r, delay)
    }

    override fun disconnect() {
        synchronized(bleLock) {
            disconnectLocked()
        }
        onBpmChanged?.invoke("", 0)
    }

    private fun disconnectLocked() {
        wanted = ""
        retryCount = 0
        subscribeRetries = 0
        cancelRunnable(retryRunnable)
        retryRunnable = null
        stopScanLocked(resumeSeek = false)
        stopSeekLocked()
        closeGattLocked()
        connected = false
        lastAt = 0L
        lastBpm = 0
        battery = -1
    }

    private fun discoverLocked(g: BluetoothGatt, attempt: Int) {
        cancelRunnable(discoverRunnable)
        val delay = if (attempt == 1) DISCOVERY_DELAY_MS else DISCOVERY_RETRY_MS
        val r = Runnable {
            var notifyZero = false
            synchronized(bleLock) {
                if (g !== gatt) return@Runnable
                val ok = try { g.discoverServices() } catch (_: Exception) { false }
                if (!ok) {
                    if (attempt < DISCOVERY_TRIES) {
                        discoverLocked(g, attempt + 1)
                    } else {
                        Log.w(TAG, "hr: discoverServices refused $attempt times, reconnecting")
                        notifyZero = true
                        failAndReconnectLocked(g)
                    }
                }
            }
            if (notifyZero) onBpmChanged?.invoke("", 0)
        }
        discoverRunnable = r
        handler.postDelayed(r, delay)
    }

    private fun failAndReconnectLocked(g: BluetoothGatt) {
        if (g !== gatt) return
        connected = false
        lastAt = 0L
        lastBpm = 0
        battery = -1
        closeGattLocked()
        scheduleRetryLocked(fallbackAutoConnect = false)
    }

    private fun cancelRunnable(r: Runnable?) {
        if (r != null) handler.removeCallbacks(r)
    }

    private val callback = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(g: BluetoothGatt, status: Int, newState: Int) {
            synchronized(bleLock) {
                if (g !== gatt) {
                    try { g.disconnect() } catch (_: Exception) {}
                    try { g.close() } catch (_: Exception) {}
                    return
                }
                val linkUp = newState == BluetoothProfile.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS
                val stateMsg = "${if (linkUp) "link up" else "disconnected"} ${g.device?.address} (state=$newState, status=$status)"
                Log.i(TAG, "hr: $stateMsg")
                if (linkUp) AppLog.i("BLE", stateMsg) else AppLog.w("BLE", stateMsg)
                if (linkUp) {
                    subscribeRetries = 0
                    armHandshakeWatchdogLocked(g)
                    discoverLocked(g, attempt = 1)
                    return
                }
                connected = false
                lastAt = 0L
                lastBpm = 0
                battery = -1
                closeGattLocked()
                if (wanted.isNotBlank()) {
                    scheduleRetryLocked(fallbackAutoConnect = false)
                }
            }
            onBpmChanged?.invoke("", 0)
        }

        override fun onServicesDiscovered(g: BluetoothGatt, status: Int) {
            var notifyZero = false
            synchronized(bleLock) {
                if (g !== gatt) return
                if (status != BluetoothGatt.GATT_SUCCESS) {
                    Log.w(TAG, "hr: onServicesDiscovered failed status=$status for ${g.device?.address}")
                    AppLog.w("BLE", "onServicesDiscovered failed status=$status for ${g.device?.address}")
                    notifyZero = retrySubscribeOrReconnectLocked(g)
                    return@synchronized
                }
                val uuids = g.services.map { it.uuid.toString().substring(0, 8) }
                val hrSvc = g.getService(SERVICE)
                Log.i(TAG, "hr: services for ${g.device?.address} (${uuids.size}): $uuids | has0x180D=${hrSvc != null}")
                AppLog.i("BLE", "services ${g.device?.address} (${uuids.size}) has0x180D=${hrSvc != null}")
                val ch = hrSvc?.getCharacteristic(MEASUREMENT)
                if (ch == null) {
                    Log.w(TAG, "hr: NO 0x180D/0x2A37 heart rate characteristic on ${g.device?.address}")
                    AppLog.w("BLE", "NO 0x180D/0x2A37 characteristic on ${g.device?.address}")
                    notifyZero = retrySubscribeOrReconnectLocked(g)
                    return@synchronized
                }
                try {
                    g.setCharacteristicNotification(ch, true)
                    val d = ch.getDescriptor(CCCD)
                    if (d == null) {
                        Log.w(TAG, "hr: NO CCCD 0x2902 descriptor on ${g.device?.address}")
                        notifyZero = retrySubscribeOrReconnectLocked(g)
                        return@synchronized
                    }
                    @Suppress("DEPRECATION")
                    d.value = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
                    @Suppress("DEPRECATION")
                    val wrote = g.writeDescriptor(d)
                    Log.i(TAG, "hr: subscribing 0x2A37 on ${g.device?.address} (writeDescriptor=$wrote)")
                    if (!wrote) {
                        notifyZero = retrySubscribeOrReconnectLocked(g)
                    }
                } catch (e: Exception) {
                    Log.w(TAG, "hr: subscribe failed (${e.message})")
                    notifyZero = retrySubscribeOrReconnectLocked(g)
                }
            }
            if (notifyZero) onBpmChanged?.invoke("", 0)
        }

        private fun retrySubscribeOrReconnectLocked(g: BluetoothGatt): Boolean {
            if (subscribeRetries < SUBSCRIBE_TRIES) {
                subscribeRetries++
                discoverLocked(g, attempt = 2)
                return false
            }
            failAndReconnectLocked(g)
            return true
        }

        override fun onDescriptorWrite(g: BluetoothGatt, d: BluetoothGattDescriptor, status: Int) {
            var notifyZero = false
            synchronized(bleLock) {
                if (g !== gatt || d.uuid != CCCD) return
                if (status != BluetoothGatt.GATT_SUCCESS) {
                    Log.w(TAG, "hr: CCCD write failed status=$status on ${g.device?.address}")
                    AppLog.w("BLE", "CCCD write failed status=$status on ${g.device?.address}")
                    notifyZero = retrySubscribeOrReconnectLocked(g)
                    return@synchronized
                }
                markConnectedLocked()
                Log.i(TAG, "hr: connected & subscribed 0x2A37 on ${g.device?.address}")
                AppLog.i("BLE", "connected & subscribed 0x2A37 on ${g.device?.address}")
                val ch = g.getService(BATTERY_SERVICE)?.getCharacteristic(BATTERY_LEVEL) ?: return
                try { g.readCharacteristic(ch) } catch (_: Exception) {}
            }
            if (notifyZero) onBpmChanged?.invoke("", 0)
        }

        @Deprecated("Deprecated in Java")
        @Suppress("DEPRECATION")
        override fun onCharacteristicChanged(g: BluetoothGatt, ch: BluetoothGattCharacteristic) {
            if (ch.uuid == MEASUREMENT) handleMeasurement(g, ch.value)
        }

        override fun onCharacteristicChanged(
            g: BluetoothGatt, ch: BluetoothGattCharacteristic, value: ByteArray
        ) {
            if (ch.uuid == MEASUREMENT) handleMeasurement(g, value)
        }

        @Deprecated("Deprecated in Java")
        @Suppress("DEPRECATION")
        override fun onCharacteristicRead(
            g: BluetoothGatt, ch: BluetoothGattCharacteristic, status: Int
        ) {
            handleBatteryRead(g, ch, ch.value, status)
        }

        override fun onCharacteristicRead(
            g: BluetoothGatt, ch: BluetoothGattCharacteristic, value: ByteArray, status: Int
        ) {
            handleBatteryRead(g, ch, value, status)
        }
    }

    private fun markConnectedLocked() {
        connected = true
        retryCount = 0
        subscribeRetries = 0
        cancelRunnable(bgGiveUpRunnable)
        bgGiveUpRunnable = null
        cancelRunnable(handshakeTimeoutRunnable)
        handshakeTimeoutRunnable = null
    }

    private fun handleBatteryRead(
        g: BluetoothGatt,
        ch: BluetoothGattCharacteristic,
        value: ByteArray?,
        status: Int,
    ) {
        if (ch.uuid != BATTERY_LEVEL || status != BluetoothGatt.GATT_SUCCESS) return
        val raw = value?.firstOrNull() ?: return
        synchronized(bleLock) {
            if (g !== gatt) return
            battery = (raw.toInt() and 0xFF).coerceIn(0, 100)
        }
    }

    private fun handleMeasurement(g: BluetoothGatt, data: ByteArray?) {
        val bpm = parseBpm(data) ?: return
        val sourceAddr: String
        synchronized(bleLock) {
            if (g !== gatt) return
            if (!connected) {
                markConnectedLocked()
            }
            if (lastBpm == 0) {
                Log.i(TAG, "hr: reading $bpm bpm")
                AppLog.i("BLE", "first HR reading ${bpm} bpm from ${g.device?.address}")
            }
            lastAt = SystemClock.elapsedRealtime()
            lastBpm = bpm
            sourceAddr = g.device?.address.orEmpty()
        }
        onBpmChanged?.invoke(sourceAddr, bpm)
    }
}
