package dev.stride.next.engine

/**
 * Thrown in strict test mode whenever [SafetyFrameFirewall] intercepts an unsafe outbound frame.
 */
class SafetyViolationException(val reason: String, val frameHex: String) :
    IllegalStateException("SafetyFrameFirewall blocked outbound frame ($reason): $frameHex")

/**
 * Independent byte-level outbound safety firewall placed directly in front of [FitProTransport].
 *
 * Inspects every raw outbound USB frame before transmission — completely independent of
 * [TreadmillEngine] and [TreadmillLogic] — so no future bug can ever:
 *  1. send firmware/bootloader/calibration commands (`Update=9`, `EnterBootloader=56`, `Calibrate=6`, `SetTesting*=112/113`),
 *  2. send malformed frames or unknown writable fields,
 *  3. send the board-rejected `{KPH: 0, WORKOUT_MODE: PAUSE}` combination,
 *  4. write positive belt speed or moving modes while the safety key (`DMK`) is latched out,
 *  5. write speed or incline outside the machine's hardware limits.
 */
internal class SafetyFrameFirewall(
    private val delegate: FitProTransport,
    private val clock: EngineClock,
    private val recorder: FlightRecorder,
    private val logger: EngineLogger,
    private val strictThrow: Boolean = false,
    private val dmkLatchedProvider: () -> Boolean,
    private val limitsProvider: () -> HardwareLimits,
) : FitProTransport {

    data class HardwareLimits(
        val minKph: Double,
        val maxKph: Double,
        val minGrade: Double,
        val maxGrade: Double,
    )

    override val isOpen: Boolean get() = delegate.isOpen
    override fun reacquire(): Boolean = delegate.reacquire()
    override fun close() = delegate.close()

    override fun exchange(frame: ByteArray): ByteArray? {
        val violation = inspect(frame)
        if (violation != null) {
            val mono = clock.elapsedMs()
            val wall = clock.wallMs()
            logger.error("SafetyFrameFirewall BLOCKED ($violation): ${FitPro.hex(frame)}")
            recorder.recordFirewallBlock(mono, wall, frame, violation)
            if (strictThrow) throw SafetyViolationException(violation, FitPro.hex(frame))
            return null
        }

        val t0 = System.nanoTime()
        val mono = clock.elapsedMs()
        val wall = clock.wallMs()
        val reply = delegate.exchange(frame)
        val rttUs = ((System.nanoTime() - t0) / 1_000L).coerceAtLeast(0L)
        val note = when {
            reply == null -> "timeout"
            !FitPro.isValid(reply) -> "badReplyChecksum"
            else -> FitPro.Status.name(reply[3].toInt() and 0xFF)
        }
        recorder.recordExchange(mono, wall, tx = frame, rx = reply, rttUs = rttUs, note = note)
        return reply
    }

    internal fun inspect(frame: ByteArray): String? {
        if (!FitPro.isValid(frame)) return "malformedFrame"
        val cmd = frame[2].toInt() and 0xFF
        if (cmd in FORBIDDEN_COMMANDS) return "forbiddenCommand:$cmd"
        if (cmd !in ALLOWED_COMMANDS) return "unlistedCommand:$cmd"

        if (cmd == FitPro.Cmd.READ_WRITE_DATA) {
            val decoded = FitPro.decodeReadWriteRequest(frame) ?: return "malformedReadWrite"
            if (decoded.unknownWriteFieldId != null) {
                return "unknownWriteField:${decoded.unknownWriteFieldId}"
            }
            val writes = decoded.writes
            if (writes.isEmpty()) return null

            val kph = writes[FitPro.Field.KPH]
            val grade = writes[FitPro.Field.GRADE]
            val mode = writes[FitPro.Field.WORKOUT_MODE]?.toInt()
            val lim = limitsProvider()

            if (mode == FitPro.Mode.PAUSE && kph != null && kph == 0.0) {
                return "illegalCombo:zeroKphWithPause"
            }
            if (dmkLatchedProvider()) {
                if (kph != null && kph > 0.0) return "dmkLatched:positiveKph($kph)"
                if (mode != null && TreadmillLogic.isBoardMoving(mode)) {
                    return "dmkLatched:movingMode(${FitPro.Mode.name(mode)})"
                }
            }
            if (kph != null) {
                if (!kph.isFinite() || kph < 0.0 || kph > lim.maxKph + 0.02) {
                    return "kphOutOfLimits:$kph"
                }
                if (kph > 0.0 && kph < lim.minKph - 0.02) {
                    return "kphBelowMin:$kph<${lim.minKph}"
                }
            }
            if (grade != null) {
                if (!grade.isFinite() || grade < lim.minGrade - 0.02 || grade > lim.maxGrade + 0.02) {
                    return "gradeOutOfLimits:$grade"
                }
            }
        }
        return null
    }

    companion object {
        private val FORBIDDEN_COMMANDS = setOf(
            FitPro.Cmd.UPDATE,
            FitPro.Cmd.ENTER_BOOTLOADER,
            FitPro.Cmd.CALIBRATE,
            FitPro.Cmd.SET_TESTING_KEY,
            FitPro.Cmd.SET_TESTING_TACH,
            FitPro.Cmd.TEST,
        )

        private val ALLOWED_COMMANDS = setOf(
            FitPro.Cmd.READ_WRITE_DATA,
            FitPro.Cmd.DEVICE_INFO,
            FitPro.Cmd.SYSTEM_INFO,
            FitPro.Cmd.VERSION_INFO,
            FitPro.Cmd.VERIFY_SECURITY,
            FitPro.Cmd.SUPPORTED_DEVICES,
            FitPro.Cmd.SPEED_GRADE_LIMIT,
            FitPro.Cmd.CONNECT,
            FitPro.Cmd.DISCONNECT,
        )
    }
}
