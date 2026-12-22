package dev.stride.next

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class HeartRateParseTest {

    @Test
    fun parses8BitAnd16BitBleHeartRateMeasurements() {
        // 8-bit format (flags bit 0 == 0)
        assertEquals(72, HeartRate.parseBpm(byteArrayOf(0x00, 72)))
        assertEquals(185, HeartRate.parseBpm(byteArrayOf(0x06, 185.toByte())))
        assertEquals(250, HeartRate.parseBpm(byteArrayOf(0x00, 250.toByte())))

        // 16-bit little-endian format (flags bit 0 == 1)
        assertEquals(142, HeartRate.parseBpm(byteArrayOf(0x01, 142.toByte(), 0x00)))
        assertEquals(250, HeartRate.parseBpm(byteArrayOf(0x01, 250.toByte(), 0x00)))
    }

    @Test
    fun rejectsOutOfRangeContactLossAndTruncatedPayloads() {
        assertNull(HeartRate.parseBpm(null))
        assertNull(HeartRate.parseBpm(byteArrayOf()))
        assertNull(HeartRate.parseBpm(byteArrayOf(0x00)))             // 8-bit truncated
        assertNull(HeartRate.parseBpm(byteArrayOf(0x01, 100)))        // 16-bit truncated
        assertNull(HeartRate.parseBpm(byteArrayOf(0x00, 0)))          // 0 bpm contact loss
        assertNull(HeartRate.parseBpm(byteArrayOf(0x00, 251.toByte()))) // > 250 bpm
        assertNull(HeartRate.parseBpm(byteArrayOf(0x01, 0x00, 0x01))) // 256 bpm > 250
    }
}
