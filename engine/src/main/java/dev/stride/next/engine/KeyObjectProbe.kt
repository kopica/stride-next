package dev.stride.next.engine

/**
 * Pluggable interpreter for FitPro `KeyObject` (field 7, typically 14 bytes).
 *
 * Kept passive ([ObserveOnly]) by default on real hardware until the exact STOP byte/bit
 * signature of FitPro sw 83 is captured via [FlightRecorder]'s `PROBE` events, preventing
 * any risk of a rolling counter byte or fan/speed key falsely aborting a start countdown.
 */
fun interface KeyObjectStopDetector {
    /** Return `true` when [curr] vs [prev] represents a physical STOP key press edge. */
    fun isStopPressEdge(prev: ByteArray, curr: ByteArray): Boolean

    /** Default safe mode: captures all raw byte diffs in [FlightRecorder] without acting on them. */
    object ObserveOnly : KeyObjectStopDetector {
        override fun isStopPressEdge(prev: ByteArray, curr: ByteArray): Boolean = false
    }

    /**
     * Pattern-based detector once the hardware byte offset & code for physical STOP are known
     * (and used in automated JUnit simulation of physical STOP during `IDLE` start countdown).
     */
    class ByteMatch(
        private val offset: Int,
        private val stopCode: Int,
    ) : KeyObjectStopDetector {
        override fun isStopPressEdge(prev: ByteArray, curr: ByteArray): Boolean {
            if (offset < 0 || offset >= curr.size) return false
            val now = curr[offset].toInt() and 0xFF
            val was = if (offset < prev.size) (prev[offset].toInt() and 0xFF) else 0
            return now == (stopCode and 0xFF) && was != now
        }
    }
}
