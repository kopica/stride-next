# STRIDE Next — Roadmap

*[Lire en français](#stride-next--feuille-de-route-fr)*

STRIDE Next is built around a simple promise: **a fast, offline-first, safety-critical treadmill console** that respects older embedded hardware (Android 7.0 / Chromium 51) while remaining open to a broader community of runners and FitPro treadmill owners.

Every feature on this roadmap must respect our **Two-Zone Architecture**:
- **Zone A (`:engine` + `:core-android`)**: Safety-first, deterministic, heavily tested. Never compromised for convenience.
- **Zone B (`:app`)**: Fast, lightweight, and extensible via plugins (`STRIDE_HUDS`).

---

## Phase 1 — Core Training & Reliability (Next Up)

High-impact features that directly elevate daily workouts without adding bloat.

- [ ] **Target HR Auto-Regulation & Enhanced Zone Lock**
  - Build on the existing *long-press target zone lock* and *median-5 + dual-EMA* HR filtering.
  - Add clearer visual feedback across both `Studio` Cardio pages (tinted target zone band on the HR curve, distinct high/low indicators).
  - Add optional, gentle incline or speed adjustments in small, safe increments to prevent cardiac drift (ideal for Zone 2 / polarized 80/20 training).
  - Strictly respects `Read-Then-Write`: any physical console button press (or HR signal loss) immediately overrides or pauses auto-regulation.
- [ ] **On-Demand Lap / Interval Timer & 2-Speed Toggle**
  - Subtle, tap-activated lap timer showing lap number, duration, average pace, and average HR—invisible during steady free runs.
  - Optional **Effort / Recovery 2-speed quick toggle** for spontaneous HIIT or tempo intervals without building a workout file.
- [ ] **Optional Session Goals (Time / Distance)**
  - Hidden when unused so free runs stay completely uncluttered.
  - When a goal is set, display a slim progress bar and tap-to-toggle *elapsed ↔ remaining* readout on `Studio`.
- [ ] **Lightweight Structured Workouts (`.zwo` / JSON)**
  - Support structured interval blocks and linear ramps (e.g., warmups, Norwegian 4×4, cooldowns) using standard `.zwo` files or simple local JSON presets.
  - Overlay the **upcoming target profile** on the `Studio` HUD graph.
  - Add a **3-second visual/audio pre-alert** before speed or incline changes.
- [ ] **Session Crash Recovery (*Pick Up Where You Left Off*)**
  - Periodically checkpoint active workout state locally (every 10–15 s).
  - Offer a one-tap resume prompt if the WebView or console restarts mid-session.

---

## Phase 2 — Interoperability & Community Adoption

Making STRIDE Next easy to adopt across different treadmills and ecosystems—**with zero cloud dependency**.

- [ ] **Standard Workout Exports (`.FIT` / `.TCX`) & Splits**
  - Export completed sessions to standard `.TCX` / `.FIT` formats for Strava, Garmin, or Apple Health.
  - Display per-kilometer / per-mile **splits** in the post-workout summary.
- [ ] **Embedded Local Wi-Fi Web Portal**
  - Lightweight on-console HTTP server (e.g., `http://<console-ip>:8080`) accessible from any phone or computer on the local network.
  - Download `.FIT`/`.TCX` exports and upload `.zwo`/`.gpx` workouts without ADB or cloud accounts.
- [ ] **Read-Only BLE FTMS Broadcast**
  - Broadcast speed, incline, distance, and HR as a standard Bluetooth FTMS treadmill to external apps (Zwift, Kinomap) or watches.
  - **Strictly read-only**: external devices can never write motor commands to Zone A.
  - *Hardware note*: dependent on whether a given console's Bluetooth chipset supports BLE Peripheral / Advertising under Android 7.0.
- [ ] **Multi-Treadmill Profiles, Incline Offset & Easy Onboarding**
  - Configurable hardware profiles (USB VID/PID, speed/incline/decline limits) and a community-maintained `COMPATIBILITY.md` matrix.
  - Optional **"zero-incline offset"** (e.g., treat 1% belt grade as flat 0% for elevation gain calculations).
  - Streamlined `FlightRecorder` (`DUMP_FLIGHTBOX`) issue template for onboarding new ProForm / NordicTrack / Freemotion boards.
  - Prebuilt APK releases on GitHub Releases with step-by-step installation guides.

---

## Phase 3 — Comfort & Zone B Extensions

Optional enhancements that fit cleanly into the plugin architecture.

- [ ] **Cinema / Night HUD (`hud-cinema.js`)**: Ultra-minimal, pure-black display with large color-coded HR and dimmed side controls for dark rooms.
- [ ] **Bluetooth HID Remote Support**: Map inexpensive BLE media/ring remotes to `+`/`−` speed and incline for eyes-free control.
- [ ] **Ghost Pacer on `Track` HUD**: A second marker on the 400 m oval pacing your target speed or personal best.
- [ ] **Flexible Graph Scaling Option**: Toggle between fixed `readBoardLimits` Y-axes (already the default on `Studio`) and zoomed dynamic scaling across chart-enabled HUDs.
- [ ] **GPX Incline Simulation ("Out & Back")**: Auto-follow real-world elevation profiles from GPX files, with automatic reverse return for non-looping routes.

---

## Non-Goals (What We Won't Build)

To keep STRIDE Next fast, reliable, and maintenance-friendly on embedded Android consoles, the following are **explicitly out of scope**:

- **No Cloud Accounts, Subscriptions, or Telemetry**: Your treadmill works 100% offline.
- **No 3D Worlds, Virtual Coaches, or Video Streaming**: Too heavy for older MediaTek / Android 7.0 consoles and redundant for users watching their own media.
- **No System-Wide Floating Overlays**: Fragile across Android versions and unnecessary on a dedicated console shell.

---

## Contributing

- **Build a custom HUD**: Everything in Zone B (`app/src/main/assets/app/huds/`) is open for custom layouts without touching motor safety.
- **Test on another FitPro console**: Capture a `DUMP_FLIGHTBOX` trace and open an issue so we can expand hardware compatibility.

---
---

# STRIDE Next — Feuille de route (FR)

STRIDE Next repose sur une promesse simple : **une console de tapis de course rapide, 100 % hors ligne et centrée sur la sécurité**, conçue pour tourner de manière fluide sur du matériel embarqué ancien (Android 7.0 / Chromium 51) tout en s'ouvrant à une large communauté de coureurs.

Chaque évolution respecte notre **architecture en deux zones** :
- **Zone A (`:engine` + `:core-android`)** : Sécurité moteur stricte, déterministe et testée. Aucun compromis.
- **Zone B (`:app`)** : Interface légère, modulaire et extensible par plugins (`STRIDE_HUDS`).

---

## Phase 1 — Entraînement & Fiabilité (Prochaines étapes)

Les ajouts à plus forte valeur ajoutée pour l'entraînement quotidien, sans alourdir la console.

- [ ] **Auto-régulation par fréquence cardiaque & verrouillage de zone renforcé**
  - S'appuie sur le *verrouillage de zone par appui long* et le filtrage cardiaque existant (*median-5* + double EMA).
  - Retour visuel plus lisible sur les **2 pages Cardio** de `Studio` (bande de zone cible teintée sur la courbe HR, indicateurs distincts *trop haut* / *trop bas*).
  - Ajustement doux optionnel de l'inclinaison ou de la vitesse par petits paliers pour éviter la dérive cardiaque (idéal pour la Zone 2 et l'entraînement polarisé 80/20).
  - Respecte strictement `Read-Then-Write` : tout appui sur les boutons physiques du tapis (ou perte de capteur FC) reprend immédiatement la main ou met en pause l'auto-régulation.
- [ ] **Chrono « Tour / Intervalle » (Lap) & bascule rapide 2 vitesses**
  - Chrono de tour discret activé au toucher (numéro, durée, allure moyenne, FC moyenne) — invisible en course libre continue.
  - Bascule rapide optionnelle **Effort / Récup** entre deux vitesses pour du fractionné improvisé sans devoir créer de fichier d'entraînement.
- [ ] **Objectif de séance optionnel (Temps / Distance)**
  - Totalement masqué lorsqu'il n'est pas utilisé pour garder l'écran épuré.
  - Lorsqu'un objectif est actif, fine barre de progression et bascule *écoulé ↔ restant* sur `Studio`.
- [ ] **Séances structurées légères (`.zwo` / JSON)**
  - Exécution de blocs d'intervalles et de rampes progressives (échauffement, Norwegian 4×4, retour au calme) via des fichiers `.zwo` standards ou des presets JSON locaux.
  - Superposition de la **courbe cible à venir** sur le graphique du HUD `Studio`.
  - **Pré-alerte visuelle et sonore 3 secondes avant** chaque changement de vitesse ou de pente.
- [ ] **Reprise après redémarrage (*Session Recovery*)**
  - Sauvegarde locale automatique d'un point de reprise toutes les 10–15 secondes.
  - Proposition de reprise en un clic si la WebView ou la console redémarre en pleine séance.

---

## Phase 2 — Interopérabilité & Ouverture communautaire

Rendre STRIDE Next facile à adopter sur d'autres tapis et avec d'autres écosystèmes — **sans jamais dépendre du cloud**.

- [ ] **Export standardisé (`.FIT` / `.TCX`) & *Splits***
  - Génération de fichiers `.TCX` / `.FIT` compatibles Strava, Garmin ou Apple Health.
  - Affichage des temps de passage par kilomètre / mile (**splits**) dans le résumé de fin de séance.
- [ ] **Mini portail web local Wi-Fi**
  - Serveur HTTP léger embarqué sur la console (ex. `http://<ip-du-tapis>:8080`) accessible depuis un téléphone ou un ordinateur sur le même réseau.
  - Permet de récupérer ses exports `.FIT`/`.TCX` et de déposer des séances `.zwo`/`.gpx` sans ADB ni compte cloud.
- [ ] **Diffusion BLE FTMS en lecture seule**
  - Expose la vitesse, la pente, la distance et la FC en Bluetooth FTMS standard vers des apps externes (Zwift, Kinomap) ou une montre.
  - **Strictement en lecture seule** : aucune application externe ne peut envoyer de commande moteur à la Zone A.
  - *Note matérielle* : dépend de la prise en charge du mode *BLE Peripheral / Advertising* par la puce Bluetooth de chaque console sous Android 7.0.
- [ ] **Profils multi-tapis, offset de pente & installation simplifiée**
  - Profils matériels configurables (VID/PID USB, limites vitesse/inclinaison/déclinaison) et matrice `COMPATIBILITY.md` maintenue avec la communauté.
  - Option d'**offset de pente « 0 % réel »** (ex. considérer `1 %` comme plat pour le calcul de dénivelé).
  - Modèle d'issue GitHub basé sur `FlightRecorder` (`DUMP_FLIGHTBOX`) pour supporter d'autres cartes ProForm / NordicTrack / Freemotion.
  - Publications d'APK précompilés dans *GitHub Releases* avec guide d'installation pas-à-pas.

---

## Phase 3 — Confort & Extensions Zone B

Améliorations optionnelles qui s'intègrent proprement via le système de plugins.

- [ ] **HUD « Cinéma / Nuit » (`hud-cinema.js`)** : Affichage noir pur ultra-épuré avec gros BPM coloré par zone et contrôles latéraux atténués pour courir dans le noir.
- [ ] **Support télécommande Bluetooth HID** : Associer une mini-télécommande média/bague BLE aux commandes `+`/`−` de vitesse et d'inclinaison.
- [ ] **Lièvre visuel (*Ghost Pacer*) sur le HUD `Track`** : Un second repère sur l'ovale 400 m qui tourne à l'allure cible ou à celle de votre meilleure séance.
- [ ] **Option d'échelle verticale des graphiques** : Bascule entre axes Y fixes calés sur `readBoardLimits` (déjà le comportement par défaut sur `Studio`) et zoom dynamique sur les HUDs graphiques.
- [ ] **Simulation de pente GPX (« Aller-retour »)** : Pilotage automatique de l'inclinaison depuis un fichier GPX, avec inversion automatique du dénivelé pour le retour si le tracé ne boucle pas.

---

## Hors périmètre (Ce que nous ne ferons pas)

Pour préserver la rapidité, la fiabilité et la simplicité de STRIDE Next sur consoles embarquées :

- **Aucun compte cloud, abonnement ou télémétrie** : le tapis fonctionne 100 % hors ligne.
- **Aucun monde 3D, coach virtuel ou streaming vidéo intégré** : trop lourd pour les consoles MediaTek / Android 7.0 et redondant si vous regardez déjà vos propres contenus.
- **Aucune surcouche flottante système (*overlay*)** : instable selon les versions d'Android et inutile sur une console dédiée.

---

## Contribuer

- **Créer un HUD personnalisé** : Tout ce qui vit en Zone B (`app/src/main/assets/app/huds/`) peut être étendu librement sans toucher à la sécurité moteur.
- **Tester sur un autre tapis FitPro** : Capturez une trace `DUMP_FLIGHTBOX` et ouvrez une issue pour enrichir la compatibilité matérielle.
