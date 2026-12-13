package dev.stride.next.bridge

import android.webkit.JavascriptInterface
import dev.stride.next.core.TreadmillBox
import dev.stride.next.data.AppConfigDefaults
import dev.stride.next.data.JsonCodec
import dev.stride.next.data.JsonCodec.bool
import dev.stride.next.data.JsonCodec.dbl
import dev.stride.next.data.JsonCodec.int
import dev.stride.next.data.JsonCodec.str
import dev.stride.next.data.ProfileRepository
import dev.stride.next.data.UserProfile
import dev.stride.next.session.SessionCoordinator
import java.util.Locale

/**
 * Host callbacks implemented by [dev.stride.next.MainActivity] (or a fake in JVM tests)
 * so [AppBridge] stays decoupled from Android Activity / WebView / PhysicalLab internals.
 */
interface BridgeHost {
    fun applyBrightness()
    fun dimScreen(on: Boolean)
    fun requestHrScan()
    fun quitApp()
    fun buildMetadata(): Map<String, Any?>

    // « Test développeur » observer hooks (PhysicalLab)
    fun labScenarios(): String
    fun labBuild(): String
    fun labAutostart(): String
    fun labStartRun(ids: String, language: String): String
    fun labBegin(id: String)
    fun labMark(text: String)
    fun labEnd(id: String, resultJson: String)
    fun labFinish(summaryJson: String): String
    fun labReports(): String
}

/**
 * Unified WebView JavaScript bridge (`window.Stride`) for STRIDE Next UI v2.
 *
 * Strictly adheres to Zone B boundaries (`docs/BOX_CONTRACT.md`):
 * - All motor / USB interactions go through [TreadmillBox] or [SessionCoordinator].
 * - All settings & profile mutations go through [ProfileRepository] with strict
 *   per-person isolation.
 * - Keeps thin legacy v1 compatibility shims during the incremental migration
 *   (Steps 2 -> 3) so the APK remains runnable at every single step.
 */
class AppBridge(
    private val box: TreadmillBox,
    private val repo: ProfileRepository,
    private val coordinator: SessionCoordinator,
    private val host: BridgeHost,
) {

    // =========================================================================
    // V2 Structured App State & Global Settings (Home + Shared Console)
    // =========================================================================

    @JavascriptInterface
    fun appStateJson(): String = JsonCodec.stringify(buildAppStateMap())

    private fun buildAppStateMap(): Map<String, Any?> {
        val doc = repo.document()
        val active = coordinator.activeProfile()
        val out = LinkedHashMap<String, Any?>()
        out["schemaVersion"] = doc.schemaVersion
        out["global"] = doc.global.toMap()
        out["profiles"] = doc.profiles.map { it.toMap() }
        if (doc.global.allowGuest) {
            out["guest"] = repo.guestProfile().toMap()
        }
        out["activeProfileId"] = active?.id
        out["activeProfile"] = active?.toMap()
        out["activeLanguage"] = coordinator.activeLanguage()
        out["usbState"] = box.usbState().name
        out["usbError"] = box.usbError().orEmpty()
        return out
    }

    @JavascriptInterface
    fun saveGlobalJson(patchJson: String): String {
        val patch = JsonCodec.parseObject(patchJson) ?: return appStateJson()
        val updated = repo.updateGlobal { g ->
            g.copy(
                language = if ("language" in patch) patch.str("language", g.language) else g.language,
                allowGuest = if ("allowGuest" in patch) patch.bool("allowGuest", g.allowGuest) else g.allowGuest,
                brightness = if ("brightness" in patch) patch.str("brightness", g.brightness) else g.brightness,
                sleepMin = if ("sleepMin" in patch) patch.int("sleepMin", g.sleepMin) else g.sleepMin,
                uiScale = if ("uiScale" in patch) patch.int("uiScale", g.uiScale) else g.uiScale,
                clock24h = if ("clock24h" in patch) patch.bool("clock24h", g.clock24h) else g.clock24h,
            )
        }
        if (!updated.allowGuest && coordinator.activeProfileId() == AppConfigDefaults.GUEST_ID) {
            coordinator.refreshActiveProfile()
        }
        if ("brightness" in patch) {
            host.applyBrightness()
        }
        return appStateJson()
    }

    @JavascriptInterface
    fun resetGlobal(keepProfiles: Boolean): String {
        repo.resetGlobal(keepProfiles = keepProfiles)
        if (!keepProfiles) {
            coordinator.clearActiveProfile(resetGuest = true, force = true)
        } else {
            coordinator.refreshActiveProfile()
        }
        host.applyBrightness()
        return appStateJson()
    }

    @JavascriptInterface
    fun createProfile(name: String, color: String): String {
        val created = repo.addProfile(name, color.ifBlank { null })
        return actionResultJson(
            ok = created != null,
            error = if (created == null) "invalid_or_duplicate" else "",
            profile = created,
        )
    }

    @JavascriptInterface
    fun renameProfile(id: String, newName: String): String {
        val updated = repo.renameProfile(id, newName)
        return actionResultJson(
            ok = updated != null,
            error = if (updated == null) "invalid_or_duplicate" else "",
            profile = updated,
        )
    }

    @JavascriptInterface
    fun deleteProfile(id: String): String {
        val removed = repo.removeProfile(id)
        if (removed) {
            coordinator.onProfileRemoved(id)
        }
        return actionResultJson(
            ok = removed,
            error = if (removed) "" else "not_found",
            profile = null,
        )
    }

    // =========================================================================
    // V2 Active Profile & Exclusive Per-Person Settings
    // =========================================================================

    @JavascriptInterface
    fun selectProfile(id: String): String {
        val selected = coordinator.selectProfile(id)
        return actionResultJson(
            ok = selected != null,
            error = if (selected == null) "cannot_select" else "",
            profile = selected,
        )
    }

    @JavascriptInterface
    fun clearActiveProfile(resetGuest: Boolean): String {
        val cleared = coordinator.clearActiveProfile(resetGuest = resetGuest)
        return actionResultJson(
            ok = cleared,
            error = if (cleared) "" else "workout_active",
            profile = coordinator.activeProfile(),
        )
    }

    @JavascriptInterface
    fun saveProfileJson(id: String, patchJson: String): String {
        val patch = JsonCodec.parseObject(patchJson)
            ?: return actionResultJson(ok = false, error = "invalid_json", profile = null)

        val updated = repo.updateProfile(id) { p ->
            val nextHr = p.hr.copy(
                source = if ("hrSource" in patch) patch.str("hrSource", p.hr.source) else p.hr.source,
            )
            val nextWorkout = p.workout.copy(
                warmupMin = if ("warmupMin" in patch) patch.int("warmupMin", p.workout.warmupMin) else p.workout.warmupMin,
                warmupKph = if ("warmupKph" in patch) patch.dbl("warmupKph", p.workout.warmupKph) else p.workout.warmupKph,
                cooldownMin = if ("cooldownMin" in patch) patch.int("cooldownMin", p.workout.cooldownMin) else p.workout.cooldownMin,
            )
            p.copy(
                name = if ("name" in patch) patch.str("name", p.name) else p.name,
                color = if ("color" in patch) patch.str("color", p.color) else p.color,
                language = if ("language" in patch) patch.str("language", p.language) else p.language,
                unitSystem = if ("unitSystem" in patch) patch.str("unitSystem", p.unitSystem) else p.unitSystem,
                speedMode = if ("speedMode" in patch) patch.str("speedMode", p.speedMode) else p.speedMode,
                hudId = if ("hudId" in patch) patch.str("hudId", p.hudId) else p.hudId,
                hr = nextHr,
                workout = nextWorkout,
            )
        }
        if (updated != null && coordinator.activeProfileId() == updated.id) {
            coordinator.refreshActiveProfile()
        }
        return actionResultJson(
            ok = updated != null,
            error = if (updated == null) "not_found" else "",
            profile = updated,
        )
    }

    private fun actionResultJson(ok: Boolean, error: String, profile: UserProfile?): String {
        val out = LinkedHashMap<String, Any?>()
        out["ok"] = ok
        if (error.isNotEmpty()) out["error"] = error
        if (profile != null) out["profile"] = profile.toMap()
        out["state"] = buildAppStateMap()
        return JsonCodec.stringify(out)
    }

    // =========================================================================
    // Personal BLE Heart Rate
    // =========================================================================

    @JavascriptInterface fun hrScan() = host.requestHrScan()
    @JavascriptInterface fun hrStopScan() = coordinator.stopHrScan()
    @JavascriptInterface fun hrFound(): String = coordinator.hrFoundJson()

    @JavascriptInterface
    fun hrPairForProfile(profileId: String, address: String, name: String): String {
        val paired = coordinator.pairStrapForProfile(profileId, address, name)
        return actionResultJson(
            ok = paired != null,
            error = if (paired == null) "pair_failed" else "",
            profile = paired,
        )
    }

    @JavascriptInterface
    fun hrForgetForProfile(profileId: String): String {
        val updated = coordinator.forgetStrapForProfile(profileId)
        return actionResultJson(
            ok = updated != null,
            error = if (updated == null) "not_found" else "",
            profile = updated,
        )
    }

    @JavascriptInterface
    fun hrStatusForProfile(profileId: String): String =
        coordinator.hrStatusJson(profileId.ifBlank { coordinator.activeProfileId() })

    @JavascriptInterface
    fun hrStatus(): String = coordinator.hrStatusJson(coordinator.activeProfileId())

    // =========================================================================
    // Safe Treadmill Commands (Zone A TreadmillBox contract)
    // =========================================================================

    @JavascriptInterface fun startWorkout() = coordinator.startWorkout()
    @JavascriptInterface fun choose() = coordinator.startWorkout()
    @JavascriptInterface fun skipWarmup() = box.skipWarmup()
    @JavascriptInterface fun skipCooldown() = box.skipCooldown()
    @JavascriptInterface fun pause() = box.pauseBelt()
    @JavascriptInterface fun resume() = box.resumeBelt()
    @JavascriptInterface fun endWorkout() = coordinator.endActiveWorkout()
    @JavascriptInterface fun end() = coordinator.endActiveWorkout()
    @JavascriptInterface fun home() = box.home()
    @JavascriptInterface fun speed(delta: Double) = box.stepSpeed(delta)
    @JavascriptInterface fun setSpeed(kph: Double) = box.setSpeed(kph)
    @JavascriptInterface fun setResumeSpeed(kph: Double) = box.setResumeSpeed(kph)
    @JavascriptInterface fun incline(delta: Double) = box.stepIncline(delta)
    @JavascriptInterface fun fan() = box.cycleFan()
    @JavascriptInterface fun setFan(level: Int) = box.setFan(level)
    @JavascriptInterface fun ackDmk() = box.ackSafetyKey()
    @JavascriptInterface fun wakeState(): String = box.wakeState()
    @JavascriptInterface fun wakeBoard() = box.wakeBoard()
    @JavascriptInterface fun dumpFlightBox(): String = box.dumpFlightBox("ui") ?: ""
    @JavascriptInterface fun dim(on: Boolean) = host.dimScreen(on)
    @JavascriptInterface fun quitApp() = host.quitApp()

    // =========================================================================
    // Hardware Info, Real-Time Developer Inspector & PhysicalLab
    // =========================================================================

    @JavascriptInterface
    fun boardLimits(): String {
        val s = box.currentState()
        return JsonCodec.stringify(
            linkedMapOf(
                "minGrade" to s.minGrade,
                "maxGrade" to s.maxGrade,
                "minKph" to s.minKph,
                "maxKph" to s.maxKph,
            )
        )
    }

    @JavascriptInterface
    fun about(): String {
        val s = box.currentState()
        val meta = LinkedHashMap(host.buildMetadata())
        meta["board"] = "FitPro · device 0x%02x".format(Locale.US, s.deviceId)
        meta["coreHash"] = box.coreHash
        meta["engineHash"] = box.engineHash
        return JsonCodec.stringify(meta)
    }

    @JavascriptInterface
    fun inspectorJson(): String {
        val s = box.currentState()
        val meta = LinkedHashMap(host.buildMetadata())
        meta["usbState"] = box.usbState().name
        meta["usbError"] = box.usbError().orEmpty()
        meta["session"] = s.mode
        meta["hasActiveSession"] = s.hasActiveSession
        meta["boardOk"] = s.boardOk
        meta["boardLocked"] = s.boardLocked
        meta["boardMode"] = s.boardMode
        meta["deviceId"] = "0x%02x".format(Locale.US, s.deviceId)
        meta["dmk"] = s.dmk
        meta["ramping"] = s.ramping
        meta["speedKph"] = s.speedKph
        meta["targetSpeedKph"] = s.targetSpeedKph
        meta["actualInclinePct"] = s.actualInclinePct
        meta["targetInclinePct"] = s.targetInclinePct
        meta["pulseBpm"] = s.pulseBpm
        meta["minKph"] = s.minKph
        meta["maxKph"] = s.maxKph
        meta["minGrade"] = s.minGrade
        meta["maxGrade"] = s.maxGrade
        meta["coreHash"] = box.coreHash
        meta["engineHash"] = box.engineHash
        meta["activeProfileId"] = coordinator.activeProfileId()
        return JsonCodec.stringify(meta)
    }

    @JavascriptInterface fun labScenarios(): String = host.labScenarios()
    @JavascriptInterface fun labBuild(): String = host.labBuild()
    @JavascriptInterface fun labAutostart(): String = host.labAutostart()
    @JavascriptInterface fun labStartRun(ids: String): String = host.labStartRun(ids, coordinator.activeLanguage())
    @JavascriptInterface fun labBegin(id: String) = host.labBegin(id)
    @JavascriptInterface fun labMark(text: String) = host.labMark(text)
    @JavascriptInterface fun labEnd(id: String, resultJson: String) = host.labEnd(id, resultJson)
    @JavascriptInterface fun labFinish(summaryJson: String): String = host.labFinish(summaryJson)
    @JavascriptInterface fun labReports(): String = host.labReports()

    // =========================================================================
    // Legacy v1 Compatibility Shims (keeps assets/ui/index.html working in Step 2)
    // =========================================================================

    @JavascriptInterface
    fun setWalker(name: String) {
        val clean = name.trim()
        if (clean.isEmpty() || clean.equals("Guest", ignoreCase = true)) {
            coordinator.selectProfile(AppConfigDefaults.GUEST_ID)
            return
        }
        val match = repo.profiles().firstOrNull { it.name.equals(clean, ignoreCase = true) }
        if (match != null) {
            coordinator.selectProfile(match.id)
        } else {
            coordinator.selectProfile(AppConfigDefaults.GUEST_ID)
        }
    }

    @JavascriptInterface
    fun setSpeedUnit(unit: String) {
        val targetId = coordinator.activeProfileId() ?: AppConfigDefaults.GUEST_ID
        val (uSys, sMode) = when (unit.trim().lowercase()) {
            "mph" -> AppConfigDefaults.UNIT_IMPERIAL to AppConfigDefaults.SPEED_MODE_SPEED
            "pace" -> AppConfigDefaults.UNIT_METRIC to AppConfigDefaults.SPEED_MODE_PACE
            else -> AppConfigDefaults.UNIT_METRIC to AppConfigDefaults.SPEED_MODE_SPEED
        }
        repo.updateProfile(targetId) { it.copy(unitSystem = uSys, speedMode = sMode) }
    }

    @JavascriptInterface
    fun settingsJson(): String {
        val g = repo.global()
        val active = coordinator.activeProfile()
        val peopleArr = repo.profiles().map { p ->
            linkedMapOf(
                "id" to p.id,
                "name" to p.name,
                "speed_unit" to p.effectiveSpeedUnit(),
            )
        }
        val out = linkedMapOf<String, Any?>(
            "people" to peopleArr,
            "default_walker" to "",
            "allow_guest" to g.allowGuest,
            "language" to coordinator.activeLanguage(),
            "warmup_min" to (active?.workout?.warmupMin ?: AppConfigDefaults.DEFAULT_WARMUP_MIN),
            "cooldown_min" to (active?.workout?.cooldownMin ?: AppConfigDefaults.DEFAULT_COOLDOWN_MIN),
            "warmup_kph" to (active?.workout?.warmupKph ?: AppConfigDefaults.DEFAULT_WARMUP_KPH),
            "hr_source" to (active?.hr?.source ?: AppConfigDefaults.DEFAULT_HR_SOURCE),
            "hr_addr" to (active?.hr?.address ?: ""),
            "hr_name" to (active?.hr?.name ?: ""),
            "sleep_min" to g.sleepMin,
            "brightness" to g.brightness,
            "ui_scale" to g.uiScale,
        )
        return JsonCodec.stringify(out)
    }

    @JavascriptInterface
    fun saveSetting(key: String, value: String) {
        when (key) {
            "language" -> saveGlobalJson(JsonCodec.stringify(mapOf("language" to value)))
            "allow_guest" -> saveGlobalJson(JsonCodec.stringify(mapOf("allowGuest" to value.toBoolean())))
            "brightness" -> saveGlobalJson(JsonCodec.stringify(mapOf("brightness" to value)))
            "sleep_min" -> value.toIntOrNull()?.let { saveGlobalJson(JsonCodec.stringify(mapOf("sleepMin" to it))) }
            "ui_scale" -> value.toIntOrNull()?.let { saveGlobalJson(JsonCodec.stringify(mapOf("uiScale" to it))) }
            "warmup_min" -> {
                val id = coordinator.activeProfileId() ?: AppConfigDefaults.GUEST_ID
                value.toIntOrNull()?.let { saveProfileJson(id, JsonCodec.stringify(mapOf("warmupMin" to it))) }
            }
            "cooldown_min" -> {
                val id = coordinator.activeProfileId() ?: AppConfigDefaults.GUEST_ID
                value.toIntOrNull()?.let { saveProfileJson(id, JsonCodec.stringify(mapOf("cooldownMin" to it))) }
            }
            "warmup_kph" -> {
                val id = coordinator.activeProfileId() ?: AppConfigDefaults.GUEST_ID
                value.toDoubleOrNull()?.let { saveProfileJson(id, JsonCodec.stringify(mapOf("warmupKph" to it))) }
            }
            "hr_source" -> {
                val id = coordinator.activeProfileId() ?: AppConfigDefaults.GUEST_ID
                saveProfileJson(id, JsonCodec.stringify(mapOf("hrSource" to value)))
            }
        }
    }

    @JavascriptInterface
    fun addPerson(name: String): String {
        repo.addProfile(name)
        return settingsJson()
    }

    @JavascriptInterface
    fun removePerson(name: String): String {
        val target = repo.profiles().firstOrNull { it.name == name }
        if (target != null && repo.removeProfile(target.id)) {
            coordinator.onProfileRemoved(target.id)
        }
        return settingsJson()
    }

    @JavascriptInterface
    fun resetSettings(): String {
        resetGlobal(keepProfiles = true)
        return settingsJson()
    }

    @JavascriptInterface
    fun hrPair(address: String, name: String) {
        val id = coordinator.activeProfileId() ?: AppConfigDefaults.GUEST_ID
        coordinator.pairStrapForProfile(id, address, name)
    }

    @JavascriptInterface
    fun hrForget() {
        val id = coordinator.activeProfileId() ?: AppConfigDefaults.GUEST_ID
        coordinator.forgetStrapForProfile(id)
    }
}
