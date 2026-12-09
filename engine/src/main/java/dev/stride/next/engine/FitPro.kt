package dev.stride.next.engine

import java.util.Locale

/**
 * FitPro protocol — the ICON / ProForm / NordicTrack control board ("brainboard").
 * Sealed `internal` inside `:engine`: pure binary framing, encoding, decoding,
 * raw field probing (`KeyObject`), and `VerifySecurity` hash calculation with
 * zero Android or UI dependencies.
 */
internal object FitPro {

    const val MAX_MSG = FitProTransport.MAX_FRAME_BYTES
    const val KEY_OBJECT_FIELD_ID = 7
    const val START_REQUESTED_FIELD_ID = 96

    object Cmd {
        const val NONE = 0
        const val PORTAL_DEV_LISTEN = 1
        const val READ_WRITE_DATA = 2
        const val TEST = 3
        const val CONNECT = 4
        const val DISCONNECT = 5
        const val CALIBRATE = 6
        const val UPDATE = 9
        const val ENTER_BOOTLOADER = 56
        const val SET_TESTING_KEY = 112
        const val SET_TESTING_TACH = 113
        const val SUPPORTED_DEVICES = 128
        const val DEVICE_INFO = 129
        const val SYSTEM_INFO = 130
        const val VERSION_INFO = 132
        const val VERIFY_SECURITY = 144
        const val SPEED_GRADE_LIMIT = 146
    }

    object Dev {
        const val MAIN: Byte = 2
        const val TREADMILL: Byte = 4
        const val SPEED: Byte = 65
        const val GRADE: Byte = 66
        const val KEY_PRESS: Byte = 71
        const val SAFETY: Byte = 75
    }

    object Status {
        const val DEV_NOT_SUPPORTED = 0
        const val CMD_NOT_SUPPORTED = 1
        const val DONE = 2
        const val IN_PROGRESS = 3
        const val FAILED = 4
        const val SECURITY_BLOCK = 8

        fun name(v: Int) = when (v) {
            DEV_NOT_SUPPORTED -> "devNotSupported"
            CMD_NOT_SUPPORTED -> "cmdNotSupported"
            DONE -> "done"
            IN_PROGRESS -> "inProgress"
            FAILED -> "failed"
            SECURITY_BLOCK -> "securityBlock"
            5 -> "timeLeft"
            7 -> "unknownFailure"
            9 -> "commFailed"
            else -> "status$v"
        }
    }

    object Mode {
        const val UNKNOWN = 0
        const val IDLE = 1
        const val RUNNING = 2
        const val PAUSE = 3
        const val RESULTS = 4
        const val DEBUG = 5
        const val LOG = 6
        const val MAINTENANCE = 7
        const val DMK = 8
        const val DEMO = 9
        const val WARM_UP = 10
        const val COOL_DOWN = 11
        const val SLEEP = 12
        const val RESUME = 13
        const val LOCKED = 14
        const val PAUSE_OVERRIDE = 20

        fun name(v: Int) = when (v) {
            UNKNOWN -> "unknown"
            IDLE -> "idle"
            RUNNING -> "running"
            PAUSE -> "pause"
            RESULTS -> "results"
            DEBUG -> "debug"
            LOG -> "log"
            MAINTENANCE -> "maintenance"
            DMK -> "safetyKeyOut"
            DEMO -> "demo"
            WARM_UP -> "warmup"
            COOL_DOWN -> "cooldown"
            SLEEP -> "sleep"
            RESUME -> "resume"
            LOCKED -> "locked"
            PAUSE_OVERRIDE -> "pauseOverride"
            else -> "mode$v"
        }
    }

    enum class Field(
        val id: Int,
        val size: Int,
        val scale: Double = 1.0,
        val signed: Boolean = false,
        val writable: Boolean = false,
    ) {
        KPH(0, 2, 0.01, false, true),
        GRADE(1, 2, 0.01, true, true),
        RPM(5, 2, 1.0, false, false),
        DISTANCE(6, 4, 1.0, false, false),
        FAN_SPEED(8, 1, 1.0, false, true),
        PULSE(10, 4, 1.0, false, false),
        WORKOUT_MODE(12, 1, 1.0, false, true),
        CALORIES(13, 4, 1024.0 / 100_000_000.0, false, false),
        ACTUAL_KPH(16, 2, 0.01, false, false),
        ACTUAL_INCLINE(17, 2, 0.01, true, false),
        ACTUAL_DISTANCE(19, 4, 1.0, false, false),
        CURRENT_TIME(20, 4, 1.0, false, false),
        MAX_GRADE(27, 2, 0.01, true, false),
        MIN_GRADE(28, 2, 0.01, true, false),
        MAX_KPH(30, 2, 0.01, false, false),
        MIN_KPH(31, 2, 0.01, false, false),
        IDLE_TIMEOUT(34, 2, 1.0, false, false),
        IDLE_MODE_LOCKOUT(95, 1, 1.0, false, true),
        START_REQUESTED(96, 1, 1.0, false, false),
        FAN_STATE(98, 1, 1.0, false, true),
        SLEEP_TIMER_STATE(107, 1, 1.0, false, false),
        REQUIRE_START_REQUESTED(108, 1, 1.0, false, false),
        ;

        fun decode(b: ByteArray, off: Int): Double {
            if (this == PULSE) return (b[off].toLong() and 0xFF).toDouble()
            var raw = 0L
            for (i in 0 until size) raw = raw or ((b[off + i].toLong() and 0xFF) shl (8 * i))
            if (signed) {
                val signBit = 1L shl (size * 8 - 1)
                if (raw and signBit != 0L) raw -= (1L shl (size * 8))
            }
            return raw * scale
        }

        fun isSentinel(b: ByteArray, off: Int): Boolean {
            for (i in 0 until size) if ((b[off + i].toInt() and 0xFF) != 0xFF) return false
            return true
        }

        fun encode(value: Double): ByteArray {
            if (this == PULSE) {
                val out = ByteArray(size)
                out[0] = (Math.round(value).toInt() and 0xFF).toByte()
                return out
            }
            val raw = Math.round(value / scale)
            return ByteArray(size) { i -> ((raw shr (8 * i)) and 0xFF).toByte() }
        }

        companion object {
            private val BY_ID: Map<Int, Field> = entries.associateBy { it.id }
            fun byId(id: Int): Field? = BY_ID[id]
        }
    }

    fun checksum(frame: ByteArray, length: Int): Byte {
        var sum = 0
        for (i in 0 until length - 1) sum += frame[i].toInt() and 0xFF
        return sum.toByte()
    }

    private fun section(fieldIds: List<Int>): ByteArray {
        if (fieldIds.isEmpty()) return byteArrayOf(0)
        val numBytes = (fieldIds.maxOrNull()!! / 8) + 1
        val out = ByteArray(1 + numBytes)
        out[0] = numBytes.toByte()
        for (id in fieldIds) {
            val idx = 1 + (id / 8)
            out[idx] = (out[idx].toInt() or (1 shl (id % 8))).toByte()
        }
        return out
    }

    fun readWrite(
        device: Byte,
        reads: List<Field> = emptyList(),
        writes: Map<Field, Double> = emptyMap(),
    ): ByteArray {
        val writeFields = writes.keys.filter { it.writable }.sortedBy { it.id }
        val readFields = reads.sortedBy { it.id }

        val body = ArrayList<Byte>()
        section(writeFields.map { it.id }).forEach { body.add(it) }
        for (f in writeFields) f.encode(writes.getValue(f)).forEach { body.add(it) }
        section(readFields.map { it.id }).forEach { body.add(it) }

        val length = body.size + 4
        require(length <= MAX_MSG) { "frame too long: $length" }

        val frame = ByteArray(length)
        frame[0] = device
        frame[1] = length.toByte()
        frame[2] = Cmd.READ_WRITE_DATA.toByte()
        for (i in body.indices) frame[3 + i] = body[i]
        frame[length - 1] = checksum(frame, length)
        return frame
    }

    /**
     * Build a raw single-field read request for arbitrary [fieldId] (e.g. `KeyObject` = 7).
     * Isolates experimental fields in their own frame ("One frame, one refusal").
     */
    fun readSingleRawFieldRequest(device: Byte, fieldId: Int): ByteArray {
        require(fieldId in 0..255) { "invalid fieldId: $fieldId" }
        val readSec = section(listOf(fieldId))
        val body = ByteArray(1 + readSec.size)
        body[0] = 0 // empty write section
        readSec.copyInto(body, 1)
        return command(device, Cmd.READ_WRITE_DATA, body)
    }

    class RawFieldReply(
        val device: Byte,
        val fieldId: Int,
        val status: Int,
        val payload: ByteArray,
        val rawFrame: ByteArray,
    ) {
        val ok: Boolean get() = status == Status.DONE
    }

    /**
     * Parse a raw single-field response without assuming payload size or filtering `0xFF`
     * sentinels — essential for variable/struct payloads such as `KeyObject` (field 7).
     */
    fun parseSingleRawFieldReply(reply: ByteArray, fieldId: Int): RawFieldReply? {
        if (reply.size < 5 || !isValid(reply)) return null
        val len = reply[1].toInt() and 0xFF
        if ((reply[2].toInt() and 0xFF) != Cmd.READ_WRITE_DATA) return null
        val status = reply[3].toInt() and 0xFF
        val data = if (status == Status.DONE && len > 5) reply.copyOfRange(4, len - 1) else ByteArray(0)
        return RawFieldReply(reply[0], fieldId, status, data, reply.copyOf(len))
    }

    /** Decoded representation of an outbound `ReadWriteData` request frame. */
    class DecodedReadWriteRequest(
        val device: Byte,
        val writes: Map<Field, Double>,
        val unknownWriteFieldId: Int?,
        val readFieldIds: List<Int>,
    )

    /**
     * Decode an outbound `ReadWriteData (cmd=2)` request directly from raw bytes.
     * Used by [SafetyFrameFirewall] and `FakeFitProBoard` to inspect/execute real wire frames.
     */
    fun decodeReadWriteRequest(frame: ByteArray): DecodedReadWriteRequest? {
        if (!isValid(frame)) return null
        val len = frame[1].toInt() and 0xFF
        if ((frame[2].toInt() and 0xFF) != Cmd.READ_WRITE_DATA) return null
        if (len < 6) return null

        var off = 3
        val wBytes = u8(frame, off); off += 1
        if (off + wBytes > len - 1) return null
        val writeIds = ArrayList<Int>()
        for (bi in 0 until wBytes) {
            val mask = u8(frame, off + bi)
            for (bit in 0..7) if ((mask and (1 shl bit)) != 0) writeIds.add(bi * 8 + bit)
        }
        off += wBytes

        val writes = LinkedHashMap<Field, Double>()
        for (id in writeIds) {
            val f = Field.byId(id) ?: return DecodedReadWriteRequest(frame[0], writes, id, emptyList())
            if (off + f.size > len - 1) return null
            writes[f] = f.decode(frame, off)
            off += f.size
        }

        if (off >= len - 1) return null
        val rBytes = u8(frame, off); off += 1
        if (off + rBytes != len - 1) return null
        val readIds = ArrayList<Int>()
        for (bi in 0 until rBytes) {
            val mask = u8(frame, off + bi)
            for (bit in 0..7) if ((mask and (1 shl bit)) != 0) readIds.add(bi * 8 + bit)
        }
        return DecodedReadWriteRequest(frame[0], writes, null, readIds)
    }

    fun command(device: Byte, cmd: Int, content: ByteArray = ByteArray(0)): ByteArray {
        val length = content.size + 4
        require(length <= MAX_MSG) { "frame too long: $length" }
        val frame = ByteArray(length)
        frame[0] = device
        frame[1] = length.toByte()
        frame[2] = cmd.toByte()
        content.copyInto(frame, 3)
        frame[length - 1] = checksum(frame, length)
        return frame
    }

    fun replyFrame(device: Byte, cmd: Int, status: Int, payload: ByteArray = ByteArray(0)): ByteArray {
        val length = 4 + payload.size + 1
        require(length <= MAX_MSG) { "reply too long: $length" }
        val frame = ByteArray(length)
        frame[0] = device
        frame[1] = length.toByte()
        frame[2] = cmd.toByte()
        frame[3] = status.toByte()
        payload.copyInto(frame, 4)
        frame[length - 1] = checksum(frame, length)
        return frame
    }

    fun securityHash(serialNumber: Int, partNumber: Int, modelNumber: Int): ByteArray {
        val out = ByteArray(32)
        for (b in 0 until 32) {
            var v = (b + 1) and 0xFF
            if ((serialNumber ushr b) and 1 == 1) {
                val p = if (b < 16) ((partNumber shl 16) or (partNumber ushr 16)) ushr b
                        else partNumber ushr b
                v = v xor (p and 0xFF)
            } else {
                v = v xor ((v * (b + modelNumber)) and 0xFF)
            }
            out[b] = v.toByte()
        }
        return out
    }

    fun verifySecurity(device: Byte, hash: ByteArray, masterLibraryVersion: Int): ByteArray {
        require(hash.size == 32) { "hash must be 32 bytes, was ${hash.size}" }
        val content = ByteArray(36)
        hash.copyInto(content, 0)
        putIntLe(content, 32, 8 * masterLibraryVersion)
        return command(device, Cmd.VERIFY_SECURITY, content)
    }

    fun isSecurityBlock(reply: ByteArray): Boolean =
        reply.size >= 5 && isValid(reply) && (reply[3].toInt() and 0xFF) == Status.SECURITY_BLOCK

    internal fun putIntLe(b: ByteArray, off: Int, v: Int) {
        b[off] = (v and 0xFF).toByte()
        b[off + 1] = ((v ushr 8) and 0xFF).toByte()
        b[off + 2] = ((v ushr 16) and 0xFF).toByte()
        b[off + 3] = ((v ushr 24) and 0xFF).toByte()
    }

    private fun u8(b: ByteArray, off: Int) = b[off].toInt() and 0xFF
    private fun u32le(b: ByteArray, off: Int) =
        u8(b, off) or (u8(b, off + 1) shl 8) or (u8(b, off + 2) shl 16) or (u8(b, off + 3) shl 24)

    private fun payload(reply: ByteArray, need: Int): ByteArray? {
        if (!isValid(reply)) return null
        if ((reply[3].toInt() and 0xFF) != Status.DONE) return null
        val len = reply[1].toInt() and 0xFF
        if (len < 4 + need + 1) return null
        return reply
    }

    class DeviceIdentity(val softwareVersion: Int, val serialNumber: Int)

    fun parseDeviceInfo(reply: ByteArray): DeviceIdentity? {
        val f = payload(reply, 6) ?: return null
        return DeviceIdentity(softwareVersion = u8(f, 4), serialNumber = u32le(f, 6))
    }

    class SystemIdentity(val model: Int, val partNumber: Int)

    fun parseSystemInfo(reply: ByteArray): SystemIdentity? {
        val f = payload(reply, 11) ?: return null
        val model = u32le(f, 7)
        var part = u32le(f, 11)
        if (part == 370357 && model == 39915) part = 374677
        return SystemIdentity(model = model, partNumber = part)
    }

    fun parseMasterLibraryVersion(reply: ByteArray): Int? {
        val f = payload(reply, 1) ?: return null
        return u8(f, 4)
    }

    fun isValid(frame: ByteArray): Boolean {
        if (frame.size < 4 || frame.size > MAX_MSG) return false
        val len = frame[1].toInt() and 0xFF
        if (len < 4 || len != frame.size) return false
        return frame[len - 1] == checksum(frame, len)
    }

    fun expectedLength(reads: List<Field>): Int = 4 + reads.sumOf { it.size } + 1

    fun rejectReason(response: ByteArray, reads: List<Field>): String? {
        if (response.size < 5) return "short:${response.size}"
        if (!isValid(response)) return "checksum"
        val status = response[3].toInt() and 0xFF
        if (status != Status.DONE) return "status:${Status.name(status)}"
        val want = expectedLength(reads)
        val got = response[1].toInt() and 0xFF
        if (got != want) return "length:$got!=$want"
        var off = 4
        for (f in reads.sortedBy { it.id }) {
            if (f.isSentinel(response, off)) return "sentinel:${f.name}"
            off += f.size
        }
        return null
    }

    fun parse(response: ByteArray, reads: List<Field>): Map<Field, Double> {
        val out = LinkedHashMap<Field, Double>()
        if (rejectReason(response, reads) != null) return out
        var off = 4
        for (f in reads.sortedBy { it.id }) {
            out[f] = f.decode(response, off)
            off += f.size
        }
        return out
    }

    fun hex(b: ByteArray, len: Int = b.size): String = FitProTransport.hex(b, len)
}
