package dev.stride.next.diag

import dev.stride.next.core.TreadmillBox
import dev.stride.next.core.UsbLinkState
import dev.stride.next.engine.EngineState
import dev.stride.next.engine.FlightRecorder
import java.util.Locale

/**
 * Read-only Zone B observer that records Zone A (`TreadmillBox`) state transitions
 * and critical black-box (`FlightRecorder`) events into [AppFileLogger] without
 * ever spamming at 5 Hz or modifying Zone A.
 */
class BoxStateLogger(
    private val box: TreadmillBox,
    private val sink: (level: Char, category: String, message: String) -> Unit = { lvl, cat, msg ->
        when (lvl) {
            'E' -> AppLog.e(cat, msg)
            'W' -> AppLog.w(cat, msg)
            else -> AppLog.i(cat, msg)
        }
    },
    private val clockMs: () -> Long = { System.currentTimeMillis() },
) {
    companion object {
        private const val CAT = "BOX"
        private const val FLIGHT_POLL_MS = 15_000L
    }

    private val lock = Any()
    private var lastUsb: UsbLinkState? = null
    private var lastUsbError: String = ""
    private var lastMode: String = ""
    private var lastDmk: Boolean? = null
    private var lastBoardOk: Boolean? = null
    private var lastBoardLocked: Boolean? = null
    private var lastBoardMode: Int? = null
    private var lastRamping: String = ""
    private var lastAwaiting: Boolean? = null
    private var lastLimitsSig: String = ""
    private var lastFlightSeq: Long = 0L
    private var lastFlightDrainAt: Long = 0L

    fun onUpdate(state: EngineState, usb: UsbLinkState) {
        val shouldDrainFlight: Boolean
        synchronized(lock) {
            val usbErr = box.usbError().orEmpty()
            val usbChanged = usb != lastUsb || usbErr != lastUsbError
            if (usbChanged) {
                val lvl = when (usb) {
                    UsbLinkState.OPEN_FAILED -> 'E'
                    UsbLinkState.NEED_PERMISSION, UsbLinkState.RELEASED -> 'W'
                    else -> 'I'
                }
                val errPart = if (usbErr.isNotBlank()) " err=$usbErr" else ""
                sink(lvl, CAT, "usb=${usb.name}$errPart")
                lastUsb = usb
                lastUsbError = usbErr
            }

            var edge = usbChanged

            if (lastDmk != state.dmk) {
                if (lastDmk != null || state.dmk) {
                    sink(if (state.dmk) 'W' else 'I', CAT, "dmk=${state.dmk} mode=${state.mode}")
                    edge = true
                }
                lastDmk = state.dmk
            }

            if (lastBoardOk != state.boardOk) {
                if (lastBoardOk != null || !state.boardOk) {
                    sink(if (state.boardOk) 'I' else 'W', CAT, "boardOk=${state.boardOk} boardMode=${state.boardMode}")
                    edge = true
                }
                lastBoardOk = state.boardOk
            }

            if (lastBoardLocked != state.boardLocked) {
                if (lastBoardLocked != null || state.boardLocked) {
                    sink(if (state.boardLocked) 'W' else 'I', CAT, "boardLocked=${state.boardLocked}")
                    edge = true
                }
                lastBoardLocked = state.boardLocked
            }

            if (lastMode != state.mode || lastAwaiting != state.awaitingStart || lastRamping != state.ramping || lastBoardMode != state.boardMode) {
                val extra = buildString {
                    append("mode=${state.mode}")
                    if (state.awaitingStart) append(" awaiting=${state.startInSec}s")
                    if (state.ramping.isNotEmpty()) append(" ramp=${state.ramping}")
                    append(" boardMode=${state.boardMode}")
                    append(" spd=${"%.1f".format(Locale.US, state.speedKph)}/${"%.1f".format(Locale.US, state.targetSpeedKph)}")
                    append(" inc=${"%.1f".format(Locale.US, state.actualInclinePct)}%")
                }
                sink('I', CAT, extra)
                lastMode = state.mode
                lastAwaiting = state.awaitingStart
                lastRamping = state.ramping
                lastBoardMode = state.boardMode
                edge = true
            }

            val limSig = "%.2f|%.2f|%.1f|%.1f".format(
                Locale.US,
                state.minKph,
                state.maxKph,
                state.minGrade,
                state.maxGrade,
            )
            if (limSig != lastLimitsSig) {
                sink(
                    'I',
                    CAT,
                    "limits kph=${"%.1f".format(Locale.US, state.minKph)}..${"%.1f".format(Locale.US, state.maxKph)} " +
                        "grade=${"%.1f".format(Locale.US, state.minGrade)}..${"%.1f".format(Locale.US, state.maxGrade)} " +
                        "dev=0x%02x".format(Locale.US, state.deviceId),
                )
                lastLimitsSig = limSig
            }

            val now = clockMs()
            val urgent = state.dmk || !state.boardOk || usb == UsbLinkState.OPEN_FAILED || edge
            shouldDrainFlight = urgent || (now - lastFlightDrainAt >= FLIGHT_POLL_MS)
            if (shouldDrainFlight) lastFlightDrainAt = now
        }

        if (shouldDrainFlight) {
            drainFlightCriticalEvents()
        }
    }

    fun drainFlightCriticalEvents() {
        val snap = try {
            box.flightSnapshot()
        } catch (_: Throwable) {
            return
        }
        if (snap.isEmpty()) return
        synchronized(lock) {
            for (ev in snap) {
                if (ev.seq <= lastFlightSeq) continue
                lastFlightSeq = ev.seq
                when (ev.kind) {
                    FlightRecorder.Kind.FIREWALL ->
                        sink('E', CAT, "[FIREWALL #${ev.seq}] ${ev.summary}")
                    FlightRecorder.Kind.INCIDENT ->
                        sink('E', CAT, "[INCIDENT #${ev.seq}] ${ev.summary}")
                    FlightRecorder.Kind.CMD ->
                        if (ev.summary.contains("REJECTED", ignoreCase = true)) {
                            sink('W', CAT, "[CMD #${ev.seq}] ${ev.summary}")
                        }
                    else -> {}
                }
            }
        }
    }
}
