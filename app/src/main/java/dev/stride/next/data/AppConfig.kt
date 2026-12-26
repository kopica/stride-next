package dev.stride.next.data

import dev.stride.next.core.TreadmillBox
import dev.stride.next.data.JsonCodec.arr
import dev.stride.next.data.JsonCodec.bool
import dev.stride.next.data.JsonCodec.dbl
import dev.stride.next.data.JsonCodec.int
import dev.stride.next.data.JsonCodec.obj
import dev.stride.next.data.JsonCodec.str

/**
 * Versioned configuration & user-profile domain model for STRIDE Next UI v2 (`:app`).
 *
 * Design principles:
 * - Strictly separates shared console settings ([GlobalConfig]) from per-person
 *   exclusive settings ([UserProfile]).
 * - All physical speeds are stored in SI (`km/h`) to match [TreadmillBox]; unit
 *   conversion (`metric` vs `imperial`) is purely a per-person display concern.
 * - Every level carries an `extensions` map so future features (workout history,
 *   HR zones, Home Assistant links, custom HUD options) evolve without breaking
 *   existing saved profiles.
 */
object AppConfigDefaults {
    const val SCHEMA_VERSION = 1
    const val GUEST_ID = "__guest__"
    const val MAX_NAME_LEN = 20

    const val LANG_FR = "fr"
    const val LANG_EN = "en"
    const val DEFAULT_LANG = LANG_FR

    const val UNIT_METRIC = "metric"
    const val UNIT_IMPERIAL = "imperial"
    const val DEFAULT_UNIT_SYSTEM = UNIT_METRIC

    const val SPEED_MODE_SPEED = "speed"
    const val SPEED_MODE_PACE = "pace"
    const val SPEED_MODE_BOTH = "both"
    const val DEFAULT_SPEED_MODE = SPEED_MODE_SPEED

    const val CENTER_VIEW_TRACK = "track"
    const val CENTER_VIEW_HR = "hr"
    const val CENTER_VIEW_HR_CHART = "hr_chart"
    const val DEFAULT_CENTER_VIEW = CENTER_VIEW_TRACK

    const val HUD_TRACK = "track"
    const val DEFAULT_HUD_ID = HUD_TRACK

    const val HR_AUTO = "auto"
    const val HR_STRAP = "strap"
    const val HR_GRIPS = "grips"
    const val DEFAULT_HR_SOURCE = HR_AUTO

    const val BRIGHT_DIM = "dim"
    const val BRIGHT_NORMAL = "normal"
    const val BRIGHT_BRIGHT = "bright"
    const val DEFAULT_BRIGHTNESS = BRIGHT_NORMAL

    const val MIN_WARMUP_MIN = 0
    const val MAX_WARMUP_MIN = 5
    const val DEFAULT_WARMUP_MIN = 2

    const val MIN_COOLDOWN_MIN = 0
    const val MAX_COOLDOWN_MIN = 5
    const val DEFAULT_COOLDOWN_MIN = 2

    const val MIN_WARMUP_KPH = TreadmillBox.MIN_WARMUP_KPH // 1.6
    const val MAX_WARMUP_KPH = TreadmillBox.MAX_WARMUP_KPH // 6.0
    const val DEFAULT_WARMUP_KPH = TreadmillBox.DEFAULT_WARMUP_KPH // 3.0

    const val MIN_SLEEP_MIN = 0
    const val MAX_SLEEP_MIN = 60
    const val DEFAULT_SLEEP_MIN = 5

    const val MIN_UI_SCALE = 85
    const val MAX_UI_SCALE = 125
    const val DEFAULT_UI_SCALE = 100

    /** Dark-theme friendly accent colors automatically cycled for new profiles. */
    val AVATAR_PALETTE: List<String> = listOf(
        "#39e0ff",
        "#5dff9b",
        "#ff9d3c",
        "#b388ff",
        "#ff5c7a",
        "#ffd54f",
        "#4dd0e1",
        "#81c784",
    )

    val DEFAULT_AVATAR_COLOR: String = AVATAR_PALETTE.first()

    private val HUD_ID_REGEX = Regex("^[a-z0-9][a-z0-9_-]{0,31}$")
    private val HEX_COLOR_REGEX = Regex("^#[0-9a-fA-F]{6}$")
    private val WHITESPACE_REGEX = Regex("\\s+")
    private val SLUG_REGEX = Regex("[^a-z0-9]+")
    internal val PREF_KEY_REGEX = Regex("^[a-zA-Z0-9_-]{1,32}$")
    const val MAX_HUD_PREF_HUDS = 16
    const val MAX_HUD_PREF_KEYS = 32

    fun normalizeLanguage(raw: String?): String =
        if (raw?.trim()?.lowercase() == LANG_EN) LANG_EN else LANG_FR

    fun normalizeUnitSystem(raw: String?): String =
        if (raw?.trim()?.lowercase() == UNIT_IMPERIAL) UNIT_IMPERIAL else UNIT_METRIC

    fun normalizeSpeedMode(raw: String?): String = when (raw?.trim()?.lowercase()) {
        SPEED_MODE_PACE -> SPEED_MODE_PACE
        SPEED_MODE_BOTH -> SPEED_MODE_BOTH
        else -> SPEED_MODE_SPEED
    }

    fun normalizeCenterView(raw: String?): String = when (raw?.trim()?.lowercase()) {
        CENTER_VIEW_HR -> CENTER_VIEW_HR
        CENTER_VIEW_HR_CHART -> CENTER_VIEW_HR_CHART
        else -> CENTER_VIEW_TRACK
    }

    fun isValidHudId(raw: String?): Boolean {
        val clean = raw?.trim()?.lowercase().orEmpty()
        return HUD_ID_REGEX.matches(clean)
    }

    fun normalizeHudId(raw: String?): String {
        val clean = raw?.trim()?.lowercase().orEmpty()
        return if (HUD_ID_REGEX.matches(clean)) clean else DEFAULT_HUD_ID
    }

    fun normalizeHrSource(raw: String?): String = when (raw?.trim()?.lowercase()) {
        HR_STRAP -> HR_STRAP
        HR_GRIPS -> HR_GRIPS
        else -> HR_AUTO
    }

    fun normalizeMaxHrFormula(raw: String?): String = when (raw?.trim()?.uppercase()) {
        "TANAKA" -> "TANAKA"
        "MANUAL" -> "MANUAL"
        else -> "FOX"
    }

    fun normalizeHrCalcMethod(raw: String?): String = when (raw?.trim()?.uppercase()) {
        "KARVONEN_HRR" -> "KARVONEN_HRR"
        "PERCENT_LTHR" -> "PERCENT_LTHR"
        "MANUAL" -> "MANUAL"
        else -> "PERCENT_MAX"
    }

    fun isStrictlyIncreasingBounds(bounds: List<Int>): Boolean =
        bounds.isNotEmpty() &&
            bounds.first() >= 40 &&
            bounds.last() <= 230 &&
            (0 until bounds.size - 1).all { bounds[it] < bounds[it + 1] }

    fun normalizeBrightness(raw: String?): String = when (raw?.trim()?.lowercase()) {
        BRIGHT_DIM -> BRIGHT_DIM
        BRIGHT_BRIGHT -> BRIGHT_BRIGHT
        else -> BRIGHT_NORMAL
    }

    fun normalizeColor(raw: String?, fallback: String = DEFAULT_AVATAR_COLOR): String {
        val clean = raw?.trim().orEmpty()
        return if (HEX_COLOR_REGEX.matches(clean)) clean.lowercase() else fallback
    }

    fun normalizeName(raw: String?): String =
        raw?.trim()?.replace(WHITESPACE_REGEX, " ")?.take(MAX_NAME_LEN).orEmpty()

    fun clampWarmupMin(v: Int): Int = v.coerceIn(MIN_WARMUP_MIN, MAX_WARMUP_MIN)
    fun clampCooldownMin(v: Int): Int = v.coerceIn(MIN_COOLDOWN_MIN, MAX_COOLDOWN_MIN)
    fun clampWarmupKph(v: Double): Double =
        if (v.isFinite() && v > 0.0) v.coerceIn(MIN_WARMUP_KPH, MAX_WARMUP_KPH) else DEFAULT_WARMUP_KPH
    fun clampSleepMin(v: Int): Int = v.coerceIn(MIN_SLEEP_MIN, MAX_SLEEP_MIN)
    fun clampUiScale(v: Int): Int = v.coerceIn(MIN_UI_SCALE, MAX_UI_SCALE)

    /** Generates a clean ASCII slug from a person's display name (handles French accents). */
    fun slugify(name: String): String {
        val folded = buildString(name.length) {
            for (ch in name.lowercase()) {
                when (ch) {
                    'à', 'á', 'â', 'ã', 'ä', 'å' -> append('a')
                    'ç' -> append('c')
                    'è', 'é', 'ê', 'ë' -> append('e')
                    'ì', 'í', 'î', 'ï' -> append('i')
                    'ñ' -> append('n')
                    'ò', 'ó', 'ô', 'õ', 'ö' -> append('o')
                    'ù', 'ú', 'û', 'ü' -> append('u')
                    'ý', 'ÿ' -> append('y')
                    'œ' -> append("oe")
                    'æ' -> append("ae")
                    else -> append(ch)
                }
            }
        }
        return folded.replace(SLUG_REGEX, "_").trim('_').take(24).ifBlank { "walker" }
    }

    fun freshId(name: String, taken: Set<String>): String {
        val base = slugify(name)
        if (base !in taken) return base
        var n = 2
        while ("${base}_$n" in taken) n++
        return "${base}_$n"
    }
}

/** Shared console settings common to everyone on the treadmill. */
data class GlobalConfig(
    val language: String = AppConfigDefaults.DEFAULT_LANG,
    val allowGuest: Boolean = true,
    val brightness: String = AppConfigDefaults.DEFAULT_BRIGHTNESS,
    val sleepMin: Int = AppConfigDefaults.DEFAULT_SLEEP_MIN,
    val uiScale: Int = AppConfigDefaults.DEFAULT_UI_SCALE,
    val clock24h: Boolean = true,
    val extensions: Map<String, Any?> = emptyMap(),
) {
    fun normalized(): GlobalConfig = copy(
        language = AppConfigDefaults.normalizeLanguage(language),
        brightness = AppConfigDefaults.normalizeBrightness(brightness),
        sleepMin = AppConfigDefaults.clampSleepMin(sleepMin),
        uiScale = AppConfigDefaults.clampUiScale(uiScale),
    )

    /** Maps brightness preset to Android `WindowManager.LayoutParams.screenBrightness` (`0.25f`, `0.65f`, or `1.0f`). */
    fun brightnessFloat(): Float = when (AppConfigDefaults.normalizeBrightness(brightness)) {
        AppConfigDefaults.BRIGHT_DIM -> 0.25f
        AppConfigDefaults.BRIGHT_BRIGHT -> 1.0f
        else -> 0.65f
    }

    fun toMap(): Map<String, Any?> {
        val out = LinkedHashMap<String, Any?>()
        val n = normalized()
        out["language"] = n.language
        out["allowGuest"] = n.allowGuest
        out["brightness"] = n.brightness
        out["sleepMin"] = n.sleepMin
        out["uiScale"] = n.uiScale
        out["clock24h"] = n.clock24h
        if (extensions.isNotEmpty()) out["extensions"] = extensions
        return out
    }

    companion object {
        fun fromMap(map: Map<String, Any?>?): GlobalConfig {
            if (map == null) return GlobalConfig()
            return GlobalConfig(
                language = map.str("language", AppConfigDefaults.DEFAULT_LANG),
                allowGuest = map.bool("allowGuest", true),
                brightness = map.str("brightness", AppConfigDefaults.DEFAULT_BRIGHTNESS),
                sleepMin = map.int("sleepMin", AppConfigDefaults.DEFAULT_SLEEP_MIN),
                uiScale = map.int("uiScale", AppConfigDefaults.DEFAULT_UI_SCALE),
                clock24h = map.bool("clock24h", true),
                extensions = map.obj("extensions")?.let { LinkedHashMap(it) } ?: emptyMap(),
            ).normalized()
        }
    }
}

/** Stored per-person HR zone parameters (calculations live solely in `hr-zones.js`). */
data class HeartRateZoneConfig(
    val age: Int = 35,
    val maxHrFormula: String = "FOX",
    val customMaxHr: Int = 190,
    val restingHr: Int = 60,
    val lthr: Int = 0,
    val calculationMethod: String = "PERCENT_MAX",
    val zoneCount: Int = 5,
    val manualBoundsBpm: List<Int> = emptyList(),
) {
    fun normalized(): HeartRateZoneConfig {
        val cnt = zoneCount.coerceIn(3, 5)
        val normMethod = AppConfigDefaults.normalizeHrCalcMethod(calculationMethod)
        val cleanManual = if (manualBoundsBpm.size == cnt - 1 && AppConfigDefaults.isStrictlyIncreasingBounds(manualBoundsBpm)) {
            manualBoundsBpm
        } else {
            emptyList()
        }
        return copy(
            age = age.coerceIn(10, 100),
            maxHrFormula = AppConfigDefaults.normalizeMaxHrFormula(maxHrFormula),
            customMaxHr = customMaxHr.coerceIn(120, 230),
            restingHr = restingHr.coerceIn(30, 120),
            lthr = if (lthr > 0) lthr.coerceIn(80, 220) else 0,
            calculationMethod = if (normMethod == "MANUAL" && cleanManual.isEmpty()) "PERCENT_MAX" else normMethod,
            zoneCount = cnt,
            manualBoundsBpm = cleanManual,
        )
    }

    fun toMap(): Map<String, Any?> {
        val n = normalized()
        return linkedMapOf(
            "age" to n.age,
            "maxHrFormula" to n.maxHrFormula,
            "customMaxHr" to n.customMaxHr,
            "restingHr" to n.restingHr,
            "lthr" to n.lthr,
            "calculationMethod" to n.calculationMethod,
            "zoneCount" to n.zoneCount,
            "manualBoundsBpm" to n.manualBoundsBpm,
        )
    }

    companion object {
        fun fromMap(map: Map<String, Any?>?): HeartRateZoneConfig {
            if (map == null) return HeartRateZoneConfig()
            val manual = (map["manualBoundsBpm"] as? List<*>)
                ?.mapNotNull { (it as? Number)?.toInt() }
                ?: emptyList()
            return HeartRateZoneConfig(
                age = map.int("age", 35),
                maxHrFormula = map.str("maxHrFormula", "FOX"),
                customMaxHr = map.int("customMaxHr", 190),
                restingHr = map.int("restingHr", 60),
                lthr = map.int("lthr", 0),
                calculationMethod = map.str("calculationMethod", "PERCENT_MAX"),
                zoneCount = map.int("zoneCount", 5),
                manualBoundsBpm = manual,
            ).normalized()
        }
    }
}

/** Exclusive per-person heart-rate sensor pairing, source policy, and HR zones. */
data class HrPrefs(
    val source: String = AppConfigDefaults.DEFAULT_HR_SOURCE,
    val address: String = "",
    val name: String = "",
    val zoneConfig: HeartRateZoneConfig = HeartRateZoneConfig(),
) {
    val hasStrap: Boolean get() = address.isNotBlank()

    fun normalized(): HrPrefs = copy(
        source = AppConfigDefaults.normalizeHrSource(source),
        address = address.trim().uppercase().take(32),
        name = name.trim().take(40),
        zoneConfig = zoneConfig.normalized(),
    )

    fun toMap(): Map<String, Any?> {
        val n = normalized()
        return linkedMapOf(
            "source" to n.source,
            "address" to n.address,
            "name" to n.name,
            "zoneConfig" to n.zoneConfig.toMap(),
        )
    }

    companion object {
        fun fromMap(map: Map<String, Any?>?): HrPrefs {
            if (map == null) return HrPrefs()
            val zcMap = map.obj("zoneConfig")
            val zc = if (zcMap != null) {
                HeartRateZoneConfig.fromMap(zcMap)
            } else {
                // Backward compatibility with legacy flat zoneCount/zoneBounds/maxHr fields
                val legacyCnt = map.int("zoneCount", 5).coerceIn(3, 5)
                val legacyMax = map.int("maxHr", 190)
                val legacyBounds = (map["zoneBounds"] as? List<*>)?.mapNotNull { (it as? Number)?.toInt() } ?: emptyList()
                HeartRateZoneConfig(
                    maxHrFormula = if (map["maxHr"] != null) "MANUAL" else "FOX",
                    customMaxHr = legacyMax,
                    calculationMethod = if (legacyBounds.size == legacyCnt - 1 && AppConfigDefaults.isStrictlyIncreasingBounds(legacyBounds)) {
                        "MANUAL"
                    } else {
                        "PERCENT_MAX"
                    },
                    zoneCount = legacyCnt,
                    manualBoundsBpm = legacyBounds,
                ).normalized()
            }
            return HrPrefs(
                source = map.str("source", AppConfigDefaults.DEFAULT_HR_SOURCE),
                address = map.str("address", ""),
                name = map.str("name", ""),
                zoneConfig = zc,
            ).normalized()
        }
    }
}

/** Exclusive per-person warm-up and cool-down preferences (always stored in SI `km/h`). */
data class WorkoutPrefs(
    val warmupMin: Int = AppConfigDefaults.DEFAULT_WARMUP_MIN,
    val warmupKph: Double = AppConfigDefaults.DEFAULT_WARMUP_KPH,
    val cooldownMin: Int = AppConfigDefaults.DEFAULT_COOLDOWN_MIN,
) {
    val warmupMs: Long get() = AppConfigDefaults.clampWarmupMin(warmupMin) * 60_000L
    val cooldownMs: Long get() = AppConfigDefaults.clampCooldownMin(cooldownMin) * 60_000L

    fun normalized(): WorkoutPrefs = copy(
        warmupMin = AppConfigDefaults.clampWarmupMin(warmupMin),
        warmupKph = AppConfigDefaults.clampWarmupKph(warmupKph),
        cooldownMin = AppConfigDefaults.clampCooldownMin(cooldownMin),
    )

    fun toMap(): Map<String, Any?> {
        val n = normalized()
        return linkedMapOf(
            "warmupMin" to n.warmupMin,
            "warmupKph" to n.warmupKph,
            "cooldownMin" to n.cooldownMin,
        )
    }

    companion object {
        fun fromMap(map: Map<String, Any?>?): WorkoutPrefs {
            if (map == null) return WorkoutPrefs()
            return WorkoutPrefs(
                warmupMin = map.int("warmupMin", AppConfigDefaults.DEFAULT_WARMUP_MIN),
                warmupKph = map.dbl("warmupKph", AppConfigDefaults.DEFAULT_WARMUP_KPH),
                cooldownMin = map.int("cooldownMin", AppConfigDefaults.DEFAULT_COOLDOWN_MIN),
            ).normalized()
        }
    }
}

/** Lightweight summary of a completed workout stored per profile (including HR zone snapshot). */
data class WorkoutSession(
    val timestampMs: Long,
    val durationSec: Int,
    val distanceM: Double,
    val mode: String = "free",
    val hrMethod: String = "",
    val hrBoundsBpm: List<Int> = emptyList(),
    val hrZoneSecs: List<Int> = emptyList(),
) {
    fun normalized(): WorkoutSession = copy(
        durationSec = durationSec.coerceAtLeast(0),
        distanceM = if (distanceM.isFinite()) distanceM.coerceAtLeast(0.0) else 0.0,
        mode = mode.trim().take(24).ifBlank { "free" },
        hrMethod = hrMethod.trim().take(32),
        hrBoundsBpm = hrBoundsBpm.filter { it in 40..230 }.take(4),
        hrZoneSecs = hrZoneSecs.map { it.coerceAtLeast(0) }.take(5),
    )

    fun toMap(): Map<String, Any?> {
        val n = normalized()
        val out = LinkedHashMap<String, Any?>()
        out["timestampMs"] = n.timestampMs
        out["durationSec"] = n.durationSec
        out["distanceM"] = n.distanceM
        out["mode"] = n.mode
        if (n.hrMethod.isNotBlank()) out["hrMethod"] = n.hrMethod
        if (n.hrBoundsBpm.isNotEmpty()) out["hrBoundsBpm"] = n.hrBoundsBpm
        if (n.hrZoneSecs.isNotEmpty()) out["hrZoneSecs"] = n.hrZoneSecs
        return out
    }

    companion object {
        fun fromHrSnapshot(
            timestampMs: Long,
            durationSec: Int,
            distanceM: Double,
            mode: String?,
            hrSnapshotJson: String?,
        ): WorkoutSession {
            val rawSnap = hrSnapshotJson.orEmpty()
            val snap = if (rawSnap.isNotBlank()) JsonCodec.parseObject(rawSnap) else null
            val hrMethod = snap?.str("method", "") ?: ""
            val hrBounds = (snap?.get("boundsBpm") as? List<*>)
                ?.mapNotNull { (it as? Number)?.toInt() } ?: emptyList()
            val hrSecs = (snap?.get("zoneSecs") as? List<*>)
                ?.mapNotNull { (it as? Number)?.toInt() } ?: emptyList()
            return WorkoutSession(
                timestampMs = timestampMs,
                durationSec = durationSec,
                distanceM = distanceM,
                mode = mode.orEmpty(),
                hrMethod = hrMethod,
                hrBoundsBpm = hrBounds,
                hrZoneSecs = hrSecs,
            ).normalized()
        }

        fun fromMap(map: Map<String, Any?>): WorkoutSession? {
            val ts = (map["timestampMs"] as? Number)?.toLong() ?: return null
            val dur = map.int("durationSec", 0)
            if (ts <= 0L || dur <= 0) return null
            val dist = map.dbl("distanceM", 0.0)
            val mode = map.str("mode", "free")
            val bounds = (map["hrBoundsBpm"] as? List<*>)
                ?.mapNotNull { (it as? Number)?.toInt() } ?: emptyList()
            val zSecs = (map["hrZoneSecs"] as? List<*>)
                ?.mapNotNull { (it as? Number)?.toInt() } ?: emptyList()
            return WorkoutSession(ts, dur, dist, mode, map.str("hrMethod", ""), bounds, zSecs).normalized()
        }
    }
}

/** Complete, self-contained profile for one person using the treadmill. */
data class UserProfile(
    val id: String,
    val name: String,
    val color: String = AppConfigDefaults.DEFAULT_AVATAR_COLOR,
    val icon: String = "",
    val language: String = AppConfigDefaults.DEFAULT_LANG,
    val unitSystem: String = AppConfigDefaults.DEFAULT_UNIT_SYSTEM,
    val speedMode: String = AppConfigDefaults.DEFAULT_SPEED_MODE,
    val hudId: String = AppConfigDefaults.DEFAULT_HUD_ID,
    val centerView: String = AppConfigDefaults.DEFAULT_CENTER_VIEW,
    val hr: HrPrefs = HrPrefs(),
    val workout: WorkoutPrefs = WorkoutPrefs(),
    val history: List<WorkoutSession> = emptyList(),
    val extensions: Map<String, Any?> = emptyMap(),
) {
    val isGuest: Boolean get() = id == AppConfigDefaults.GUEST_ID

    fun normalized(): UserProfile = copy(
        name = if (isGuest) name.ifBlank { "Guest" } else AppConfigDefaults.normalizeName(name),
        color = AppConfigDefaults.normalizeColor(color),
        icon = icon.trim().take(24),
        language = AppConfigDefaults.normalizeLanguage(language),
        unitSystem = AppConfigDefaults.normalizeUnitSystem(unitSystem),
        speedMode = AppConfigDefaults.normalizeSpeedMode(speedMode),
        hudId = AppConfigDefaults.normalizeHudId(hudId),
        centerView = AppConfigDefaults.normalizeCenterView(centerView),
        hr = hr.normalized(),
        workout = workout.normalized(),
        history = history.take(30).map { it.normalized() },
    )

    /** Applies a partial JSON patch map (from WebView `saveProfileJson`) and returns a normalized profile. */
    fun applyPatch(patch: Map<String, Any?>): UserProfile {
        val curZc = hr.zoneConfig
        val zcPatch = patch["hrZoneConfig"] as? Map<*, *>
        val nextZc = if (zcPatch != null) {
            @Suppress("UNCHECKED_CAST")
            val zm = zcPatch as Map<String, Any?>
            val manualRaw = if ("manualBoundsBpm" in zm) {
                (zm["manualBoundsBpm"] as? List<*>)?.mapNotNull { (it as? Number)?.toInt() } ?: curZc.manualBoundsBpm
            } else {
                curZc.manualBoundsBpm
            }
            curZc.copy(
                age = if ("age" in zm) zm.int("age", curZc.age) else curZc.age,
                maxHrFormula = if ("maxHrFormula" in zm) zm.str("maxHrFormula", curZc.maxHrFormula) else curZc.maxHrFormula,
                customMaxHr = if ("customMaxHr" in zm) zm.int("customMaxHr", curZc.customMaxHr) else curZc.customMaxHr,
                restingHr = if ("restingHr" in zm) zm.int("restingHr", curZc.restingHr) else curZc.restingHr,
                lthr = if ("lthr" in zm) zm.int("lthr", curZc.lthr) else curZc.lthr,
                calculationMethod = if ("calculationMethod" in zm) zm.str("calculationMethod", curZc.calculationMethod) else curZc.calculationMethod,
                zoneCount = if ("zoneCount" in zm) zm.int("zoneCount", curZc.zoneCount) else curZc.zoneCount,
                manualBoundsBpm = manualRaw,
            ).normalized()
        } else {
            curZc
        }
        val nextHr = hr.copy(
            source = if ("hrSource" in patch) patch.str("hrSource", hr.source) else hr.source,
            zoneConfig = nextZc,
        ).normalized()
        val nextWorkout = workout.copy(
            warmupMin = if ("warmupMin" in patch) patch.int("warmupMin", workout.warmupMin) else workout.warmupMin,
            warmupKph = if ("warmupKph" in patch) patch.dbl("warmupKph", workout.warmupKph) else workout.warmupKph,
            cooldownMin = if ("cooldownMin" in patch) patch.int("cooldownMin", workout.cooldownMin) else workout.cooldownMin,
        )
        val hudPrefsPatch = patch["hudPrefs"] as? Map<*, *>
        val nextExtensions: Map<String, Any?> = if (hudPrefsPatch != null) {
            val extOut = LinkedHashMap(extensions)
            val existingHudPrefs = extOut["hudPrefs"] as? Map<*, *>
            val mergedAll = LinkedHashMap<String, Any?>()
            if (existingHudPrefs != null) {
                for ((ek, ev) in existingHudPrefs) {
                    val ekStr = ek as? String ?: continue
                    if (ev is Map<*, *>) {
                        val copySub = LinkedHashMap<String, Any?>()
                        for ((sk, sv) in ev) {
                            if (sk is String) copySub[sk] = sv
                        }
                        if (copySub.isNotEmpty()) mergedAll[ekStr] = copySub
                    }
                }
            }
            for ((rawHudId, rawSub) in hudPrefsPatch) {
                val hudKey = (rawHudId as? String)?.trim()?.lowercase().orEmpty()
                if (!AppConfigDefaults.isValidHudId(hudKey)) continue
                val subPatch = rawSub as? Map<*, *> ?: continue
                if (hudKey !in mergedAll && mergedAll.size >= AppConfigDefaults.MAX_HUD_PREF_HUDS) continue
                @Suppress("UNCHECKED_CAST")
                val targetSub = (mergedAll[hudKey] as? LinkedHashMap<String, Any?>) ?: LinkedHashMap()
                for ((rk, rv) in subPatch) {
                    val k = (rk as? String)?.trim().orEmpty()
                    if (!AppConfigDefaults.PREF_KEY_REGEX.matches(k)) continue
                    if (rv == null) {
                        targetSub.remove(k)
                        continue
                    }
                    if (k !in targetSub && targetSub.size >= AppConfigDefaults.MAX_HUD_PREF_KEYS) continue
                    val cleanVal: Any? = when (rv) {
                        is Boolean -> rv
                        is Int -> rv
                        is Long -> if (rv in Int.MIN_VALUE..Int.MAX_VALUE) rv.toInt() else rv
                        is Number -> {
                            val d = rv.toDouble()
                            if (!d.isFinite()) null
                            else if (d == d.toInt().toDouble()) d.toInt()
                            else d
                        }
                        is String -> rv.trim().take(32)
                        else -> null
                    }
                    if (cleanVal != null) targetSub[k] = cleanVal
                }
                if (targetSub.isNotEmpty()) mergedAll[hudKey] = targetSub
                else mergedAll.remove(hudKey)
            }
            if (mergedAll.isNotEmpty()) extOut["hudPrefs"] = mergedAll
            else extOut.remove("hudPrefs")
            extOut
        } else {
            extensions
        }
        return copy(
            name = if ("name" in patch) patch.str("name", name) else name,
            color = if ("color" in patch) patch.str("color", color) else color,
            icon = if ("icon" in patch) patch.str("icon", icon) else icon,
            language = if ("language" in patch) patch.str("language", language) else language,
            unitSystem = if ("unitSystem" in patch) patch.str("unitSystem", unitSystem) else unitSystem,
            speedMode = if ("speedMode" in patch) patch.str("speedMode", speedMode) else speedMode,
            hudId = if ("hudId" in patch) patch.str("hudId", hudId) else hudId,
            centerView = if ("centerView" in patch) patch.str("centerView", centerView) else centerView,
            hr = nextHr,
            workout = nextWorkout,
            extensions = nextExtensions,
        ).normalized()
    }

    fun toMap(): Map<String, Any?> {
        val n = normalized()
        val out = LinkedHashMap<String, Any?>()
        out["id"] = n.id
        out["name"] = n.name
        out["color"] = n.color
        out["icon"] = n.icon
        out["language"] = n.language
        out["unitSystem"] = n.unitSystem
        out["speedMode"] = n.speedMode
        out["hudId"] = n.hudId
        out["centerView"] = n.centerView
        out["isGuest"] = n.isGuest
        out["hr"] = n.hr.toMap()
        out["workout"] = n.workout.toMap()
        if (n.history.isNotEmpty()) out["history"] = n.history.map { it.toMap() }
        if (extensions.isNotEmpty()) out["extensions"] = extensions
        return out
    }

    companion object {
        fun guest(language: String = AppConfigDefaults.DEFAULT_LANG): UserProfile = UserProfile(
            id = AppConfigDefaults.GUEST_ID,
            name = "Guest",
            color = "#7f92c4",
            language = AppConfigDefaults.normalizeLanguage(language),
            unitSystem = AppConfigDefaults.DEFAULT_UNIT_SYSTEM,
            speedMode = AppConfigDefaults.DEFAULT_SPEED_MODE,
            hudId = AppConfigDefaults.DEFAULT_HUD_ID,
            hr = HrPrefs(source = AppConfigDefaults.HR_AUTO, address = "", name = ""),
            workout = WorkoutPrefs(),
        )

        fun fromMap(map: Map<String, Any?>, takenIds: Set<String>): UserProfile? {
            val name = AppConfigDefaults.normalizeName(map.str("name", ""))
            if (name.isBlank()) return null
            val rawId = map.str("id", "").trim()
            val id = if (rawId.isNotBlank() && rawId != AppConfigDefaults.GUEST_ID && rawId !in takenIds) {
                rawId
            } else {
                AppConfigDefaults.freshId(name, takenIds)
            }
            return UserProfile(
                id = id,
                name = name,
                color = map.str("color", AppConfigDefaults.DEFAULT_AVATAR_COLOR),
                icon = map.str("icon", ""),
                language = map.str("language", AppConfigDefaults.DEFAULT_LANG),
                unitSystem = map.str("unitSystem", AppConfigDefaults.DEFAULT_UNIT_SYSTEM),
                speedMode = map.str("speedMode", AppConfigDefaults.DEFAULT_SPEED_MODE),
                hudId = map.str("hudId", AppConfigDefaults.DEFAULT_HUD_ID),
                centerView = map.str("centerView", AppConfigDefaults.DEFAULT_CENTER_VIEW),
                hr = HrPrefs.fromMap(map.obj("hr")),
                workout = WorkoutPrefs.fromMap(map.obj("workout")),
                history = (map["history"] as? List<*>)
                    ?.mapNotNull { (it as? Map<*, *>)?.let { m ->
                        @Suppress("UNCHECKED_CAST")
                        WorkoutSession.fromMap(m as Map<String, Any?>)
                    } } ?: emptyList(),
                extensions = map.obj("extensions")?.let { LinkedHashMap(it) } ?: emptyMap(),
            ).normalized()
        }
    }
}

/** Root persisted JSON document with explicit `schemaVersion` for safe future migrations. */
data class AppDocument(
    val schemaVersion: Int = AppConfigDefaults.SCHEMA_VERSION,
    val global: GlobalConfig = GlobalConfig(),
    val profiles: List<UserProfile> = emptyList(),
    val extensions: Map<String, Any?> = emptyMap(),
) {
    fun toMap(): Map<String, Any?> {
        val out = LinkedHashMap<String, Any?>()
        out["schemaVersion"] = schemaVersion
        out["global"] = global.toMap()
        out["profiles"] = profiles.map { it.toMap() }
        if (extensions.isNotEmpty()) out["extensions"] = extensions
        return out
    }

    fun toJson(indent: Int = 2): String = JsonCodec.stringify(toMap(), indent)

    companion object {
        fun fromJson(raw: String): AppDocument? {
            val root = JsonCodec.parseObject(raw) ?: return null
            val schema = root.int("schemaVersion", AppConfigDefaults.SCHEMA_VERSION)
            val global = GlobalConfig.fromMap(root.obj("global"))
            val rawProfiles = root.arr("profiles").orEmpty()
            val takenIds = LinkedHashSet<String>()
            val seenNames = LinkedHashSet<String>()
            val profiles = ArrayList<UserProfile>(rawProfiles.size)
            for (item in rawProfiles) {
                @Suppress("UNCHECKED_CAST")
                val m = item as? Map<String, Any?> ?: continue
                val p = UserProfile.fromMap(m, takenIds) ?: continue
                val lowerName = p.name.lowercase()
                if (lowerName in seenNames) continue
                takenIds.add(p.id)
                seenNames.add(lowerName)
                profiles.add(p)
            }
            val ext = root.obj("extensions")?.let { LinkedHashMap(it) } ?: emptyMap()
            return AppDocument(
                schemaVersion = if (schema > 0) schema else AppConfigDefaults.SCHEMA_VERSION,
                global = global,
                profiles = profiles,
                extensions = ext,
            )
        }
    }
}
