package dev.stride.next.engine

/**
 * Pluggable interpreter for FitPro `KeyObject` (field 7, 14 bytes on `Dev.TREADMILL = 4`).
 *
 * Confirmed on ProForm MP10-ARGON (FitPro sw 83):
 *  - Resting payload: `00 00 FF FF FF FF FF FF FF FF 00 00 00 00`
 *  - Physical STOP:   `01 00 FF FF FF FF FF FF FF FF 00 00 <durLo> <durHi>`
 *    where bytes `[0..1]` are the `uint16 LE` key code (`0x0001` = STOP) and
 *    bytes `[12..13]` are the `uint16 LE` hold duration in milliseconds.
 */
fun interface KeyObjectStopDetector {
    /** Return `true` when [curr] vs [prev] represents a physical STOP key press edge. */
    fun isStopPressEdge(prev: ByteArray, curr: ByteArray): Boolean

    /** Passive capture mode: logs all raw byte diffs in [FlightRecorder] without acting on them. */
    object ObserveOnly : KeyObjectStopDetector {
        override fun isStopPressEdge(prev: ByteArray, curr: ByteArray): Boolean = false
    }

    /**
     * Strict rising-edge detector on the `uint16 LE` key code at bytes `[0..1]`.
     * Fires only when key code transitions to [stopCode] (`0x0001` = physical STOP),
     * ignoring resting (`0x0000`) and any other physical console key codes.
     */
    class KeyCodeU16(
        private val stopCode: Int = FITPRO_STOP_KEY_CODE,
    ) : KeyObjectStopDetector {
        override fun isStopPressEdge(prev: ByteArray, curr: ByteArray): Boolean {
            if (curr.size < 2) return false
            val nowCode = u16le(curr)
            val prevCode = if (prev.size >= 2) u16le(prev) else 0
            return nowCode == (stopCode and 0xFFFF) && prevCode != nowCode
        }

        private fun u16le(b: ByteArray): Int =
            (b[0].toInt() and 0xFF) or ((b[1].toInt() and 0xFF) shl 8)
    }

    companion object {
        const val FITPRO_STOP_KEY_CODE = 0x0001
    }
}
