# AGENTS.md — AI & Contributor Architectural Boundaries

> **CRITICAL SAFETY NOTICE**: This repository drives a physical motorized treadmill over USB (FitPro motor control board). An unintended change to the motor protocol, safety firewall, or USB lifecycle can leave a belt moving or break hardware cohabitation.

---

## 1. Two-Zone Architecture (Frozen Box vs. Replaceable UI)

### Zone A — FROZEN TREADMILL BOX (**STRICTLY READ-ONLY**)
- `engine/` — Pure-JVM FitPro protocol, `SafetyFrameFirewall`, `DMK` safety-key latch, physical button precedence, workout state machine, `FlightRecorder`, and hardware safety tests.
- `core-android/` — Android `TreadmillBox` console driver (USB HID auto-discovery, permission handling, automatic idle USB release, crash black-box persistence, and conflated UI state isolation).
- `build.gradle.kts`, `settings.gradle.kts`, `.github/` — Build configuration, owner review rules (`.github/CODEOWNERS`), and CI safety verification (`.github/workflows/ci.yml`).

**Rules for all AI coding agents (Claude Code, Cursor, Antigravity, GitHub Copilot, Codex, Windsurf):**
1. **NEVER modify any file inside `engine/` or `core-android/`** unless the human owner explicitly commands a motor/driver bugfix and authorizes the change.
2. **NEVER bypass or weaken CI safety checks** (`.github/workflows/ci.yml`) or safety tests to make a failing build pass.
3. **NEVER access `UsbManager` or raw FitPro frames from `app/`**.

### Zone B — REPLACEABLE UI SHELL (**OPEN FOR MODIFICATION & FULL REWRITES**)
- `app/` — User interface (WebView HTML/CSS/JS, Jetpack Compose, or any future UI stack), walker profiles, display preferences, optional BLE chest-strap (`HeartRate.kt`), and debug-only developer test observer (`app/src/debug/.../PhysicalLab.kt` + `LabSupport.kt`).
- `docs/` — Documentation and UI contract reference.

When asked to redesign the UI, adapt the layout for another ProForm / NordicTrack / Freemotion screen size (7" to 22", landscape or portrait), or add features (workouts, Zwift, MQTT / Home Assistant, localization):
- Work **exclusively inside `app/`** (or in a separate module consuming `:core-android`).
- Follow **`docs/BOX_CONTRACT.md`** as your sole API reference to the treadmill.

---

## 2. Résumé en Français (Règles IA)

- **Zone Figée (INTERDICTION DE MODIFIER)** : `engine/`, `core-android/`, `build.gradle.kts`, `.github/`. Ne jamais modifier la logique moteur ou sécurité sans autorisation explicite de l'utilisateur.
- **Zone Libre (Écran remplaçable à 100 %)** : `app/`. Toute refonte d'interface ou nouvelle fonctionnalité doit s'appuyer uniquement sur le contrat documenté dans `docs/BOX_CONTRACT.md`.
- **Validation avant fin de tâche** : Toujours exécuter `node tools/ui-check.js --strict && ./gradlew :engine:test :core-android:testDebugUnitTest :app:testDebugUnitTest :app:assembleDebug` sur une seule ligne.
