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

    fun startDiscovery(
        onReady: (UsbDevice) -> Unit,
        onNeedPermission: (UsbDevice) -> Unit,
    ) {
        if (discovering || isOpen) return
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

    fun stopDiscovery() {
        discovering = false
        waitThread?.interrupt()
        waitThread = null
    }

    fun open(device: UsbDevice): String? {
        val manager = context.getSystemService(Context.USB_SERVICE) as UsbManager
        val conn = manager.openDevice(device) ?: return "openDevice() null — another app holds it"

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
                    return "claimInterface() failed"
                }
                iface = candidate
                epIn = inEp
                epOut = outEp
                connection = conn
                return null
            }
        }
        conn.close()
        return "no interrupt IN+OUT pair found"
    }

    override fun reacquire(): Boolean {
        val device = findDevice() ?: return false
        if (!hasPermission(device)) return false
        close()
        return open(device) == null
    }

    override fun close() {
        stopDiscovery()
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

    override fun exchange(frame: ByteArray): ByteArray? {
        val conn = connection ?: return null
        val out = epOut ?: return null
        val inn = epIn ?: return null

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
