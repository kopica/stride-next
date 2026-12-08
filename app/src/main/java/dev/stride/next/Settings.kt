package dev.stride.next

import android.content.Context
import android.content.SharedPreferences
import android.view.WindowManager
import org.json.JSONArray
import org.json.JSONObject

/**
 * Lean preferences store for STRIDE Next: walkers (with per-person speedUnit),
 * heart-rate strap pairing, deck warm-up/cool-down, and display settings.
 */
class Settings(context: Context) {

    private val prefs: SharedPreferences =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    /** In-memory speed display unit for Guest walks ("kph", "pace", "mph"). */
    @Volatile private var guestSpeedUnit = "kph"

    companion object {
        const val PREFS_NAME = "stride_next"

        const val PEOPLE = "people"
        const val DEFAULT_WALKER = "default_walker"
        const val ALLOW_GUEST = "allow_guest"
        const val LANGUAGE = "language"       // "fr" | "en"
        const val WARMUP_MIN = "warmup_min"
        const val COOLDOWN_MIN = "cooldown_min"
        const val WARMUP_KPH = "warmup_kph"
        const val HR_SOURCE = "hr_source"     // "auto" | "strap" | "grips"
        const val HR_ADDR = "hr_addr"
        const val HR_NAME = "hr_name"
        const val SLEEP_MIN = "sleep_min"
        const val BRIGHTNESS = "brightness"   // "dim" | "normal" | "bright"
        const val UI_SCALE = "ui_scale"       // 85..125
    }

    data class Person(
        val id: String,
        val name: String,
        val speedUnit: String = "kph",
    ) {
        fun json(): JSONObject = JSONObject()
            .put("id", id)
            .put("name", name)
            .put("speed_unit", speedUnit)
    }

    private fun freshId(name: String, taken: Set<String>): String {
        val base = name.lowercase().replace(Regex("[^a-z0-9]+"), "_").trim('_').ifBlank { "walker" }
        if (base !in taken) return base
        var n = 2
        while ("${base}_$n" in taken) n++
        return "${base}_$n"
    }

    fun people(): List<Person> {
        val raw = prefs.getString(PEOPLE, null) ?: return emptyList()
        return try {
            val arr = JSONArray(raw)
            (0 until arr.length()).map { i ->
                val o = arr.getJSONObject(i)
                val name = o.getString("name")
                Person(
                    id = o.optString("id").ifBlank {
                        name.lowercase().replace(Regex("[^a-z0-9]+"), "_").trim('_')
                    },
                    name = name,
                    speedUnit = o.optString("speed_unit", "kph").ifBlank { "kph" },
                )
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    fun savePeople(list: List<Person>) {
        prefs.edit().putString(
            PEOPLE, JSONArray().apply { list.forEach { put(it.json()) } }.toString()
        ).apply()
        if (list.none { it.name == defaultWalker() }) {
            prefs.edit().putString(DEFAULT_WALKER, "").apply()
        }
    }

    fun addPerson(name: String): Person? {
        val clean = name.trim().take(20)
        if (clean.isBlank()) return null
        val list = people().toMutableList()
        if (list.any { it.name.equals(clean, ignoreCase = true) }) return null
        val p = Person(
            id = freshId(clean, list.map { it.id }.toSet()),
            name = clean,
        )
        list += p
        savePeople(list)
        return p
    }

    fun speedUnitFor(walker: String): String {
        val p = people().firstOrNull { it.name == walker }
        return p?.speedUnit ?: guestSpeedUnit
    }

    fun saveSpeedUnit(walker: String, unit: String) {
        if (unit != "kph" && unit != "pace" && unit != "mph") return
        val list = people()
        if (walker.isNotBlank() && list.any { it.name == walker }) {
            savePeople(list.map { if (it.name == walker) it.copy(speedUnit = unit) else it })
        } else {
            guestSpeedUnit = unit
        }
    }

    fun defaultWalker(): String = prefs.getString(DEFAULT_WALKER, "") ?: ""
    fun allowGuest(): Boolean = prefs.getBoolean(ALLOW_GUEST, true)
    fun language(): String = if (prefs.getString(LANGUAGE, "fr") == "en") "en" else "fr"

    fun warmupMin(): Int = prefs.getInt(WARMUP_MIN, 2).coerceIn(0, 5)
    fun warmupMs(): Long = warmupMin() * 60_000L
    fun cooldownMin(): Int = prefs.getInt(COOLDOWN_MIN, 2).coerceIn(0, 5)
    fun cooldownMs(): Long = cooldownMin() * 60_000L
    fun warmupKph(): Double = prefs.getFloat(WARMUP_KPH, 3.0f).toDouble().coerceIn(1.6, 6.0)

    fun hrSource(): String = prefs.getString(HR_SOURCE, "auto") ?: "auto"
    fun hrAddr(): String = prefs.getString(HR_ADDR, "") ?: ""
    fun hrName(): String = prefs.getString(HR_NAME, "") ?: ""

    fun saveStrap(addr: String, name: String) {
        prefs.edit().putString(HR_ADDR, addr).putString(HR_NAME, name).apply()
    }

    fun forgetStrap() {
        prefs.edit().remove(HR_ADDR).remove(HR_NAME).apply()
    }

    fun sleepMin(): Int = prefs.getInt(SLEEP_MIN, 5).coerceIn(0, 60)
    fun uiScale(): Int = prefs.getInt(UI_SCALE, 100).coerceIn(85, 125)
    fun brightnessRaw(): String = prefs.getString(BRIGHTNESS, "normal") ?: "normal"
    fun brightness(): Float = when (brightnessRaw()) {
        "dim" -> 0.25f
        "bright" -> 1.0f
        else -> WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
    }

    fun set(key: String, value: String) {
        val e = prefs.edit()
        when (key) {
            DEFAULT_WALKER, LANGUAGE, HR_SOURCE, BRIGHTNESS -> e.putString(key, value)
            ALLOW_GUEST -> e.putBoolean(key, value.toBoolean())
            WARMUP_MIN, COOLDOWN_MIN, SLEEP_MIN, UI_SCALE ->
                value.toIntOrNull()?.let { e.putInt(key, it) }
            WARMUP_KPH -> value.toFloatOrNull()?.let { e.putFloat(key, it) }
        }
        e.apply()
    }

    fun resetSettings() {
        val savedPeople = prefs.getString(PEOPLE, null)
        prefs.edit().clear().apply {
            if (savedPeople != null) putString(PEOPLE, savedPeople)
        }.apply()
    }

    fun json(): JSONObject = JSONObject()
        .put("people", JSONArray().apply { people().forEach { put(it.json()) } })
        .put(DEFAULT_WALKER, defaultWalker())
        .put(ALLOW_GUEST, allowGuest())
        .put(LANGUAGE, language())
        .put(WARMUP_MIN, warmupMin())
        .put(COOLDOWN_MIN, cooldownMin())
        .put(WARMUP_KPH, warmupKph())
        .put(HR_SOURCE, hrSource())
        .put(HR_ADDR, hrAddr())
        .put(HR_NAME, hrName())
        .put(SLEEP_MIN, sleepMin())
        .put(BRIGHTNESS, brightnessRaw())
        .put(UI_SCALE, uiScale())
}
