package dev.stride.next.data

import dev.stride.next.data.JsonCodec.int
import dev.stride.next.data.JsonCodec.str
import kotlin.math.roundToInt

enum class MaxHrFormula {
    FOX,
    TANAKA,
    MANUAL;

    companion object {
        fun parse(raw: String?): MaxHrFormula = when (raw?.trim()?.uppercase()) {
            "TANAKA" -> TANAKA
            "MANUAL" -> MANUAL
            else -> FOX
        }
    }
}

enum class HrCalcMethod {
    PERCENT_MAX,
    KARVONEN_HRR,
    PERCENT_LTHR,
    MANUAL;

    companion object {
        fun parse(raw: String?): HrCalcMethod = when (raw?.trim()?.uppercase()) {
            "KARVONEN_HRR" -> KARVONEN_HRR
            "PERCENT_LTHR" -> PERCENT_LTHR
            "MANUAL" -> MANUAL
            else -> PERCENT_MAX
        }
    }
}

data class HeartRateZoneConfig(
    val age: Int = 35,
    val maxHrFormula: MaxHrFormula = MaxHrFormula.FOX,
    val customMaxHr: Int = 190,
    val restingHr: Int = 60,
    val lthr: Int = 0,
    val calculationMethod: HrCalcMethod = HrCalcMethod.PERCENT_MAX,
    val zoneCount: Int = 5,
    val manualBoundsBpm: List<Int> = emptyList(),
) {
    fun effectiveMaxHr(): Int = when (maxHrFormula) {
        MaxHrFormula.FOX -> (220 - age.coerceIn(10, 100)).coerceIn(120, 230)
        MaxHrFormula.TANAKA -> (208.0 - 0.7 * age.coerceIn(10, 100)).roundToInt().coerceIn(120, 230)
        MaxHrFormula.MANUAL -> customMaxHr.coerceIn(120, 230)
    }

    fun effectiveRestingHr(): Int = restingHr.coerceIn(30, effectiveMaxHr() - 20)

    fun effectiveLthr(): Int {
        val m = effectiveMaxHr()
        return if (lthr > 0) lthr.coerceIn(80, m) else (m * 0.88).roundToInt()
    }

    fun normalized(): HeartRateZoneConfig {
        val cnt = zoneCount.coerceIn(3, 5)
        val normAge = age.coerceIn(10, 100)
        val normMax = customMaxHr.coerceIn(120, 230)
        val normRest = restingHr.coerceIn(30, 120)
        val normLthr = if (lthr > 0) lthr.coerceIn(80, 220) else 0
        val cleanManual = if (manualBoundsBpm.size == cnt - 1 && HeartRateZoneEngine.isStrictlyIncreasing(manualBoundsBpm)) {
            manualBoundsBpm
        } else {
            emptyList()
        }
        val effectiveMethod = if (calculationMethod == HrCalcMethod.MANUAL && cleanManual.isEmpty()) {
            HrCalcMethod.PERCENT_MAX
        } else {
            calculationMethod
        }
        return copy(
            age = normAge,
            customMaxHr = normMax,
            restingHr = normRest,
            lthr = normLthr,
            calculationMethod = effectiveMethod,
            zoneCount = cnt,
            manualBoundsBpm = cleanManual,
        )
    }

    fun toMap(): Map<String, Any?> {
        val n = normalized()
        val out = LinkedHashMap<String, Any?>()
        out["age"] = n.age
        out["maxHrFormula"] = n.maxHrFormula.name
        out["customMaxHr"] = n.customMaxHr
        out["restingHr"] = n.restingHr
        out["lthr"] = n.lthr
        out["calculationMethod"] = n.calculationMethod.name
        out["zoneCount"] = n.zoneCount
        out["manualBoundsBpm"] = n.manualBoundsBpm
        return out
    }

    companion object {
        fun fromMap(map: Map<String, Any?>?): HeartRateZoneConfig {
            if (map == null) return HeartRateZoneConfig()
            val manual = (map["manualBoundsBpm"] as? List<*>)
                ?.mapNotNull { (it as? Number)?.toInt() }
                ?: emptyList()
            return HeartRateZoneConfig(
                age = map.int("age", 35),
                maxHrFormula = MaxHrFormula.parse(map.str("maxHrFormula", "FOX")),
                customMaxHr = map.int("customMaxHr", 190),
                restingHr = map.int("restingHr", 60),
                lthr = map.int("lthr", 0),
                calculationMethod = HrCalcMethod.parse(map.str("calculationMethod", "PERCENT_MAX")),
                zoneCount = map.int("zoneCount", 5),
                manualBoundsBpm = manual,
            ).normalized()
        }
    }
}

data class HrZonePercentResult(
    val percent: Int,
    val suffix: String,
)

object HeartRateZoneEngine {

    /** Strictly ascending validation for custom manual BPM thresholds. */
    fun isStrictlyIncreasing(bounds: List<Int>): Boolean {
        if (bounds.isEmpty()) return false
        for (i in 0 until bounds.size - 1) {
            if (bounds[i] >= bounds[i + 1]) return false
        }
        return bounds.first() >= 40 && bounds.last() <= 230
    }

    /** Throws IllegalArgumentException if manual bounds are not strictly ascending or wrong count. */
    fun validateManualBounds(bounds: List<Int>, zoneCount: Int): List<Int> {
        val cnt = zoneCount.coerceIn(3, 5)
        require(bounds.size == cnt - 1) { "Expected ${cnt - 1} bounds for $cnt zones, got ${bounds.size}" }
        require(isStrictlyIncreasing(bounds)) { "Manual BPM bounds must be strictly increasing: $bounds" }
        return bounds
    }

    fun percentageThresholds(zoneCount: Int, method: HrCalcMethod): List<Double> = when (zoneCount.coerceIn(3, 5)) {
        3 -> when (method) {
            HrCalcMethod.KARVONEN_HRR -> listOf(0.65, 0.83)
            HrCalcMethod.PERCENT_LTHR -> listOf(0.85, 1.00)
            else -> listOf(0.75, 0.88)
        }
        4 -> when (method) {
            HrCalcMethod.KARVONEN_HRR -> listOf(0.40, 0.60, 0.85)
            HrCalcMethod.PERCENT_LTHR -> listOf(0.81, 0.90, 1.00)
            else -> listOf(0.60, 0.75, 0.90)
        }
        else -> when (method) {
            HrCalcMethod.KARVONEN_HRR -> listOf(0.60, 0.70, 0.80, 0.90)
            HrCalcMethod.PERCENT_LTHR -> listOf(0.81, 0.90, 0.94, 1.00)
            else -> listOf(0.60, 0.70, 0.80, 0.90)
        }
    }

    /** Computes the `zoneCount - 1` upper/lower transition thresholds in BPM. */
    fun computeBoundsBpm(config: HeartRateZoneConfig): List<Int> {
        val cnt = config.zoneCount.coerceIn(3, 5)
        if (config.calculationMethod == HrCalcMethod.MANUAL) {
            return validateManualBounds(config.manualBoundsBpm, cnt)
        }
        val maxHr = config.effectiveMaxHr()
        val restHr = config.effectiveRestingHr()
        val lthr = config.effectiveLthr()
        val pcts = percentageThresholds(cnt, config.calculationMethod)
        return pcts.map { p ->
            when (config.calculationMethod) {
                HrCalcMethod.PERCENT_MAX -> (maxHr * p).roundToInt()
                HrCalcMethod.KARVONEN_HRR -> (((maxHr - restHr) * p) + restHr).roundToInt()
                HrCalcMethod.PERCENT_LTHR -> (lthr * p).roundToInt()
                HrCalcMethod.MANUAL -> (maxHr * p).roundToInt()
            }
        }
    }

    /** Returns 0-based zone index (`0..zoneCount-1`), or `null` if signal is absent (`null` or `<= 0`). */
    fun zoneIndexForBpm(bpm: Int?, boundsBpm: List<Int>): Int? {
        if (bpm == null || bpm <= 0) return null
        for (i in boundsBpm.indices) {
            if (bpm < boundsBpm[i]) return i
        }
        return boundsBpm.size
    }

    /** Computes the real-time percentage displayed under the hero BPM. */
    fun displayPercent(bpm: Int?, config: HeartRateZoneConfig): HrZonePercentResult? {
        if (bpm == null || bpm <= 0) return null
        val maxHr = config.effectiveMaxHr().toDouble()
        val restHr = config.effectiveRestingHr().toDouble()
        val lthr = config.effectiveLthr().toDouble()
        return when (config.calculationMethod) {
            HrCalcMethod.KARVONEN_HRR -> {
                val pct = (((bpm - restHr) / (maxHr - restHr)) * 100.0).roundToInt().coerceAtLeast(0)
                HrZonePercentResult(pct, "% FCR")
            }
            HrCalcMethod.PERCENT_LTHR -> {
                val pct = ((bpm / lthr) * 100.0).roundToInt().coerceAtLeast(0)
                HrZonePercentResult(pct, "% LTHR")
            }
            else -> {
                val pct = ((bpm / maxHr) * 100.0).roundToInt().coerceAtLeast(0)
                HrZonePercentResult(pct, "% FC max")
            }
        }
    }
}

/** Stateful helper that accumulates time per zone and preserves totals across Bluetooth dropouts. */
class HrZoneTracker(config: HeartRateZoneConfig) {
    val boundsBpm: List<Int> = HeartRateZoneEngine.computeBoundsBpm(config)
    private val secs = IntArray(config.zoneCount.coerceIn(3, 5))

    fun tick(bpm: Int?, elapsedDeltaSec: Int = 1, workoutRunning: Boolean = true): Int? {
        if (!workoutRunning || elapsedDeltaSec <= 0) return HeartRateZoneEngine.zoneIndexForBpm(bpm, boundsBpm)
        val idx = HeartRateZoneEngine.zoneIndexForBpm(bpm, boundsBpm) ?: return null
        secs[idx] += elapsedDeltaSec
        return idx
    }

    fun zoneSeconds(): List<Int> = secs.toList()
}
