package dev.stride.next.bridge

import android.webkit.JavascriptInterface
import dev.stride.next.core.TreadmillBox
import dev.stride.next.data.AppConfigDefaults
import dev.stride.next.data.JsonCodec
import dev.stride.next.data.JsonCodec.bool
import dev.stride.next.data.JsonCodec.int
import dev.stride.next.data.JsonCodec.str
import dev.stride.next.data.ProfileRepository
import dev.stride.next.data.UserProfile
import dev.stride.next.data.WorkoutSession
import dev.stride.next.session.SessionCoordinator
import java.util.Locale
import kotlin.math.round

/**
 * Host callbacks implemented by [dev.stride.next.MainActivity] (or a fake in JVM tests)
 * so [AppBridge] stays decoupled from Android Activity / WebView internals.
 */
interface BridgeHost {
    fun applyBrightness()
    fun dimScreen(on: Boolean)
    fun requestHrScan()
    fun quitApp()
    fun buildMetadata(): Map<String, Any?>
}

/**
 * Unified WebView JavaScript bridge (`window.Stride`) for STRIDE Next UI v2.
 *
 * Strictly adheres to Zone B boundaries (`docs/BOX_CONTRACT.md`):
 * - All motor / USB interactions go through [TreadmillBox] or [SessionCoordinator].
 * - All settings & profile mutations go through [ProfileRepository] with strict
 *   per-person isolation.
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
    fun saveGlobalJson(patchJson: String?): String {
        val patch = JsonCodec.parseObject(patchJson.orEmpty()) ?: return appStateJson()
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
        if (!keepProfiles && box.currentState().hasActiveSession) {
            return appStateJson()
        }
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
    fun createProfile(name: String?, color: String?): String {
        val created = repo.addProfile(name.orEmpty(), color.orEmpty().ifBlank { null })
        return actionResultJson(
            ok = created != null,
            error = if (created == null) "invalid_or_duplicate" else "",
            profile = created,
        )
    }

    @JavascriptInterface
    fun renameProfile(id: String?, newName: String?): String {
        val updated = repo.renameProfile(id.orEmpty(), newName.orEmpty())
        return actionResultJson(
            ok = updated != null,
            error = if (updated == null) "invalid_or_duplicate" else "",
            profile = updated,
        )
    }

    @JavascriptInterface
    fun deleteProfile(id: String?): String {
        val cleanId = id.orEmpty()
        if (box.currentState().hasActiveSession && coordinator.activeProfileId() == cleanId) {
            return actionResultJson(ok = false, error = "workout_active", profile = coordinator.activeProfile())
        }
        val removed = repo.removeProfile(cleanId)
        if (removed) {
            coordinator.onProfileRemoved(cleanId)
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
    fun selectProfile(id: String?): String {
        val selected = coordinator.selectProfile(id.orEmpty())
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
    fun saveProfileJson(id: String?, patchJson: String?): String {
        val patch = JsonCodec.parseObject(patchJson.orEmpty())
            ?: return actionResultJson(ok = false, error = "invalid_json", profile = null)

        val updated = repo.updateProfile(id.orEmpty()) { p -> p.applyPatch(patch) }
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
    @JavascriptInterface fun hrReconnect(profileId: String?): Boolean = coordinator.reconnectHrForProfile(profileId.orEmpty())

    @JavascriptInterface
    fun hrPairForProfile(profileId: String?, address: String?, name: String?): String {
        val paired = coordinator.pairStrapForProfile(profileId.orEmpty(), address.orEmpty(), name.orEmpty())
        return actionResultJson(
            ok = paired != null,
            error = if (paired == null) "pair_failed" else "",
            profile = paired,
        )
    }

    @JavascriptInterface
    fun hrForgetForProfile(profileId: String?): String {
        val updated = coordinator.forgetStrapForProfile(profileId.orEmpty())
        return actionResultJson(
            ok = updated != null,
            error = if (updated == null) "not_found" else "",
            profile = updated,
        )
    }

    @JavascriptInterface
    fun hrStatusForProfile(profileId: String?): String =
        coordinator.hrStatusJson(profileId.orEmpty().ifBlank { coordinator.activeProfileId() })

    // =========================================================================
    // Safe Treadmill Commands (Zone A TreadmillBox contract)
    // =========================================================================

    @JavascriptInterface fun startWorkout() = coordinator.startWorkout()
    @JavascriptInterface fun skipWarmup() = box.skipWarmup()
    @JavascriptInterface fun skipCooldown() = box.skipCooldown()
    @JavascriptInterface fun pause() = box.pauseBelt()
    @JavascriptInterface fun resume() = box.resumeBelt()
    @JavascriptInterface fun endWorkout() = coordinator.endActiveWorkout()

    @JavascriptInterface
    fun recordSession(durationSec: Int, distanceM: Double, mode: String?, hrSnapshotJson: String?): String {
        val activeId = coordinator.activeProfileId() ?: return actionResultJson(false, "no_profile", null)
        if (activeId == AppConfigDefaults.GUEST_ID || durationSec < 10) {
            return actionResultJson(false, "ignored", null)
        }
        val rawSnap = hrSnapshotJson.orEmpty()
        val snap = if (rawSnap.isNotBlank()) JsonCodec.parseObject(rawSnap) else null
        val hrMethod = (snap?.str("method", "") ?: "").trim().take(32)
        val hrBounds = (snap?.get("boundsBpm") as? List<*>)
            ?.mapNotNull { (it as? Number)?.toInt()?.takeIf { b -> b in 40..230 } }
            ?.take(4) ?: emptyList()
        val hrSecs = (snap?.get("zoneSecs") as? List<*>)
            ?.mapNotNull { (it as? Number)?.toInt()?.coerceAtLeast(0) }
            ?.take(5) ?: emptyList()
        val session = WorkoutSession(
            timestampMs = System.currentTimeMillis(),
            durationSec = durationSec,
            distanceM = if (distanceM.isFinite()) distanceM.coerceAtLeast(0.0) else 0.0,
            mode = mode.orEmpty().trim().take(24).ifBlank { "free" },
            hrMethod = hrMethod,
            hrBoundsBpm = hrBounds,
            hrZoneSecs = hrSecs,
        )
        val updated = repo.updateProfile(activeId) { p ->
            p.copy(history = listOf(session) + p.history)
        }
        return actionResultJson(ok = updated != null, error = if (updated == null) "not_found" else "", profile = updated)
    }

    @JavascriptInterface fun home() = box.home()

    @JavascriptInterface
    fun speed(delta: Double) {
        if (!delta.isFinite() || delta == 0.0) return
        val s = box.currentState()
        val moving = s.mode == "warmup" || s.mode == "running" || s.mode == "cooldown"
        if (s.awaitingStart || s.dmk || !moving) {
            box.stepSpeed(delta)
            return
        }
        val minKph = s.minKph.takeIf { it.isFinite() && it > 0.0 } ?: 1.6
        val maxKph = s.maxKph.takeIf { it.isFinite() && it >= minKph } ?: 16.0
        val base = when {
            s.targetSpeedKph > 0.0 -> s.targetSpeedKph
            s.speedKph > 0.0 -> s.speedKph
            else -> minKph
        }
        val imperial = coordinator.activeProfile()?.unitSystem == AppConfigDefaults.UNIT_IMPERIAL
        val rawNext = if (imperial) {
            val targetMph = round(((base + delta) / KM_PER_MI) * 10.0) / 10.0
            targetMph * KM_PER_MI
        } else {
            round((base + delta) * 10.0) / 10.0
        }
        val clamped = rawNext.coerceIn(minKph, maxKph)
        val rounded = round(clamped * 100.0) / 100.0
        box.setSpeed(rounded.coerceIn(minKph, maxKph))
    }

    @JavascriptInterface fun setSpeed(kph: Double) = box.setSpeed(kph)
    @JavascriptInterface fun setResumeSpeed(kph: Double) = box.setResumeSpeed(kph)
    @JavascriptInterface fun incline(delta: Double) = box.stepIncline(delta)
    @JavascriptInterface
    fun fan() {
        val cur = box.currentState().fanLevel
        box.setFan(if (cur in 0..2) cur + 1 else 0)
    }
    @JavascriptInterface fun ackDmk() = box.ackSafetyKey()
    @JavascriptInterface fun wakeState(): String = box.wakeState()
    @JavascriptInterface fun wakeBoard() = box.wakeBoard()
    @JavascriptInterface fun dumpFlightBox(): String = box.dumpFlightBox("ui") ?: ""
    @JavascriptInterface fun dim(on: Boolean) = host.dimScreen(on)
    @JavascriptInterface fun quitApp() = host.quitApp()

    // =========================================================================
    // Hardware Info & Real-Time Developer Inspector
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

    private companion object {
        private const val KM_PER_MI = 1.609344
    }
}
