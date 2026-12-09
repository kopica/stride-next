package dev.stride.next.engine

import java.util.Locale

/** Workout session states exposed on [EngineState]. */
object EngineSession {
    const val WELCOME = 0
    const val WARMUP = 1
    const val ACTIVE = 2
    const val PAUSED = 3
    const val COOLDOWN = 4
    const val SUMMARY = 5

    fun name(v: Int): String = when (v) {
        WELCOME -> "welcome"
        WARMUP -> "warmup"
        ACTIVE -> "running"
        PAUSED -> "paused"
        COOLDOWN -> "cooldown"
        SUMMARY -> "summary"
        else -> "unknown"
    }

    fun isMoving(v: Int): Boolean = v == WARMUP || v == ACTIVE || v == COOLDOWN
}

/**
 * Immutable read-only state snapshot emitted by [TreadmillEngine].
 * Represents the complete physical & workout session truth at a given instant.
 * UI themes and features consume this snapshot without ever touching USB or FitPro.
 */
data class EngineState(
    val session: Int = EngineSession.WELCOME,
    val speedKph: Double = 0.0,
    val targetSpeedKph: Double = 0.0,
    val selectedSpeedKph: Double = 0.0,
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
    val deviceId: Byte = 4,
) {
    val mode: String get() = EngineSession.name(session)
    val hasActiveSession: Boolean
        get() = EngineSession.isMoving(session) || session == EngineSession.PAUSED

    private fun fin(v: Double): Double = if (v.isFinite()) v else 0.0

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

    fun toJson(who: String, speedUnit: String): String = buildString(560) {
        val u = Locale.US
        append('{')
        append("\"mode\":\"$mode\",")
        append("\"speed\":${"%.2f".format(u, fin(speedKph))},")
        append("\"targetSpeed\":${"%.2f".format(u, fin(targetSpeedKph))},")
        append("\"selectedSpeed\":${"%.2f".format(u, fin(selectedSpeedKph))},")
        append("\"incline\":${"%.1f".format(u, fin(actualInclinePct))},")
        append("\"targetIncline\":${"%.1f".format(u, fin(targetInclinePct))},")
        append("\"distance\":${"%.0f".format(u, fin(distanceM))},")
        append("\"elapsed\":${"%.0f".format(u, fin(elapsedSec))},")
        append("\"calories\":${"%.0f".format(u, fin(caloriesKcal))},")
        append("\"pulse\":$pulseBpm,")
        append("\"fan\":$fanLevel,")
        append("\"dmk\":$dmk,")
        append("\"ramping\":\"${esc(ramping)}\",")
        append("\"phaseLeft\":${"%.0f".format(u, fin(phaseLeftSec))},")
        append("\"awaitingStart\":$awaitingStart,")
        append("\"startIn\":$startInSec,")
        append("\"resumeKph\":${"%.2f".format(u, fin(resumeKph))},")
        append("\"avgSpeed\":${"%.2f".format(u, fin(avgSpeedKph))},")
        append("\"maxSpeed\":${"%.2f".format(u, fin(maxSpeedKph))},")
        append("\"avgIncline\":${"%.1f".format(u, fin(avgInclinePct))},")
        append("\"maxIncline\":${"%.1f".format(u, fin(maxInclinePct))},")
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
