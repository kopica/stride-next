package dev.stride.next.engine

import java.util.Locale

/**
 * Immutable read-only state snapshot emitted by [TreadmillEngine].
 * Represents the complete physical & workout session truth at a given instant.
 * UI themes and features consume this snapshot without ever touching USB or FitPro.
 */
data class EngineState(
    val session: Int = TreadmillLogic.Session.WELCOME,
    val speedKph: Double = 0.0,
    val targetSpeedKph: Double = 0.0,
    val actualInclinePct: Double = 0.0,
    val targetInclinePct: Double = 0.0,
    val distanceM: Double = 0.0,
    val elapsedSec: Double = 0.0,
    val caloriesKcal: Double = 0.0,
    val pulseBpm: Int = 0,
    val fanLevel: Int = 0,
    val dmk: Boolean = false,
    val ramping: String = "",
    val phaseLeftSec: Double = 0.0,
    val awaitingStart: Boolean = false,
    val startInSec: Int = 0,
    val resumeKph: Double = 0.0,
    val avgSpeedKph: Double = 0.0,
    val maxSpeedKph: Double = 0.0,
    val avgInclinePct: Double = 0.0,
    val maxInclinePct: Double = 0.0,
    val avgPulseBpm: Int = 0,
    val maxPulseBpm: Int = 0,
    val boardMode: Int = -1,
    val boardOk: Boolean = true,
    val boardLocked: Boolean = false,
    val minKph: Double = 1.6,
    val maxKph: Double = 19.0,
    val minGrade: Double = -3.0,
    val maxGrade: Double = 12.0,
    val deviceId: Byte = FitPro.Dev.TREADMILL,
) {
    val mode: String get() = TreadmillLogic.Session.name(session)

    private fun esc(s: String): String = buildString(s.length) {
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

    fun toJson(who: String, speedUnit: String): String = buildString(512) {
        val u = Locale.US
        append('{')
        append("\"mode\":\"$mode\",")
        append("\"speed\":${"%.2f".format(u, speedKph)},")
        append("\"targetSpeed\":${"%.2f".format(u, targetSpeedKph)},")
        append("\"incline\":${"%.1f".format(u, actualInclinePct)},")
        append("\"targetIncline\":${"%.1f".format(u, targetInclinePct)},")
        append("\"distance\":${"%.0f".format(u, distanceM)},")
        append("\"elapsed\":${"%.0f".format(u, elapsedSec)},")
        append("\"calories\":${"%.0f".format(u, caloriesKcal)},")
        append("\"pulse\":$pulseBpm,")
        append("\"fan\":$fanLevel,")
        append("\"dmk\":$dmk,")
        append("\"ramping\":\"${esc(ramping)}\",")
        append("\"phaseLeft\":${"%.0f".format(u, phaseLeftSec)},")
        append("\"awaitingStart\":$awaitingStart,")
        append("\"startIn\":$startInSec,")
        append("\"resumeKph\":${"%.2f".format(u, resumeKph)},")
        append("\"avgSpeed\":${"%.2f".format(u, avgSpeedKph)},")
        append("\"maxSpeed\":${"%.2f".format(u, maxSpeedKph)},")
        append("\"avgIncline\":${"%.1f".format(u, avgInclinePct)},")
        append("\"maxIncline\":${"%.1f".format(u, maxInclinePct)},")
        append("\"avgPulse\":$avgPulseBpm,")
        append("\"maxPulse\":$maxPulseBpm,")
        append("\"boardMode\":$boardMode,")
        append("\"boardOk\":$boardOk,")
        append("\"boardLocked\":$boardLocked,")
        append("\"who\":\"${esc(who)}\",")
        append("\"speedUnit\":\"${esc(speedUnit)}\"")
        append('}')
    }
}
