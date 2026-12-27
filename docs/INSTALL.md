# Installing STRIDE Next / Installer STRIDE Next

> ⚠️ **Safety first / Sécurité d'abord :** Read [SAFETY.md](../SAFETY.md) before installing or running this software on a physical treadmill. Your physical safety key (`DMK`) remains the primary emergency stop. A factory reset restores the stock iFit software at any time.

---

## English Guide

This guide takes a compatible FitPro Android treadmill console (tested on **ProForm MP10-ARGON**, Android 7.0, USB HID `0x213C:0x0002`) from iFit to **STRIDE Next**.

> **Important (FitPro USB rule):** STRIDE Next talks directly to the motor board over USB-HID. **iFit must not be running at the same time**, otherwise it keeps control of the USB hardware.
>
> **Good news:** Like QZ Fitness's FitPro USB setup, **a factory reset is usually not required** just to install and try STRIDE Next. You only need a reset if you want a clean slate or if iFit prevents you from accessing Android Settings.

### Choose your method

| Method | Computer needed? | Build tools needed? | Best for |
| :--- | :--- | :--- | :--- |
| **1. Console browser (no ADB)** | **No** | **No** | **Simplest** — install directly from the treadmill screen |
| **2. Guided script (`tools/install.sh`)** | Yes (macOS / Linux / WSL) | No (with release APK) | **Permanent setup** — disables `com.ifit.eru` so it can't restart after a reboot |
| **3. Developer build (`gradlew`)** | Yes (JDK 17 + Android SDK) | Yes | Modifying or testing from source |

---

### What you need

- A compatible **ProForm / NordicTrack / Freemotion** FitPro Android console.
- A **Wi-Fi connection** on the console.
- *(Optional)* A **paperclip** if you ever want to factory reset.
- *(Method 2 & 3 only)* A computer on the same Wi-Fi network with **`adb`** ([Android Platform Tools](https://developer.android.com/tools/releases/platform-tools)).

---

### Step 1 — Enter Privileged Mode & stop iFit

1. **Enter Privileged Mode** (to reach the Android desktop / Settings):
   - On the main iFit screen, tap an empty area **10 times**, wait **7 seconds**, then tap the same spot **10 more times**.
   - If prompted, enter the response code matching the displayed challenge code (via manufacturer support or a calculator such as <https://getresponsecode.com>).
   - Open Android **Settings**.
   *(For screenshots of these Android/iFit screens, see the original [STRIDE install guide](https://github.com/keranm/strideApp/blob/main/docs/INSTALL.md) or [QZ Companion guide](https://github.com/cagnulein/QZCompanionNordictrackTreadmill).)*

2. **Stop iFit so it releases the USB board:**
   - Open **Settings → Apps → iFit Admin (`com.ifit.eru`)**:
     - Tap **Force stop**.
     - Go to **Special access → Display over other apps** → set to **Not allowed**.
     - Go to **Special access → Modify system settings** → turn **Off**.
   - Open **Settings → Apps → iFit (`com.ifit.standalone`)** (if present):
     - Tap **Force stop** (or **Uninstall** if you don't plan to use iFit).

---

### Step 2 — Install STRIDE Next

#### Method 1 — Directly from the console browser (Simplest, no computer)

1. Make sure the console is connected to **Wi-Fi**.
2. Open the Android **Browser** on the console.
3. Go to the latest release page:
   **<https://github.com/kopica/stride-next/releases/latest>**
4. Under **Assets**, download **`stride-next-*.apk`**.
5. Open the downloaded APK. If Android blocks installation, open **Settings** when prompted and enable **Unknown sources** / **Allow from this source**, then try again.
6. Launch **STRIDE Next** from the Android app list.

> *Note:* Without ADB, `com.ifit.eru` may restart after a full power cycle on some consoles. If that happens, force-stop it again or use **Method 2** below to disable it permanently.

#### Method 2 — Guided Script over ADB (Recommended for permanent setup)

1. On the console, go to **Settings → About tablet** and tap **Build number** 7 times to enable **Developer options**.
2. Open **Settings → Developer options**, turn on **USB debugging**, and note the console's **IP address** (under **About tablet → Status**).
3. On your computer, download `stride-next-*.apk` from **[releases/latest](https://github.com/kopica/stride-next/releases/latest)** *(or pass `--build` if you have JDK 17 + Android SDK)* and run:

   ```bash
   ./tools/install.sh
   ```

   Or pass options directly:

   ```bash
   ./tools/install.sh --device <console-ip>:5555 --apk ./stride-next-*.apk
   ```

   The script checks `adb`, connects to the console, disables `com.ifit.eru`, installs the APK, and launches **STRIDE Next**.

   > **First connection prompt:** If `adb` shows `unauthorized`, check the treadmill screen, tick **Always allow from this computer**, and tap **Allow**.

#### Method 3 — Developer Manual Install (Build from Source)

Requires **JDK 17**, **Node.js 20+**, and **Android SDK**.

```bash
./gradlew :app:assembleDebug
adb connect <console-ip>:5555
adb shell pm disable-user --user 0 com.ifit.eru
adb install -r app/build/outputs/apk/debug/app-debug.apk
adb shell am start -n dev.stride.next/.MainActivity
```

---

### Step 3 — First-Run Verification

1. When Android asks to allow **STRIDE Next** to access the USB FitPro device (`0x213C:0x0002`), tick **Use by default** and tap **OK**.
2. Confirm the console displays your live board limits (speed & incline) and shows **IDLE / Ready**.
3. **Safety key check:** Pull the physical `DMK` safety key — verify the screen switches to the safety-key hold state. Put the key back and explicitly acknowledge recovery.
4. *(Optional — developers)* Run the guided on-treadmill lab:
   ```bash
   STRIDE_DEVICE=<console-ip>:5555 ./tools/lab/lab-run.sh --all
   ```

---

### Optional: Factory Reset (Clean Slate or Recovery)

Only needed if iFit locks you out of Settings, or if you want to restore the console completely to factory iFit:

1. Hold the pinhole reset button with a paperclip while switching on the treadmill's main power.
2. Release when *System recovery* appears and wait 5–10 minutes.
3. To install STRIDE Next from a fresh reset, **stay offline** while completing Step 1 (`com.ifit.eru` force-stop + revoke permissions), then join Wi-Fi for Step 2.

---

### Troubleshooting & Rollback

- **Device is `unauthorized`:** Accept the *Allow USB debugging?* popup on the console screen, then run `adb disconnect && adb connect <console-ip>:5555`.
- **USB board already claimed / no telemetry:** `com.ifit.eru` or `com.ifit.standalone` is still running. Force-stop both (or run `./tools/install.sh` to disable `com.ifit.eru`).
- **Return to stock iFit:** Run `adb shell pm enable com.ifit.eru`, or simply perform a **factory reset**.
- **Note on release APKs:** APKs published on GitHub Releases are debug-signed (`:app:assembleDebug`) so they install seamlessly over local builds.

---

## Guide Français (Résumé complet)

> ⚠️ **Lisez [SAFETY.md](../SAFETY.md) avant d'installer ou d'utiliser ce logiciel sur un tapis roulant.** La clé de sécurité physique (`DMK`) reste votre arrêt d'urgence principal. Un **factory reset** restaure iFit à tout moment.

> **Règle FitPro USB :** STRIDE Next pilote directement la carte moteur en USB-HID. **iFit ne doit pas tourner en même temps** (sinon il garde la main sur le port USB). Comme pour la version FitPro USB de QZ Fitness, **un factory reset n'est généralement pas nécessaire** pour essayer l'app.

### Quelle méthode choisir ?

- **Méthode 1 — Navigateur de la console, sans ADB (La plus simple)** : aucun ordinateur requis.
  1. Passez en **mode privilégié** (`10 taps` dans une zone vide, pause `7 s`, `10 taps`, code réponse).
  2. Dans **Paramètres → Applications**, faites *Forcer l'arrêt* sur **iFit Admin (`com.ifit.eru`)** et retirez *Superposition d'écran* + *Modification des paramètres système*. Arrêtez aussi **iFit (`com.ifit.standalone`)** si présent.
  3. Ouvrez le navigateur de la console → **<https://github.com/kopica/stride-next/releases/latest>** → téléchargez **`stride-next-*.apk`**.
  4. Ouvrez l'APK (autorisez *Sources inconnues* si demandé) et lancez **STRIDE Next**.
  *(Note : sans ADB, `com.ifit.eru` peut se relancer après un redémarrage complet.)*
- **Méthode 2 — Script guidé `./tools/install.sh` (Recommandée pour un usage permanent)** : sur un ordinateur (macOS / Linux / WSL) avec `adb`, activez *Options pour les développeurs* (*Build number* × 7) → *Débogage USB* sur la console, notez son IP, puis lancez `./tools/install.sh`. Le script désactive `com.ifit.eru`, installe l'APK et lance **STRIDE Next**.
- **Méthode 3 — Compilation développeur** : `./gradlew :app:assembleDebug` puis `adb install -r`.

### 1er lancement & retour arrière

- Acceptez la permission USB FitPro (`0x213C:0x0002`), vérifiez les limites vitesse/inclinaison, puis testez le retrait/remise de la clé de sécurité (`DMK`).
- Pour revenir à iFit : `adb shell pm enable com.ifit.eru` ou un **factory reset**.
