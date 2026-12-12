package dev.stride.next.engine

/**
 * Pluggable interpreter for FitPro `KeyObject` (field 7, 14 bytes on `Dev.TREADMILL = 4`).
 *
 * Confirmed on ProForm MP10-ARGON (FitPro sw 83):
 *  - Resting payload: `00 00 FF FF FF FF FF FF FF FF 00 00 00 00`
 *  - Physical STOP (completed press): `01 00 FF [FF|FD|ED] FF FF FF FF FF FF <cnt> 00 <durLo> <durHi>`
 *    where bytes `[0..1]` are `uint16 LE = 0x0001` (STOP) and `[12..13]` are hold duration in ms.
 *  - Physical STOP (held-down edge observed on `S5` 2026-12-12): `00 00 FF ED FF FF FF FF FF FF 00 00 00 00`
 *    where bytes `[2..3]` drop to `0xFF 0xED` before `[0..1]` populates.
 */
fun interface KeyObjectStopDetector {
    /** Return `true` when [curr] vs [prev] represents a physical STOP key press edge. */
    fun isStopPressEdge(prev: ByteArray, curr: ByteArray): Boolean

    /** Passive capture mode: logs all raw byte diffs in [FlightRecorder] without acting on them. */
    object ObserveOnly : KeyObjectStopDetector {
        override fun isStopPressEdge(prev: ByteArray, curr: ByteArray): Boolean = false
    }

    /**
     * Strict rising-edge detector for physical STOP on FitPro sw 83:
     * fires when `[0..1]` (`uint16 LE`) transitions to [stopCode] (`0x0001`),
     * OR when `[2..3]` transitions to the confirmed STOP-held bitmask (`0xFF 0xED`).
     */
    class KeyCodeU16(
        private val stopCode: Int = FITPRO_STOP_KEY_CODE,
    ) : KeyObjectStopDetector {
        override fun isStopPressEdge(prev: ByteArray, curr: ByteArray): Boolean {
            if (curr.size < 2) return false
            val nowCode = u16le(curr)
            val prevCode = if (prev.size >= 2) u16le(prev) else 0
            val codeEdge = nowCode == (stopCode and 0xFFFF) && prevCode != nowCode
            val heldEdge = isStopHeldMask(curr) && !isStopHeldMask(prev)
            return codeEdge || heldEdge
        }

        private fun u16le(b: ByteArray): Int =
            (b[0].toInt() and 0xFF) or ((b[1].toInt() and 0xFF) shl 8)

        private fun isStopHeldMask(b: ByteArray): Boolean =
            b.size >= 4 &&
                (b[2].toInt() and 0xFF) == 0xFF &&
                (b[3].toInt() and 0xFF) == FITPRO_STOP_HELD_BYTE3
    }

    companion object {
        const val FITPRO_STOP_KEY_CODE = 0x0001
        const val FITPRO_STOP_HELD_BYTE3 = 0xED
    }
}
