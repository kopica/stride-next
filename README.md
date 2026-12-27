# STRIDE Next

An open-source, subscription-free Android treadmill console for USB-HID FitPro consoles (ProForm, NordicTrack, Freemotion — tested on Android 7.0 MediaTek hardware).

STRIDE Next replaces the stock iFit experience with a fast, distraction-free workout interface while keeping all motor-control and emergency-stop logic strictly isolated inside dedicated, heavily tested modules (`:engine` + `:core-android`).

> **FR — En bref** : STRIDE Next remplace l'interface iFit sur consoles Android 7.0 FitPro (ProForm / NordicTrack / Freemotion) par une console rapide, libre et bilingue (FR/EN) avec 3 affichages (`Studio`, `Track`, `Pacer`), zones cardiaques configurables, multi-profils et logique moteur/sécurité isolée et testée (`:engine` + `:core-android`).

> ⚠️ **Read [SAFETY.md](SAFETY.md) before installing or running this software on a physical treadmill.**

---

## Studio HUD Showcase

![STRIDE Next — Studio HUD (HR Zone Curve & Speed/Incline Profile)](docs/screenshots/studio-curves.png)
*Studio HUD — Swipeable dark dual-card layout showing the live HR Zone curve with continuous zone-stint timer and segmented zone distribution bar (left), overlaid Speed & Incline profile (right), 5-metric top telemetry pill, and touch-friendly side graduated rulers.*

![STRIDE Next — Studio HUD (HR Zones & Session Stats)](docs/screenshots/studio-zones-stats.png)
*Studio HUD — Active HR Zone pills with long-press target zone lock (left) paired with estimated Power (Watts), Avg/Max session statistics, and cumulative time-in-zones breakdown (right).*

![STRIDE Next — Profile Hub & Weekly Workouts](docs/screenshots/profile-hub.png)
*Personal Profile Hub — Per-user greeting, one-tap Start Workout, weekly activity rings and recent sessions summary, and live Bluetooth HR strap status.*

> **New in Studio — Stacked Panoramic View & Customizable Top Bar** (`⤢ / ⤡` toggle): Full-width vertically stacked HR Zone curve (top) paired with Speed, Incline, and optional Power curves (bottom) on a shared time axis, boxless header readouts, cardio zone glow, sleek graduated elevator side rulers (short tap `±0.2 mph` / `±0.5 km/h` / `±0.5%`, long press direct jump), and a 5-slot tap-to-cycle top telemetry pill (27 metrics). *(Screenshot coming next while the console screen is awake.)*

---

## Key Features

- **3 Built-in Workout HUDs (extensible plugin registry)**:
  - **Studio** — Dark modern telemetry HUD with two layouts: swipeable dual cards (Cardio Zone pills ↔ HR Zone Curve; Speed/Incline combined ↔ stacked ↔ Stats & Power) and a **stacked Panoramic view** (`⤢ / ⤡`) combining HR Zone curve + Speed/Incline + optional Power on a shared time axis with cardio zone glow. Includes a **customizable 5-slot tap-to-cycle top telemetry pill** (27 metrics across 5 sections, 1–3 per slot, configured visually before the workout), **graduated elevator side rulers** matching live hardware limits (short tap `±0.2 mph` / `±0.5 km/h` / `±0.5%`, long press direct jump), and Console MPH indicator.
  - **Track** — Minimalist 400 m oval track with live Speed & Incline sparklines, interactive HR zones bar, and HR curve view.
  - **Pacer** — High-contrast, large-numeral layout with quick-speed presets for effortless mid-stride readability.
- **Configurable Heart Rate Zones**:
  - Supports **3, 4, or 5 zones** with **Fox**, **Tanaka**, or **Manual** Max HR formulas.
  - Calculation methods: `% Max HR`, **Karvonen (`% HRR`)**, **`% LTHR`**, or custom manual bounds.
  - Built-in presets (Google Health, Samsung / Polar, Garmin / Performance, Polarized 80/20).
  - Works with Bluetooth LE chest straps/watches and handlebar grips, with median-5 glitch rejection, dual-EMA stabilization, and long-press target zone locking.
- **Multi-Profile, Interactive Guide & Family-Friendly**:
  - Independent user profiles + optional Guest mode, with per-profile **language (`EN` / `FR`)**, **units (`km/h` or `mph`, `speed` / `pace` / `both`)**, **warmup/cooldown defaults**, **UI scale (`85%–125%`)**, **saved HUD preferences** (up to 32 keys per HUD), and **session history**.
  - **Built-in `? Guide` interactive tutorial**: 6-step guided tour inside **My Settings** (`Workout Display` → `Studio Top Bar` → `Profile & Language` → `Units` → `Heart Rate & Zones` → `Warm-up & Cool-down`) with a first-visit welcome banner and highlighted clickable zones.
- **Safety-First FitPro Motor Engine**:
  - **`SafetyFrameFirewall`**: Intercepts every outbound FitPro wire frame and blocks illegal writes (e.g., moving modes or non-zero speed while safety key `DMK` is pulled, or combined `{KPH: 0, WORKOUT_MODE: PAUSE}` frames rejected by FitPro boards).
  - **Immediate Screen STOP (0 ms)**: Sends `WORKOUT_MODE = PAUSE` immediately without software wind-down lag, letting the board's hardware braking ramp stop the belt.
  - **Physical `KeyObject(7)` STOP Detection**: Polls physical STOP during the 3-second pre-start/resume countdown (`100 ms` cadence + boundary check before `WARM_UP`) so pressing STOP cancels startup with zero moving frames sent.
  - **Read-Then-Write Progressive Ramps**: Reads actual board state before writing the next ramp step so physical console quick-speed or `−` buttons override a ramp.
  - **Warmup & Post-DMK Cap**: Clamps configured warmup speed to `1.6..6.0 km/h` (`MAX_WARMUP_KPH = 6.0`) and enforces hardware `minKph..maxKph` / `minGrade..maxGrade` limits reported by the board.
  - **Black-Box `FlightRecorder`**: Ring-buffered TX/RX wire frames, state transitions, and firewall verdicts persisted automatically on uncaught exceptions or on-demand via ADB.

---

## Try It in 10 Seconds (No Treadmill Needed)

Open [`app/src/main/assets/app/index.html`](app/src/main/assets/app/index.html) directly in a desktop browser. The built-in 5 Hz simulator (`bridge-sim.js`) lets you explore **Studio**, **Track**, **Pacer**, profiles, and HR zone configurations without hardware.

---

## Installation (On a Treadmill)

See **[docs/INSTALL.md](docs/INSTALL.md)** (English & Français) for the full step-by-step guide. *(No factory reset is usually required to try it, and iFit must be stopped before launching STRIDE Next.)*

- **Simplest (no computer / no ADB):** Enter Privileged Mode, force-stop `com.ifit.eru` & `com.ifit.standalone`, then download `stride-next-*.apk` from **[releases/latest](https://github.com/kopica/stride-next/releases/latest)** in the console browser and install.
- **Recommended permanent setup (guided ADB script):** `./tools/install.sh` (disables `com.ifit.eru` so it won't restart after a reboot, installs the APK, and launches **STRIDE Next**).
- **Developer build:** `./gradlew :app:assembleDebug && adb install -r app/build/outputs/apk/debug/app-debug.apk`.

---

## Hardware Compatibility & Validation

### Hardware-in-the-Loop Validation
Validated on a **ProForm MP10-ARGON** (FitPro controller `sw 83`, USB HID `VID 0x213C / PID 0x0002`, Android 7.0 MediaTek console, WebView Chromium 51, `1920×1080`):
- **6/6 Guided Physical Lab scenarios (`S1..S6`) PASS** on real hardware with **0 `SafetyFrameFirewall` blocks**:
  - `S1`: Console STOP during 3-2-1 start countdown (cancelled before belt start, zero `KPH > 0` TX)
  - `S2`: Screen STOP at 6 mph (0 ms `PAUSE` TX, no stepped deceleration or ghost resume)
  - `S3`: Resume after pause back to previous speed (5 mph)
  - `S4`: Physical console `speed −` during resume ramp (Read-Then-Write aborts ramp & adopts lower speed)
  - `S5`: 2nd console STOP (`PAUSE → RESULTS`) fast resync and clean new workout start
  - `S6`: Physical safety key (`DMK`) pull, latched safe hold, and explicit acknowledgement recovery

### Automated Test Suite
- **`:engine:test`** — 45+ pure-JVM tests including `FakeFitProBoard` (with 64-byte `0xFF`-padded HID replies), `VirtualClock`, 10,000-step `SafetyInvariantFuzzerTest`, 4-thread concurrency tests, `TraceReplayTest`, and regression tests for real hardware quirks.
- **`:core-android:testDebugUnitTest`** — `TreadmillBox` contract & lifecycle tests.
- **`:app:testDebugUnitTest`** — Profile, bridge, and session unit tests.
- **`tools/ui-check.js --strict`** — Static checks for ES5 JS, Chromium 51 CSS compatibility (including `backdrop-filter`, `inset`, `sticky`, `overscroll-behavior`, `clamp()`/`min()`/`max()`), FR/EN i18n parity, `*Key` property references, and unused keys/classes.
- **`tools/js-unit-test.js`** — Zero-dependency Node.js unit tests for `STRIDE_UNITS`, `STRIDE_HR_ZONES`, `STRIDE_HUD_COMMON`, `STRIDE_STUDIO_METRICS`, `STRIDE_STUDIO_PURE` (ruler alignment, rounding, motion gap splitting), and `bridge-sim.js`.

---

## Two-Zone Architecture (Developer Guide)

STRIDE Next separates UI iteration from motor-control safety across two clean zones:

```
┌────────────────────────────────────────────────────────────────────┐
│  Zone B — Replaceable UI Shell (:app)                              │
│  WebView ES5 HUD (Studio, Track, Pacer), Profiles, BLE HR, Lab     │
│  Open for modification, full rewrites, Compose/Views/custom UIs    │
└───────────────────────────────┬────────────────────────────────────┘
                                │  TreadmillBox API (docs/BOX_CONTRACT.md)
                                ▼
┌────────────────────────────────────────────────────────────────────┐
│  Zone A — Isolated Motor Core (:core-android + :engine)            │
│  Guarded by AGENTS.md, CODEOWNERS & CI safety tests                │
│  • FitPro USB HID driver & idle USB auto-release                   │
│  • 5 Hz motor loop, SafetyFrameFirewall, DMK latch, FlightRecorder │
│  • KeyObject(7) physical STOP detection & Read-Then-Write ramps    │
└────────────────────────────────────────────────────────────────────┘
```

| Zone | Modules / Files | Mutability | Contract |
| :--- | :--- | :--- | :--- |
| **Zone A (Motor Core)** | `engine/`, `core-android/` | **Owner-reviewed** (guarded by [AGENTS.md](AGENTS.md), `.github/CODEOWNERS`, and CI tests) | Pure JVM protocol + Android `TreadmillBox` driver |
| **Zone B (UI Shell)** | `app/` | **Freely modifiable** | Talks exclusively to `TreadmillBox` ([docs/BOX_CONTRACT.md](docs/BOX_CONTRACT.md)) |

---

## Build, Test & Diagnostics

Requires JDK 17, Node.js, and an Android SDK (`ANDROID_HOME` or `local.properties`).

```bash
# Run strict UI checks, JS unit tests, all Kotlin unit tests, and assemble debug APK
node tools/ui-check.js --strict && node tools/js-unit-test.js && ./gradlew :engine:test :core-android:testDebugUnitTest :app:testDebugUnitTest :app:assembleDebug
```

### Physical Lab Runner & Offline Trace Analyzer

Run the guided on-treadmill verification suite over ADB (set `STRIDE_DEVICE` or pass `--device`):

```bash
STRIDE_DEVICE=<console-ip>:5555 ./tools/lab/lab-run.sh --all
```

Analyze a pulled lab report offline (supports `--lang en` and `--lang fr`):

```bash
python3 tools/lab/lab-analyze.py ./lab-reports/<run-id> --lang en
```

### Capturing a Black-Box Trace (New Treadmill Boards)

To report compatibility with another ProForm / NordicTrack / Freemotion FitPro console:

```bash
adb -s <console-ip>:5555 shell am broadcast -a dev.stride.next.DUMP_FLIGHTBOX
# Internal app storage (filesDir/flightbox/) — pull via run-as on debug builds:
adb -s <console-ip>:5555 exec-out run-as dev.stride.next tar -cf - files/flightbox | tar -xf - -C ./
```

---

## Adding a New Workout HUD / Ajouter un nouvel affichage de course

All workout displays live exclusively in Zone B (`app/src/main/assets/app/huds/`). To add a display plugin `<id>`:

1. Create `app/src/main/assets/app/huds/hud-<id>.js` (pure ES5, Android 7.0 / Chromium 51) and register it via `STRIDE_HUDS.register({ id, nameKey, descKey, theme, previewHtml, mount, render, unmount })`, reusing `STRIDE_UTIL` and `STRIDE_HUD_COMMON` (including write-on-change DOM helpers and `readBoardLimits`).
2. Create `app/src/main/assets/app/huds/hud-<id>.css` (Chromium 51 compatible: no `gap`, `display: grid`, `aspect-ratio`, or `scroll-snap-type`), including its `.hud-prev-<id>` thumbnail for the display picker.
3. Add `hud_<id>_name` and `hud_<id>_desc` (plus any HUD-specific keys) to both `app/src/main/assets/app/core/lang-fr.js` and `app/src/main/assets/app/core/lang-en.js`.
4. Reference `huds/hud-<id>.css` (after `huds/huds-common.css`) and `huds/hud-<id>.js` (after `huds/hud-common.js`) in `app/src/main/assets/app/index.html`.
5. Run `node tools/ui-check.js --strict && ./gradlew :engine:test :app:testDebugUnitTest :app:assembleDebug`.

> **FR** : Tout nouvel affichage reste strictement en Zone B (`app/`). Créez `hud-<id>.js` (ES5, `STRIDE_HUDS.register`) et `hud-<id>.css` (compatible Chromium 51), ajoutez les clés FR/EN, déclarez les deux fichiers dans `index.html`, puis validez avec `node tools/ui-check.js --strict` et Gradle.

---

## Roadmap

See [ROADMAP.md](ROADMAP.md) (English & Français) for planned features—including target HR auto-regulation, lap/interval timers, `.zwo`/JSON structured workouts, `.FIT`/`.TCX` exports, local Wi-Fi portal, read-only BLE FTMS, and explicit non-goals.

---

## Credits & License

- Built with **[Google Antigravity](https://antigravity.google)** (AI coding assistant).
- Derived from **[STRIDE](https://github.com/keranm/strideApp)** by The Idea Works (`Copyright 2026 The Idea Works — https://theidea.works`), licensed under the **Apache License, Version 2.0**.
- See [LICENSE](LICENSE) and [NOTICE](NOTICE) for full license terms, attribution, and clean-room disclaimers.
- See [SAFETY.md](SAFETY.md) for physical safety guidance.
