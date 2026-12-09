package dev.stride.next.engine

import java.util.Locale

/**
 * Pure byte-pipe transport boundary between [TreadmillEngine] and the FitPro control board.
 *
 * Production binds this to USB HID interrupt transfers (`UsbFitProTransport` in `:app`);
 * automated tests bind it to `FakeFitProBoard` or a recorded JSONL trace replayer.
 * Owned exclusively by [TreadmillEngine]'s single poll worker (or single-threaded test driver).
 */
interface FitProTransport {
    val isOpen: Boolean

    /** Send [frame] (<= 64 bytes) and return the reply bytes, or `null` on timeout / I/O error. */
    fun exchange(frame: ByteArray): ByteArray?

    /** Attempt to close and re-open the underlying transport after prolonged USB silence. */
    fun reacquire(): Boolean = false

    /** Release the underlying transport handle. */
    fun close() {}

    companion object {
        const val MAX_FRAME_BYTES = 64
        const val USB_VID = 0x213c
        const val USB_PID = 0x0002

        fun hex(b: ByteArray, len: Int = b.size): String =
            (0 until minOf(len, b.size)).joinToString(" ") { "%02X".format(Locale.US, b[it]) }
    }
}
