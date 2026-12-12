# AGENTS.md — AI & Contributor Architectural Boundaries

> **CRITICAL SAFETY NOTICE**: This repository drives a physical motorized treadmill over USB (FitPro motor control board). An unintended change to the motor protocol, safety firewall, or USB lifecycle can leave a belt moving or break hardware cohabitation.

---

## 1. Two-Zone Architecture (Frozen Box vs. Replaceable UI)

### Zone A — FROZEN TREADMILL BOX (**STRICTLY READ-ONLY**)
- `engine/` — Pure-JVM FitPro protocol, `SafetyFrameFirewall`, `DMK` safety-key latch, physical button precedence, workout state machine, `FlightRecorder`, and hardware safety tests.
- `core-android/` — Android `TreadmillBox` console driver (USB HID auto-discovery, permission handling, automatic idle USB release, crash black-box persistence, conflated UI state isolation, and `SimulatedTreadmillBox`).
- `core.lock` — Cryptographic SHA-256 seal of the Frozen Treadmill Box, verified on every build (`verifyCoreLock`) and in GitHub Actions (`.github/workflows/box-guard.yml`).
- `build.gradle.kts`, `settings.gradle.kts`, `.github/` — Build integrity gates and CI enforcement.

**Rules for all AI coding agents (Claude Code, Cursor, Antigravity, GitHub Copilot, Codex, Windsurf):**
1. **NEVER modify any file inside `engine/` or `core-android/`** unless the human owner explicitly commands a motor/driver bugfix and authorizes breaking the seal.
2. **NEVER edit, regenerate, or bypass `core.lock` or `verifyCoreLock`** to make a failing build pass. If `verifyCoreLock` fails, revert your changes in Zone A immediately (`git checkout -- engine/ core-android/ core.lock build.gradle.kts`).
3. **NEVER access `UsbManager` or raw FitPro frames from `app/`**.

### Zone B — REPLACEABLE UI SHELL (**OPEN FOR MODIFICATION & FULL REWRITES**)
- `app/` — User interface (WebView HTML/CSS/JS, Jetpack Compose, or any future UI stack), walker profiles, display preferences (`Settings.kt`), optional BLE chest-strap (`HeartRate.kt`), and developer test observer (`PhysicalLab.kt`).
- `docs/` — Documentation and UI contract reference.

When asked to redesign the UI, adapt the layout for another ProForm / NordicTrack / Freemotion screen size (7" to 22", landscape or portrait), or add features (workouts, Zwift, MQTT / Home Assistant, localization):
- Work **exclusively inside `app/`** (or in a brand-new standalone project consuming `dev.stride:treadmill-box:1.0.0`).
- Follow **`docs/BOX_CONTRACT.md`** as your sole API reference to the treadmill.

---

## 2. Résumé en Français (Règles IA)

- **Zone Figée (INTERDICTION DE MODIFIER)** : `engine/`, `core-android/`, `core.lock`, `build.gradle.kts`, `.github/`. Ne jamais régénérer `core.lock` pour contourner un échec de compilation.
- **Zone Libre (Écran remplaçable à 100 %)** : `app/`. Toute refonte d'interface ou nouvelle fonctionnalité doit s'appuyer uniquement sur le contrat documenté dans `docs/BOX_CONTRACT.md`.
- **Validation avant fin de tâche** : Toujours exécuter `./gradlew verifyCoreLock :engine:test :app:assembleDebug` sur une seule ligne.
