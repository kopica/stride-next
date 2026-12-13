package dev.stride.next.data

import android.content.Context
import dev.stride.next.Settings
import dev.stride.next.data.JsonCodec.str
import java.io.File

/** Snapshot of legacy flat `SharedPreferences("stride_next")` used for one-time migration. */
data class LegacySettingsSnapshot(
    val people: List<LegacyPerson> = emptyList(),
    val defaultWalker: String = "",
    val allowGuest: Boolean = true,
    val language: String = AppConfigDefaults.DEFAULT_LANG,
    val warmupMin: Int = AppConfigDefaults.DEFAULT_WARMUP_MIN,
    val cooldownMin: Int = AppConfigDefaults.DEFAULT_COOLDOWN_MIN,
    val warmupKph: Double = AppConfigDefaults.DEFAULT_WARMUP_KPH,
    val hrSource: String = AppConfigDefaults.DEFAULT_HR_SOURCE,
    val hrAddr: String = "",
    val hrName: String = "",
    val sleepMin: Int = AppConfigDefaults.DEFAULT_SLEEP_MIN,
    val brightness: String = AppConfigDefaults.DEFAULT_BRIGHTNESS,
    val uiScale: Int = AppConfigDefaults.DEFAULT_UI_SCALE,
) {
    data class LegacyPerson(
        val id: String,
        val name: String,
        val speedUnit: String = "kph",
    )
}

/** Persistence abstraction so [ProfileRepository] is 100% pure-JVM testable. */
interface ConfigStore {
    fun readDocument(): String?
    fun writeDocument(json: String)
    fun readLegacySnapshot(): LegacySettingsSnapshot? = null
}

/**
 * Atomic on-disk JSON store (`filesDir/app_config_v1.json`) with automatic one-time
 * read of legacy `SharedPreferences("stride_next")` when upgrading from UI v1.
 */
class AndroidConfigStore(context: Context) : ConfigStore {

    companion object {
        const val FILE_NAME = "app_config_v1.json"
    }

    private val appContext = context.applicationContext
    private val file = File(appContext.filesDir, FILE_NAME)
    private val tmpFile = File(appContext.filesDir, "$FILE_NAME.tmp")

    override fun readDocument(): String? = try {
        if (file.isFile) file.readText(Charsets.UTF_8) else null
    } catch (_: Exception) {
        null
    }

    override fun writeDocument(json: String) {
        try {
            file.parentFile?.mkdirs()
            tmpFile.writeText(json, Charsets.UTF_8)
            if (!tmpFile.renameTo(file)) {
                file.writeText(json, Charsets.UTF_8)
                tmpFile.delete()
            }
        } catch (_: Exception) {
            // Best-effort fallback
            try { file.writeText(json, Charsets.UTF_8) } catch (_: Exception) {}
        }
    }

    override fun readLegacySnapshot(): LegacySettingsSnapshot? {
        val prefs = appContext.getSharedPreferences(Settings.PREFS_NAME, Context.MODE_PRIVATE)
        if (prefs.all.isEmpty()) return null

        val legacyPeople = ArrayList<LegacySettingsSnapshot.LegacyPerson>()
        val rawPeople = prefs.getString(Settings.PEOPLE, null)
        if (!rawPeople.isNullOrBlank()) {
            val arr = JsonCodec.parseArray(rawPeople).orEmpty()
            for (item in arr) {
                @Suppress("UNCHECKED_CAST")
                val m = item as? Map<String, Any?> ?: continue
                val name = m.str("name", "").trim()
                if (name.isBlank()) continue
                legacyPeople.add(
                    LegacySettingsSnapshot.LegacyPerson(
                        id = m.str("id", ""),
                        name = name,
                        speedUnit = m.str("speed_unit", "kph"),
                    )
                )
            }
        }

        return LegacySettingsSnapshot(
            people = legacyPeople,
            defaultWalker = prefs.getString(Settings.DEFAULT_WALKER, "") ?: "",
            allowGuest = prefs.getBoolean(Settings.ALLOW_GUEST, true),
            language = prefs.getString(Settings.LANGUAGE, AppConfigDefaults.DEFAULT_LANG)
                ?: AppConfigDefaults.DEFAULT_LANG,
            warmupMin = prefs.getInt(Settings.WARMUP_MIN, AppConfigDefaults.DEFAULT_WARMUP_MIN),
            cooldownMin = prefs.getInt(Settings.COOLDOWN_MIN, AppConfigDefaults.DEFAULT_COOLDOWN_MIN),
            warmupKph = prefs.getFloat(Settings.WARMUP_KPH, AppConfigDefaults.DEFAULT_WARMUP_KPH.toFloat()).toDouble(),
            hrSource = prefs.getString(Settings.HR_SOURCE, AppConfigDefaults.DEFAULT_HR_SOURCE)
                ?: AppConfigDefaults.DEFAULT_HR_SOURCE,
            hrAddr = prefs.getString(Settings.HR_ADDR, "") ?: "",
            hrName = prefs.getString(Settings.HR_NAME, "") ?: "",
            sleepMin = prefs.getInt(Settings.SLEEP_MIN, AppConfigDefaults.DEFAULT_SLEEP_MIN),
            brightness = prefs.getString(Settings.BRIGHTNESS, AppConfigDefaults.DEFAULT_BRIGHTNESS)
                ?: AppConfigDefaults.DEFAULT_BRIGHTNESS,
            uiScale = prefs.getInt(Settings.UI_SCALE, AppConfigDefaults.DEFAULT_UI_SCALE),
        )
    }
}

/**
 * Thread-safe repository owning [AppDocument] persistence, profile CRUD,
 * per-person isolation, ephemeral Guest state, and legacy migration.
 */
class ProfileRepository(private val store: ConfigStore) {

    private val lock = Any()
    private var doc: AppDocument
    private var guest: UserProfile

    init {
        doc = loadOrMigrate()
        guest = UserProfile.guest(doc.global.language)
    }

    private fun loadOrMigrate(): AppDocument {
        val raw = store.readDocument()
        if (!raw.isNullOrBlank()) {
            val parsed = AppDocument.fromJson(raw)
            if (parsed != null) return parsed
        }
        val legacy = store.readLegacySnapshot()
        if (legacy != null) {
            val migrated = migrateFromLegacy(legacy)
            store.writeDocument(migrated.toJson())
            return migrated
        }
        return AppDocument()
    }

    private fun migrateFromLegacy(legacy: LegacySettingsSnapshot): AppDocument {
        val global = GlobalConfig(
            language = legacy.language,
            allowGuest = legacy.allowGuest,
            brightness = legacy.brightness,
            sleepMin = legacy.sleepMin,
            uiScale = legacy.uiScale,
            clock24h = true,
        ).normalized()

        val defaultWorkout = WorkoutPrefs(
            warmupMin = legacy.warmupMin,
            warmupKph = legacy.warmupKph,
            cooldownMin = legacy.cooldownMin,
        ).normalized()

        val takenIds = LinkedHashSet<String>()
        val seenNames = LinkedHashSet<String>()
        val profiles = ArrayList<UserProfile>(legacy.people.size)

        // Only attach a legacy single strap to one unambiguous owner so we never
        // leak one user's chest strap onto other household profiles.
        val strapOwnerName = when {
            legacy.hrAddr.isBlank() -> null
            legacy.defaultWalker.isNotBlank() &&
                legacy.people.any { it.name.equals(legacy.defaultWalker, ignoreCase = true) } ->
                legacy.defaultWalker
            legacy.people.size == 1 -> legacy.people.first().name
            else -> null
        }

        for ((idx, lp) in legacy.people.withIndex()) {
            val cleanName = AppConfigDefaults.normalizeName(lp.name)
            if (cleanName.isBlank() || cleanName.lowercase() in seenNames) continue
            val id = if (lp.id.isNotBlank() && lp.id != AppConfigDefaults.GUEST_ID && lp.id !in takenIds) {
                lp.id
            } else {
                AppConfigDefaults.freshId(cleanName, takenIds)
            }
            val (unitSystem, speedMode) = when (lp.speedUnit.trim().lowercase()) {
                "mph" -> AppConfigDefaults.UNIT_IMPERIAL to AppConfigDefaults.SPEED_MODE_SPEED
                "pace" -> AppConfigDefaults.UNIT_METRIC to AppConfigDefaults.SPEED_MODE_PACE
                else -> AppConfigDefaults.UNIT_METRIC to AppConfigDefaults.SPEED_MODE_SPEED
            }
            val getsStrap = strapOwnerName != null && cleanName.equals(strapOwnerName, ignoreCase = true)
            val hr = if (getsStrap) {
                HrPrefs(source = legacy.hrSource, address = legacy.hrAddr, name = legacy.hrName).normalized()
            } else {
                HrPrefs(source = AppConfigDefaults.HR_AUTO, address = "", name = "")
            }
            takenIds.add(id)
            seenNames.add(cleanName.lowercase())
            profiles.add(
                UserProfile(
                    id = id,
                    name = cleanName,
                    color = AppConfigDefaults.AVATAR_PALETTE[idx % AppConfigDefaults.AVATAR_PALETTE.size],
                    language = global.language,
                    unitSystem = unitSystem,
                    speedMode = speedMode,
                    hudId = AppConfigDefaults.DEFAULT_HUD_ID,
                    hr = hr,
                    workout = defaultWorkout,
                ).normalized()
            )
        }

        return AppDocument(
            schemaVersion = AppConfigDefaults.SCHEMA_VERSION,
            global = global,
            profiles = profiles,
        )
    }

    private fun persistLocked() {
        store.writeDocument(doc.toJson())
    }

    fun document(): AppDocument = synchronized(lock) { doc }
    fun global(): GlobalConfig = synchronized(lock) { doc.global }
    fun profiles(): List<UserProfile> = synchronized(lock) { doc.profiles }

    fun profileById(id: String): UserProfile? = synchronized(lock) {
        if (id == AppConfigDefaults.GUEST_ID) {
            if (doc.global.allowGuest) guest else null
        } else {
            doc.profiles.firstOrNull { it.id == id }
        }
    }

    fun guestProfile(): UserProfile = synchronized(lock) { guest }

    /** Resets the ephemeral in-memory Guest profile back to defaults (in current global language). */
    fun resetGuest(): UserProfile = synchronized(lock) {
        guest = UserProfile.guest(doc.global.language)
        guest
    }

    fun updateGlobal(transform: (GlobalConfig) -> GlobalConfig): GlobalConfig = synchronized(lock) {
        val next = transform(doc.global).normalized()
        doc = doc.copy(global = next)
        persistLocked()
        next
    }

    fun resetGlobal(keepProfiles: Boolean = true): AppDocument = synchronized(lock) {
        doc = AppDocument(
            schemaVersion = AppConfigDefaults.SCHEMA_VERSION,
            global = GlobalConfig(),
            profiles = if (keepProfiles) doc.profiles else emptyList(),
        )
        guest = UserProfile.guest(doc.global.language)
        persistLocked()
        doc
    }

    fun addProfile(name: String, color: String? = null): UserProfile? = synchronized(lock) {
        val clean = AppConfigDefaults.normalizeName(name)
        if (clean.isBlank()) return null
        if (doc.profiles.any { it.name.equals(clean, ignoreCase = true) }) return null

        val takenIds = doc.profiles.map { it.id }.toSet()
        val id = AppConfigDefaults.freshId(clean, takenIds)
        val autoColor = AppConfigDefaults.AVATAR_PALETTE[doc.profiles.size % AppConfigDefaults.AVATAR_PALETTE.size]
        val profile = UserProfile(
            id = id,
            name = clean,
            color = AppConfigDefaults.normalizeColor(color, autoColor),
            language = doc.global.language,
        ).normalized()
        doc = doc.copy(profiles = doc.profiles + profile)
        persistLocked()
        profile
    }

    fun renameProfile(id: String, newName: String): UserProfile? = synchronized(lock) {
        if (id == AppConfigDefaults.GUEST_ID) return null
        val clean = AppConfigDefaults.normalizeName(newName)
        if (clean.isBlank()) return null
        val idx = doc.profiles.indexOfFirst { it.id == id }
        if (idx < 0) return null
        if (doc.profiles.any { it.id != id && it.name.equals(clean, ignoreCase = true) }) return null

        val updated = doc.profiles[idx].copy(name = clean).normalized()
        val nextList = doc.profiles.toMutableList().apply { set(idx, updated) }
        doc = doc.copy(profiles = nextList)
        persistLocked()
        updated
    }

    fun removeProfile(id: String): Boolean = synchronized(lock) {
        if (id == AppConfigDefaults.GUEST_ID) return false
        val nextList = doc.profiles.filterNot { it.id == id }
        if (nextList.size == doc.profiles.size) return false
        doc = doc.copy(profiles = nextList)
        persistLocked()
        true
    }

    /**
     * Updates a single person's exclusive settings (or the in-memory Guest profile).
     * Never mutates `id` or allows duplicate display names.
     */
    fun updateProfile(id: String, transform: (UserProfile) -> UserProfile): UserProfile? = synchronized(lock) {
        if (id == AppConfigDefaults.GUEST_ID) {
            if (!doc.global.allowGuest) return null
            val next = transform(guest).copy(id = AppConfigDefaults.GUEST_ID, name = "Guest").normalized()
            guest = next
            return next
        }
        val idx = doc.profiles.indexOfFirst { it.id == id }
        if (idx < 0) return null
        val current = doc.profiles[idx]
        val candidate = transform(current).copy(id = current.id).normalized()
        val finalName = if (candidate.name.isBlank() ||
            doc.profiles.any { it.id != current.id && it.name.equals(candidate.name, ignoreCase = true) }
        ) current.name else candidate.name
        val updated = candidate.copy(name = finalName).normalized()
        val nextList = doc.profiles.toMutableList().apply { set(idx, updated) }
        doc = doc.copy(profiles = nextList)
        persistLocked()
        updated
    }

    /**
     * Pairs a BLE heart-rate strap exclusively to [profileId].
     * If the profile's HR source was `"grips"`, promotes it to `"auto"` so the
     * newly paired strap is immediately active.
     */
    fun pairHeartRateStrap(profileId: String, address: String, name: String): UserProfile? {
        val cleanAddr = address.trim().uppercase().take(32)
        if (cleanAddr.isBlank()) return null
        val cleanName = name.trim().take(40).ifBlank { cleanAddr }
        return updateProfile(profileId) { p ->
            val nextSource = if (p.hr.source == AppConfigDefaults.HR_GRIPS) {
                AppConfigDefaults.HR_AUTO
            } else {
                p.hr.source
            }
            p.copy(hr = HrPrefs(source = nextSource, address = cleanAddr, name = cleanName))
        }
    }

    /** Removes the paired BLE heart-rate strap from [profileId] only. */
    fun forgetHeartRateStrap(profileId: String): UserProfile? =
        updateProfile(profileId) { p ->
            p.copy(hr = p.hr.copy(address = "", name = ""))
        }

    /** Serializes the full state (including current Guest profile if allowed) for WebView bridges. */
    fun exportJson(): String = synchronized(lock) {
        val root = LinkedHashMap<String, Any?>(doc.toMap())
        if (doc.global.allowGuest) {
            root["guest"] = guest.toMap()
        }
        JsonCodec.stringify(root, indent = 0)
    }
}
