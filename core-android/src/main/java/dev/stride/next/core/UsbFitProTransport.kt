package dev.stride.next.core

import android.content.Context
import android.hardware.usb.UsbConstants
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbDeviceConnection
import android.hardware.usb.UsbEndpoint
import android.hardware.usb.UsbInterface
import android.hardware.usb.UsbManager
import android.util.Log
import dev.stride.next.engine.FitProTransport
import kotlin.concurrent.thread

/**
 * Android USB HID interrupt implementation of [FitProTransport].
 *
 * Strictly `internal` to `:core-android` so UI layers (`:app`) can never instantiate
 * a raw USB transport or bypass [TreadmillBox] lifecycle and safety rules.
 */
internal class UsbFitProTransport(private val context: Context) : FitProTransport {

    companion object {
        const val TAG = CORE_TAG
        const val VID = FitProTransport.USB_VID
        const val PID = FitProTransport.USB_PID
        private const val READ_TIMEOUT_MS = 1000
        private const val WRITE_TIMEOUT_MS = 200
    }

    @Volatile private var connection: UsbDeviceConnection? = null
    @Volatile private var iface: UsbInterface? = null
    @Volatile private var epIn: UsbEndpoint? = null
    @Volatile private var epOut: UsbEndpoint? = null
    @Volatile private var discovering = false
    @Volatile private var waitThread: Thread? = null

    override val isOpen: Boolean get() = connection != null

    fun findDevice(): UsbDevice? {
        val manager = context.getSystemService(Context.USB_SERVICE) as UsbManager
        return manager.deviceList.values.firstOrNull { it.vendorId == VID && it.productId == PID }
    }

    fun hasPermission(device: UsbDevice): Boolean {
        val manager = context.getSystemService(Context.USB_SERVICE) as UsbManager
        return manager.hasPermission(device)
    }

    private val ioLock = Any()

    fun startDiscovery(
        onReady: (UsbDevice) -> Unit,
        onNeedPermission: (UsbDevice) -> Unit,
    ) {
        synchronized(ioLock) {
            if (discovering || connection != null) return
            discovering = true
            waitThread = thread(name = "usb-wait") {
                var announced = false
                while (discovering && !isOpen) {
                    val device = findDevice()
                    if (device == null) {
                        if (!announced) {
                            Log.e(TAG, "control board not on the USB bus — waiting")
                            announced = true
                        }
                        try {
                            Thread.sleep(3000)
                        } catch (_: InterruptedException) {
                            return@thread
                        }
                        continue
                    }
                    discovering = false
                    if (hasPermission(device)) {
                        onReady(device)
                    } else {
                        onNeedPermission(device)
                    }
                    return@thread
                }
            }
        }
    }

    fun stopDiscovery() {
        synchronized(ioLock) {
            discovering = false
            waitThread?.interrupt()
            waitThread = null
        }
    }

    private fun closeConnectionLocked() {
        val conn = connection
        val claimed = iface
        connection = null
        iface = null
        epIn = null
        epOut = null
        try {
            if (claimed != null) conn?.releaseInterface(claimed)
        } catch (_: Throwable) {}
        try {
            conn?.close()
        } catch (_: Throwable) {}
    }

    fun open(device: UsbDevice): String? = synchronized(ioLock) {
        closeConnectionLocked()
        val manager = context.getSystemService(Context.USB_SERVICE) as UsbManager
        val conn = manager.openDevice(device) ?: return@synchronized "openDevice() null — another app holds it"

        for (i in 0 until device.interfaceCount) {
            val candidate = device.getInterface(i)
            var inEp: UsbEndpoint? = null
            var outEp: UsbEndpoint? = null
            for (e in 0 until candidate.endpointCount) {
                val ep = candidate.getEndpoint(e)
                if (ep.type != UsbConstants.USB_ENDPOINT_XFER_INT) continue
                if (ep.direction == UsbConstants.USB_DIR_IN) inEp = ep else outEp = ep
            }
            if (inEp != null && outEp != null) {
                if (!conn.claimInterface(candidate, true)) {
                    conn.close()
                    return@synchronized "claimInterface() failed"
                }
                iface = candidate
                epIn = inEp
                epOut = outEp
                connection = conn
                return@synchronized null
            }
        }
        conn.close()
        "no interrupt IN+OUT pair found"
    }

    override fun reacquire(): Boolean = synchronized(ioLock) {
        val device = findDevice() ?: return@synchronized false
        if (!hasPermission(device)) return@synchronized false
        closeConnectionLocked()
        open(device) == null
    }

    override fun close() = synchronized(ioLock) {
        discovering = false
        waitThread?.interrupt()
        waitThread = null
        closeConnectionLocked()
    }

    override fun exchange(frame: ByteArray): ByteArray? {
        val (conn, out, inn) = synchronized(ioLock) {
            val c = connection ?: return null
            val o = epOut ?: return null
            val i = epIn ?: return null
            Triple(c, o, i)
        }

        val sent = conn.bulkTransfer(out, frame, frame.size, WRITE_TIMEOUT_MS)
        if (sent < 0) {
            Log.w(TAG, "write failed: ${FitProTransport.hex(frame)}")
            return null
        }

        val buf = ByteArray(FitProTransport.MAX_FRAME_BYTES)
        val n = conn.bulkTransfer(inn, buf, buf.size, READ_TIMEOUT_MS)
        if (n <= 0) return null
        return buf.copyOf(n)
    }
}
