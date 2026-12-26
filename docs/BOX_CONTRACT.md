# `TreadmillBox` — Frozen Control Box Contract (`v1.0.0`)

> **Purpose**: Single-page reference required for a developer or an AI agent to build a **complete treadmill console UI from a blank slate** (Jetpack Compose, WebView, Kotlin Views, etc.) on top of `:core-android` (`TreadmillBox`) without ever reading or touching motor/USB code.

---

## 1. What the Frozen Box Handles Automatically

`TreadmillBox` (`:core-android` + `:engine`) encapsulates every safety-critical and hardware-specific responsibility on Android 7.0+ consoles:
- **USB FitPro Lifecycle**: Auto-discovers the FitPro USB HID board (`213C:0002`), requests Android USB permission, stops background sibling apps (`dev.stride.hud` by default, configurable) `650 ms` after foreground entry, and **automatically releases USB and calls `activity.finish()` on idle `onActivityStopped` when the user exits outside an active workout**.
- **Workout Continuity**: Keeps the 5 Hz FitPro safety loop alive across `Activity` recreations during an active workout (`WARMUP`, `ACTIVE`, `PAUSED`, `COOLDOWN`).
- **Hardware Auto-Adaptation**: Performs `VerifySecurity` unlock, discovers hardware speed & incline limits (`minKph..maxKph`, `minGrade..maxGrade`), fan capability, sleep lockout clearing, and physical `KeyObject` `STOP` button probing.
- **Safety Invariants**: `SafetyFrameFirewall` filters every outbound wire frame; `DMK` (physical safety key) latches immediately; `UI` listener stalls or exceptions are conflated and isolated from the 5 Hz motor thread; uncaught crashes auto-dump the black-box `FlightRecorder`.

---

## 2. Connecting a Brand-New App in 3 Steps

### A. Gradle Dependency
```kotlin
dependencies {
    implementation(project(":core-android"))
}
```
*(Android Manifest Merger automatically injects `android.hardware.usb.host` and `KILL_BACKGROUND_PROCESSES` from `:core-android` — your UI manifest needs zero USB permissions.)*

### B. Minimal Activity Wiring
```kotlin
class MinimalTreadmillActivity : Activity() {
    // Tip: to prototype UI changes without a treadmill, open app/src/main/assets/app/index.html
    // directly in a desktop browser (bridge.js includes a 5 Hz simulator).
    private val box: TreadmillBox by lazy { TreadmillBox.get(this) }

    private val listener = TreadmillBox.Listener { state, usb ->
        // Always delivered on the Android Main Thread (5 Hz conflated)
        renderHud(state, usb)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        box.addListener(listener) // Works immediately with safe defaults (2 min warmup @ 3.0 km/h)
    }

    override fun onDestroy() {
        box.removeListener(listener)
        super.onDestroy()
    }
}
```

---

## 3. Inbound Contract (UI → `TreadmillBox`)

> **Safety Design**: `TreadmillBox` intentionally exposes **no raw USB close/stop method**. Wiring a red UI **STOP** button to `box.pauseBelt()` always sends the motor deceleration/pause command while keeping the safety loop active.

| Category | Method | Behavior |
| :--- | :--- | :--- |
| **Session** | `startWorkout()` | Starts 3 s pre-start countdown → `WARMUP` (or `ACTIVE` if `warmupMs == 0`). Ignored if `dmk == true`. |
| **STOP / Pause** | `pauseBelt()` | **Primary STOP action**: immediately stops/pauses the belt (`PAUSED`). |
| **Resume** | `resumeBelt()` | Starts 3 s countdown from `PAUSED` → ramps back to `resumeKph`. |
| **Finish** | `endWorkout()` / `endWorkout(ms)` | Transitions to `COOLDOWN` (or immediately to `SUMMARY` if paused / `0 ms`). |
| **Skip / Reset** | `skipWarmup()`, `skipCooldown()`, `home()` | Skips timed phase, or resets from `SUMMARY`/`PAUSED` back to `WELCOME`. |
| **Speed** | `setSpeed(kph)`, `stepSpeed(deltaKph)` | Clamped to hardware `[minKph..maxKph]` (SI `km/h`). Note: `stepSpeed` inspects only the sign and snaps to FitPro's `0.5 mph` grid; use `setSpeed(kph)` for `0.1 km/h` or `0.1 mph` fine increments. |
| **Resume Speed** | `setResumeSpeed(kph)` | Adjusts target resume speed while `PAUSED`. |
| **Incline** | `stepIncline(deltaPct)` | Steps target grade in `%`, clamped to `[minGrade..maxGrade]`. |
| **Fan & Safety** | `cycleFan()`, `setFan(0..4)`, `ackSafetyKey()` | Controls console fan (`cycleFan` cycles `0..4`; `setFan` clamps to `0..4`); acknowledges safety-key re-insertion. |
| **Sleep / Wake** | `wakeState()`, `wakeBoard()` | Queries or wakes a sleeping FitPro control board. |
| **Pure Config** | `configureWorkout(warmupMs, warmupKph, cooldownMs)` | Optional pure-value defaults (`warmupKph` clamped to `1.6..6.0 km/h`; zero UI callbacks on motor thread). |
| **External HR** | `reportExternalHeartRate(bpm, HrSourceMode)` | Optional BLE strap BPM push (`AUTO`, `STRAP`, `GRIPS`). Auto-expires after `10 s` if BLE stalls. |
| **Diagnostics** | `dumpFlightBox(reason)`, `recordMarker(tag, text)`, `flightSnapshot()` | Read/marker hooks for crash dumps and developer test benches. |

---

## 4. Outbound Contract (`TreadmillBox` → UI)

- **`UsbLinkState`**: `WAITING_FOR_BOARD`, `NEED_PERMISSION`, `CONNECTED`, `OPEN_FAILED` (see `box.usbError()`), `RELEASED`.
- **`EngineState`** (immutable snapshot, **all units in SI**: `km/h`, `%`, `metres`, `seconds`):
  - **Session**: `mode` (`"welcome"`, `"warmup"`, `"running"`, `"paused"`, `"cooldown"`, `"summary"`), `hasActiveSession`, `awaitingStart`, `startInSec` (`3..1`), `phaseLeftSec`, `ramping` (`""`, `"warmup"`, `"resuming"`, `"cooldown"`).
  - **Live Motion**: `speedKph` (commanded moving speed, `0.0` when paused/idle), `targetSpeedKph`, `selectedSpeedKph`, `resumeKph`, `actualInclinePct`, `targetInclinePct`.
  - **Totals & Averages**: `distanceM`, `elapsedSec`, `caloriesKcal`, `pulseBpm`, `avgSpeedKph`, `maxSpeedKph`, `avgInclinePct`, `maxInclinePct`, `avgPulseBpm`, `maxPulseBpm`.
  - **Hardware & Safety**: `dmk` (`true` = safety key pulled!), `fanLevel` (`0..4`), `boardOk`, `boardLocked`, `boardMode`, `deviceId`, `minKph`, `maxKph`, `minGrade`, `maxGrade`.

---

## 5. Multi-Treadmill Compatibility (ProForm / NordicTrack / Freemotion iFit)

1. **Never hardcode speed or incline ranges in your UI**: always generate speed presets and incline buttons dynamically from `state.minKph..state.maxKph` and `state.minGrade..state.maxGrade` reported by the machine's FitPro board.
2. **Screen sizes & orientations**: iFit Android consoles range from 7" landscape to 22" portrait/landscape. Keep layout scaling and orientation inside `:app`.
3. **Reporting a new treadmill board on GitHub**: trigger `box.dumpFlightBox("board-report")` from the UI or run `adb shell am broadcast -a dev.stride.next.DUMP_FLIGHTBOX`, pull the `.jsonl` trace from internal app storage (`filesDir/flightbox/`, e.g. via `adb exec-out run-as dev.stride.next tar -cf - files/flightbox | tar -xf -` on debug builds), and attach it to a GitHub Issue so its trace can be added to `:engine` regression tests.

---

## 6. Adding a New Workout Display Plugin (Zone B)

Adding a workout HUD inside `:app` requires **zero changes** to `:engine`, `:core-android`, or `core.lock`:

1. Create `app/src/main/assets/app/huds/hud-<id>.js` (pure ES5) and call `STRIDE_HUDS.register({ id, nameKey, descKey, theme, previewHtml, mount, render, unmount })`. Reuse `STRIDE_UTIL` (`core/util.js`) and `STRIDE_HUD_COMMON` (`huds/hud-common.js`: `normalize`, `readBoardLimits`, `createHrTracker`, DOM write-on-change helpers, overlays).
2. Create `app/src/main/assets/app/huds/hud-<id>.css` (Chromium 51 compatible: no `gap`, `display: grid`, `aspect-ratio`, `scroll-snap-type`), including its `.hud-prev-<id>` picker thumbnail.
3. Add `hud_<id>_name` and `hud_<id>_desc` (plus any custom strings) to both `core/lang-fr.js` and `core/lang-en.js`.
4. Add `huds/hud-<id>.css` (after `huds-common.css`) and `huds/hud-<id>.js` (after `hud-common.js`) to `app/src/main/assets/app/index.html`.
5. Validate with `node tools/ui-check.js --strict` and `./gradlew verifyCoreLock :engine:test :app:testDebugUnitTest :app:assembleDebug`.
