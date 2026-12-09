package dev.stride.next.engine

import java.util.Locale

/**
 * Zero-wear in-RAM black-box flight recorder for [TreadmillEngine].
 *
 * Keeps a fixed-size circular buffer of raw USB TX/RX frames, incoming UI commands,
 * engine state edges, experimental hardware probes (`KeyObject`), and safety incidents
 * without touching flash storage during normal 5 Hz operation.
 *
 * Completely immune to Android 7.0's global `[log.tag]: [E]` logcat filter: dumps
 * structured JSON Lines (`.jsonl`) on incidents or on demand (`DUMP_FLIGHTBOX`).
 */
class FlightRecorder(
    val capacity: Int = 3000,
    private val autoDumpCooldownMs: Long = 10_000L,
    private val dumpSink: ((reason: String, jsonl: String) -> String?)? = null,
    private val incidentSink: ((monoMs: Long, wallMs: Long, line: String) -> Unit)? = null,
) {
    init {
        require(capacity >= 16) { "capacity must be >= 16, was $capacity" }
    }

    enum class Kind { XCHG, CMD, STATE, PROBE, INCIDENT, FIREWALL }

    data class Event(
        val seq: Long,
        val monoMs: Long,
        val wallMs: Long,
        val kind: Kind,
        val summary: String,
        val txHex: String = "",
        val rxHex: String = "",
        val rttUs: Long = 0L,
    ) {
        fun toJsonLine(): String = buildString(192) {
            append('{')
            append("\"seq\":$seq,")
            append("\"t\":$monoMs,")
            append("\"wall\":$wallMs,")
            append("\"kind\":\"${kind.name}\",")
            if (txHex.isNotEmpty()) append("\"tx\":\"$txHex\",")
            if (rxHex.isNotEmpty()) append("\"rx\":\"$rxHex\",")
            if (kind == Kind.XCHG) append("\"rttUs\":$rttUs,")
            append("\"msg\":\"${escJson(summary)}\"")
            append('}')
        }
    }

    private data class StateEdgeKey(
        val session: Int,
        val boardMode: Int,
        val awaitingStart: Boolean,
        val ramping: String,
        val dmk: Boolean,
        val boardOk: Boolean,
        val boardLocked: Boolean,
        val targetCentiKph: Long,
        val selectedCentiKph: Long,
        val resumeCentiKph: Long,
        val targetDeciGrade: Long,
        val fan: Int,
    )

    private val lock = Any()
    private val ring = arrayOfNulls<Event>(capacity)
    private var head = 0
    private var count = 0
    private var nextSeq = 1L
    private var lastAutoDumpMonoMs = -1_000_000L
    private var lastEdge: StateEdgeKey? = null

    private fun recordLocked(
        monoMs: Long,
        wallMs: Long,
        kind: Kind,
        summary: String,
        txHex: String = "",
        rxHex: String = "",
        rttUs: Long = 0L,
    ): Event {
        val ev = Event(
            seq = nextSeq++,
            monoMs = monoMs,
            wallMs = wallMs,
            kind = kind,
            summary = summary,
            txHex = txHex,
            rxHex = rxHex,
            rttUs = rttUs,
        )
        ring[head] = ev
        head = (head + 1) % capacity
        if (count < capacity) count++
        return ev
    }

    fun recordExchange(
        monoMs: Long,
        wallMs: Long,
        tx: ByteArray,
        rx: ByteArray?,
        rttUs: Long,
        note: String = "ok",
    ) {
        val txH = FitProTransport.hex(tx)
        val rxH = rx?.let { FitProTransport.hex(it) } ?: "null"
        synchronized(lock) {
            recordLocked(monoMs, wallMs, Kind.XCHG, note, txHex = txH, rxHex = rxH, rttUs = rttUs)
        }
    }

    fun recordCommand(monoMs: Long, wallMs: Long, command: String, detail: String = "") {
        val msg = if (detail.isEmpty()) command else "$command($detail)"
        synchronized(lock) {
            recordLocked(monoMs, wallMs, Kind.CMD, msg)
        }
    }

    fun recordStateIfChanged(monoMs: Long, wallMs: Long, s: EngineState) {
        val key = StateEdgeKey(
            session = s.session,
            boardMode = s.boardMode,
            awaitingStart = s.awaitingStart,
            ramping = s.ramping,
            dmk = s.dmk,
            boardOk = s.boardOk,
            boardLocked = s.boardLocked,
            targetCentiKph = Math.round(s.targetSpeedKph * 100.0),
            selectedCentiKph = Math.round(s.selectedSpeedKph * 100.0),
            resumeCentiKph = Math.round(s.resumeKph * 100.0),
            targetDeciGrade = Math.round(s.targetInclinePct * 10.0),
            fan = s.fanLevel,
        )
        synchronized(lock) {
            if (key == lastEdge) return
            lastEdge = key
            val u = Locale.US
            val summary = "session=${s.mode} bm=${s.boardMode} " +
                "target=${"%.2f".format(u, s.targetSpeedKph)} " +
                "sel=${"%.2f".format(u, s.selectedSpeedKph)} " +
                "resume=${"%.2f".format(u, s.resumeKph)} " +
                "grade=${"%.1f".format(u, s.targetInclinePct)} " +
                "ramp=${s.ramping.ifEmpty { "-" }} " +
                "await=${s.awaitingStart} dmk=${s.dmk} ok=${s.boardOk} lock=${s.boardLocked} fan=${s.fanLevel}"
            recordLocked(monoMs, wallMs, Kind.STATE, summary)
        }
    }

    fun recordProbe(monoMs: Long, wallMs: Long, device: Byte, fieldId: Int, status: String, hex: String, diff: String = "") {
        val msg = buildString {
            append("dev=").append(device.toInt() and 0xFF)
            append(" field=").append(fieldId)
            append(" status=").append(status)
            if (hex.isNotEmpty()) append(" data=[").append(hex).append(']')
            if (diff.isNotEmpty()) append(" diff=").append(diff)
        }
        synchronized(lock) {
            recordLocked(monoMs, wallMs, Kind.PROBE, msg)
        }
    }

    fun recordIncident(monoMs: Long, wallMs: Long, line: String, autoDumpReason: String? = "incident") {
        incidentSink?.invoke(monoMs, wallMs, line)
        var shouldDump = false
        val jsonl = synchronized(lock) {
            recordLocked(monoMs, wallMs, Kind.INCIDENT, line)
            if (autoDumpReason != null && dumpSink != null && monoMs - lastAutoDumpMonoMs >= autoDumpCooldownMs) {
                lastAutoDumpMonoMs = monoMs
                shouldDump = true
                toJsonLinesLocked(capacity)
            } else ""
        }
        if (shouldDump) dumpSink?.invoke(autoDumpReason!!, jsonl)
    }

    fun recordFirewallBlock(monoMs: Long, wallMs: Long, frame: ByteArray, reason: String) {
        val hex = FitProTransport.hex(frame)
        val line = "FIREWALL BLOCKED ($reason): $hex"
        incidentSink?.invoke(monoMs, wallMs, line)
        var shouldDump = false
        val jsonl = synchronized(lock) {
            recordLocked(monoMs, wallMs, Kind.FIREWALL, reason, txHex = hex)
            if (dumpSink != null && monoMs - lastAutoDumpMonoMs >= autoDumpCooldownMs) {
                lastAutoDumpMonoMs = monoMs
                shouldDump = true
                toJsonLinesLocked(capacity)
            } else ""
        }
        if (shouldDump) dumpSink?.invoke("firewall", jsonl)
    }

    fun snapshot(): List<Event> = synchronized(lock) {
        val out = ArrayList<Event>(count)
        val start = if (count < capacity) 0 else head
        for (i in 0 until count) {
            ring[(start + i) % capacity]?.let { out.add(it) }
        }
        out
    }

    private fun toJsonLinesLocked(maxEntries: Int): String {
        val take = minOf(count, maxEntries.coerceAtLeast(1))
        val oldest = if (count < capacity) 0 else head
        val startOffset = count - take
        return buildString(take * 128) {
            for (i in 0 until take) {
                val ev = ring[(oldest + startOffset + i) % capacity] ?: continue
                append(ev.toJsonLine()).append('\n')
            }
        }
    }

    fun toJsonLines(maxEntries: Int = capacity): String =
        synchronized(lock) { toJsonLinesLocked(maxEntries) }

    fun dump(reason: String = "manual"): String? {
        val sink = dumpSink ?: return null
        val jsonl = toJsonLines()
        return sink(reason, jsonl)
    }

    companion object {
        internal fun escJson(s: String): String = buildString(s.length) {
            for (c in s) when {
                c == '"' -> append("\\\"")
                c == '\\' -> append("\\\\")
                c == '\n' -> append("\\n")
                c == '\r' -> append("\\r")
                c == '\t' -> append("\\t")
                c < ' ' -> append("\\u%04x".format(Locale.US, c.code))
                else -> append(c)
            }
        }
    }
}
