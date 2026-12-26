# STRIDE Next

A hardened, open-source Android treadmill console application and **sealed FitPro motor-control engine** for USB-HID iFit/ProForm/NordicTrack consoles.

STRIDE Next is a clean derivative of [STRIDE (`keranm/strideApp`)](https://github.com/keranm/strideApp) (Apache 2.0), redesigned around a **Two-Zone Architecture** so UI redesigns, screen-size adaptations, and future features can **never** introduce regressions into belt speed, incline, or emergency-stop safety logic.

> **FR — En bref** : STRIDE Next isole et scelle toute la logique moteur/sécurité FitPro (`:engine` + `:core-android`, protégés par `core.lock`) séparément de l'interface (`:app`, bilingue FR/EN), avec tests automatisés JVM + banc d'essai physique guidé validé sur ProForm MP10-ARGON.

> ⚠️ **Read [SAFETY.md](SAFETY.md) before installing or running this software on a physical treadmill.**

---

## Architecture — Two-Zone Design

```
┌────────────────────────────────────────────────────────────────────┐
│  Zone B — Replaceable UI Shell (:app)                              │
│  WebView ES5 HUD (EN/FR), Profiles, BLE HR Strap, Physical Lab     │
│  Open for modification, full rewrites, Compose/Views/custom UIs    │
└───────────────────────────────┬────────────────────────────────────┘
                                │  TreadmillBox API (docs/BOX_CONTRACT.md)
                                ▼
┌────────────────────────────────────────────────────────────────────┐
│  Zone A — Frozen Treadmill Box (:core-android + :engine)           │
│  Sealed by core.lock (SHA-256) + CI (.github/workflows/box-guard)  │
│  • FitPro USB HID driver & idle USB auto-release                   │
│  • 5 Hz motor loop, SafetyFrameFirewall, DMK latch, FlightRecorder │
│  • KeyObject(7) physical STOP detection & Read-Then-Write ramps    │
└────────────────────────────────────────────────────────────────────┘
```

| Zone | Modules / Files | Mutability | Contract |
| :--- | :--- | :--- | :--- |
| **Zone A (Frozen Box)** | `engine/`, `core-android/`, `core.lock` | **Read-only** (SHA-256 verified on every build via `verifyCoreLock`) | Pure JVM protocol + Android `TreadmillBox` driver |
| **Zone B (UI Shell)** | `app/` | **Freely modifiable** | Talks exclusively to `TreadmillBox` ([docs/BOX_CONTRACT.md](docs/BOX_CONTRACT.md)) |

See [AGENTS.md](AGENTS.md) for contributor & AI-agent guardrails and [docs/BOX_CONTRACT.md](docs/BOX_CONTRACT.md) for the complete single-page UI API contract (open `app/src/main/assets/app/index.html` in a desktop browser to prototype UIs with the built-in simulator without a treadmill).

---

## Key Safety & Protocol Guarantees

- **`SafetyFrameFirewall`**: Intercepts every outbound FitPro wire frame and blocks illegal writes (e.g., moving modes or non-zero speed while safety key `DMK` is pulled, or combined `{KPH: 0, WORKOUT_MODE: PAUSE}` frames rejected by FitPro boards).
- **Immediate Screen STOP (0 ms)**: Sends `WORKOUT_MODE = PAUSE` immediately without artificial software wind-down delay, letting the board's native deceleration ramp stop the belt.
- **Physical `KeyObject(7)` STOP Detection**: Polls physical STOP during the 3-second pre-start/resume countdown (`100 ms` cadence + boundary check before `WARM_UP`) so pressing STOP cancels startup with zero moving frames sent.
- **Read-Then-Write Progressive Ramps**: Reads actual board state before writing the next ramp step so physical quick-speed or `−` buttons override a ramp instead of being clobbered by FitPro's Write-before-Read ordering.
- **Warmup & Post-DMK Cap**: Clamps configured warmup speed to `1.6..6.0 km/h` (`MAX_WARMUP_KPH = 6.0`) and enforces hardware `minKph..maxKph` / `minGrade..maxGrade` limits reported by the board.
- **Black-Box `FlightRecorder`**: Ring-buffered TX/RX wire frames, state transitions, and firewall verdicts automatically persisted on uncaught exceptions or on-demand via ADB.

---

## Validation Status

### Automated JVM & Android Unit Tests
- **`:engine:test`** — 45 unit tests including `FakeFitProBoard` (with 64-byte `0xFF`-padded HID replies), `VirtualClock`, 10,000-step `SafetyInvariantFuzzerTest`, 4-thread concurrency tests, `TraceReplayTest`, and regression tests for real hardware quirks.
- **`:core-android:testDebugUnitTest`** — `TreadmillBox` contract & lifecycle tests.
- **`:verifyCoreLock`** — Cryptographic SHA-256 verification of Zone A against `core.lock`.

### Hardware-in-the-Loop Validation
Validated on a **ProForm MP10-ARGON** (FitPro controller `sw 83`, USB HID `VID 0x213C / PID 0x0002`, Android 7.0 MediaTek console, WebView Chromium 51):
- **6/6 Guided Physical Lab scenarios (`S1..S6`) PASS** on real hardware with **0 `SafetyFrameFirewall` blocks**:
  - `S1`: Console STOP during 3-2-1 start countdown (cancelled before belt start, zero `KPH > 0` TX)
  - `S2`: Screen STOP at 6 mph (0 ms `PAUSE` TX, no stepped deceleration or ghost resume)
  - `S3`: Resume after pause back to previous speed (5 mph)
  - `S4`: Physical console `speed −` during resume ramp (Read-Then-Write aborts ramp & adopts lower speed)
  - `S5`: 2nd console STOP (`PAUSE → RESULTS`) fast resync and clean new workout start
  - `S6`: Physical safety key (`DMK`) pull, latched safe hold, and explicit acknowledgement recovery

---

## Build & Test

Requires JDK 17 and an Android SDK (`ANDROID_HOME` or `local.properties`).

```bash
# Verify core.lock seal, run all JVM/Android unit tests, and assemble debug APK
./gradlew verifyCoreLock :engine:test :core-android:testDebugUnitTest :app:assembleDebug

# Static UI check (ES5 JS, Chromium 51 CSS, FR/EN i18n parity, unused keys/classes)
node tools/ui-check.js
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
5. Run `node tools/ui-check.js --strict` and `./gradlew verifyCoreLock :engine:test :app:testDebugUnitTest :app:assembleDebug`.

> **FR** : Tout nouvel affichage reste strictement en Zone B (`app/`). Créez `hud-<id>.js` (ES5, `STRIDE_HUDS.register`) et `hud-<id>.css` (compatible Chromium 51), ajoutez les clés FR/EN, déclarez les deux fichiers dans `index.html`, puis validez avec `node tools/ui-check.js --strict` et Gradle.

---

## Credits & License

- Derived from **[STRIDE](https://github.com/keranm/strideApp)** by The Idea Works (`Copyright 2026 The Idea Works — https://theidea.works`), licensed under the **Apache License, Version 2.0**.
- See [LICENSE](LICENSE) and [NOTICE](NOTICE) for full license terms, attribution, and clean-room disclaimers.
- See [SAFETY.md](SAFETY.md) for physical safety guidance.
