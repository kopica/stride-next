/* ===========================================================================
   STRIDE Next — Internationalisation (Français / English).
   Pure ES5 for Android 7.0 (Chromium 51) compatibility.
   =========================================================================== */
(function (global) {
  'use strict';

  function lang() {
    try {
      var s = JSON.parse(global.Stride.settingsJson());
      return s && s.language === 'en' ? 'en' : 'fr';
    } catch (e) {
      return 'fr';
    }
  }

  var DICT = {
    'locale': { en: 'en-US', fr: 'fr-FR' },
    'guest': { en: 'Guest', fr: 'Invité' },
    'greet_morning': { en: 'Good morning', fr: 'Bonjour' },
    'greet_afternoon': { en: 'Good afternoon', fr: 'Bon après-midi' },
    'greet_evening': { en: 'Good evening', fr: 'Bonsoir' },
    'greet_hello': { en: 'Hello', fr: 'Bonjour' },
    'welcome': { en: 'Welcome', fr: 'Bienvenue' },
    'who_walking': { en: "Who's walking?", fr: 'Qui marche ?' },
    'add_people': { en: 'Add walker', fr: 'Ajouter' },
    'ready_to_walk': { en: 'Ready when you are', fr: 'Prêt à démarrer' },
    'start_walk': { en: 'Start walk', fr: 'Démarrer' },
    'start_walk_hint': { en: '3 s countdown, then warm-up', fr: 'décompte 3 s puis mise en route' },
    'back_btn': { en: '← BACK', fr: '← RETOUR' },
    'quit_btn': { en: 'QUIT APP', fr: 'QUITTER' },
    'settings_btn': { en: 'SETTINGS', fr: 'PARAMÈTRES' },
    'safety_foot_default': {
      en: 'Clip the safety key on first — 3 s countdown before the belt starts.',
      fr: 'Attachez la clé de sécurité — décompte de 3 s avant le départ du tapis.'
    },

    // HUD
    'mode_ready': { en: 'ready', fr: 'prêt' },
    'mode_warming_up': { en: 'warming up', fr: 'échauffement' },
    'mode_cooling_down': { en: 'cooling down', fr: 'récupération' },
    'mode_resuming': { en: 'resuming', fr: 'reprise' },
    'mode_working_out': { en: 'working out', fr: 'en séance' },
    'mode_paused': { en: 'paused', fr: 'en pause' },
    'started_at': { en: 'Start {t}', fr: 'Début {t}' },
    'incline': { en: 'Incline', fr: 'Inclinaison' },
    'actual': { en: 'actual', fr: 'actuelle' },
    'speed': { en: 'Speed', fr: 'Vitesse' },
    'pace': { en: 'Pace', fr: 'Allure' },
    'avg_short': { en: 'avg', fr: 'moy.' },
    'tap_unit_hint': { en: 'tap for unit', fr: 'toucher : unité' },
    'phase_starting': { en: 'Starting…', fr: 'Démarrage…' },
    'phase_resuming': { en: 'Resuming…', fr: 'Reprise…' },
    'phase_starting_stop': { en: 'press STOP to cancel', fr: 'appuyez sur STOP pour annuler' },
    'phase_warmup': { en: 'Warm up', fr: 'Échauffement' },
    'phase_cooldown': { en: 'Cool down', fr: 'Récupération' },
    'phase_warmup_skip': { en: 'easing in — skip whenever you’re ready', fr: 'mise en route — passez quand vous êtes prêt' },
    'phase_cooldown_skip': { en: 'easing down — skip to finish', fr: 'retour au calme — passez pour terminer' },
    'btn_skip': { en: 'SKIP', fr: 'PASSER' },
    'laps_cap': { en: 'laps · 400 m', fr: 'tours · 400 m' },
    'elapsed': { en: 'Elapsed', fr: 'Temps' },
    'distance': { en: 'Distance', fr: 'Distance' },
    'calories': { en: 'Calories', fr: 'Calories' },
    'heart_rate': { en: 'Heart rate', fr: 'Fréquence card.' },
    'speed_selected': { en: 'Selected speed', fr: 'Vitesse sélectionnée' },
    'incline_selected': { en: 'Selected incline', fr: 'Inclinaison sélectionnée' },
    'btn_fan': { en: 'FAN', fr: 'VENTILO' },
    'btn_stop': { en: 'STOP', fr: 'STOP' },
    'fan_off': { en: 'OFF', fr: 'ARRÊT' },
    'fan_low': { en: 'LOW', fr: 'BAS' },
    'fan_medium': { en: 'MEDIUM', fr: 'MOYEN' },
    'fan_high': { en: 'HIGH', fr: 'HAUT' },
    'fan_auto': { en: 'AUTO', fr: 'AUTO' },

    // Pause / Summary / DMK / Sleep
    'workout_paused': { en: 'Workout paused', fr: 'Séance en pause' },
    'time_in': { en: '{t} in', fr: '{t} écoulées' },
    'belt_stopped_lc': { en: 'the belt has stopped', fr: 'le tapis est arrêté' },
    'btn_resume': { en: 'RESUME', fr: 'REPRENDRE' },
    'btn_end_workout': { en: 'END WORKOUT', fr: 'TERMINER LA SÉANCE' },
    'resume_speed_note': {
      en: 'Speed on resume (mph)',
      fr: 'À la reprise, le tapis repartira à cette vitesse (mph)'
    },
    'nice_work': { en: 'Nice work', fr: 'Beau travail' },
    'nice_work_name': { en: 'Nice work, {name}', fr: 'Beau travail, {name}' },
    'walk_complete': { en: 'workout complete', fr: 'séance terminée' },
    'time': { en: 'Time', fr: 'Durée' },
    'avg_speed': { en: 'Avg speed', fr: 'Vitesse moy.' },
    'max_speed': { en: 'Max speed', fr: 'Vitesse max' },
    'avg_incline': { en: 'Avg incline', fr: 'Pente moy.' },
    'btn_done': { en: 'DONE', fr: 'TERMINER' },
    'safety_removed': { en: 'Safety key removed', fr: 'Clé de sécurité retirée' },
    'safety_insert': { en: 'Insert the key to activate the treadmill', fr: 'Insérez la clé pour activer le tapis' },
    'btn_key_back': { en: 'KEY IS BACK IN', fr: 'CLÉ REMISE' },
    'tap_to_wake': { en: 'Tap to wake', fr: 'Touchez pour réveiller' },
    'sleep_asleep_h': { en: 'The treadmill is asleep.', fr: 'Le tapis est en veille.' },
    'sleep_asleep_p': { en: 'Wake the machine as well?', fr: 'Réveiller aussi le tapis ?' },
    'sleep_waking_h': { en: 'Waking the machine…', fr: 'Réveil du tapis…' },
    'sleep_waking_p': { en: 'It takes a moment to come back.', fr: 'Cela prend un instant.' },
    'sleep_unreach_h': { en: 'The machine did not answer.', fr: "Le tapis n'a pas répondu." },
    'sleep_unreach_p': {
      en: 'Switch it off at the wall, wait a moment, and switch it back on.',
      fr: 'Éteignez-le au mur, attendez un instant, puis rallumez-le.'
    },
    'btn_wake': { en: 'WAKE', fr: 'RÉVEILLER' },
    'btn_not_now': { en: 'NOT NOW', fr: 'PAS MAINTENANT' },

    // Settings
    'sx_title': { en: 'Settings', fr: 'Paramètres' },
    'sx_close': { en: 'CLOSE', fr: 'FERMER' },
    'nav_people': { en: 'Walkers', fr: 'Marcheurs' },
    'nav_hr': { en: 'Heart rate', fr: 'Fréquence card.' },
    'nav_deck': { en: 'Treadmill', fr: 'Tapis' },
    'nav_screen': { en: 'Display', fr: 'Affichage' },
    'nav_about': { en: 'About', fr: 'À propos' },

    'who_sub': {
      en: 'Each walker remembers their preferred speed display (km/h, Pace, or mph).',
      fr: 'Chaque marcheur conserve son unité d’affichage de vitesse préférée (km/h, Allure ou mph).'
    },
    'household': { en: 'Walkers', fr: 'Profils' },
    'add_someone': { en: 'Add someone', fr: 'Ajouter un marcheur' },
    'name_placeholder': { en: 'Name', fr: 'Prénom' },
    'btn_add': { en: 'ADD', fr: 'AJOUTER' },
    'btn_remove': { en: 'REMOVE', fr: 'SUPPRIMER' },
    'default_walker_row': { en: 'Default walker', fr: 'Marcheur par défaut' },
    'ask_every_time': { en: 'Ask every time', fr: 'Demander à chaque fois' },
    'guest_walks': { en: 'Allow Guest walk', fr: 'Autoriser Invité' },
    'kb_shift': { en: 'SHIFT', fr: 'MAJ' },
    'kb_delete': { en: 'DELETE', fr: 'EFFACER' },
    'kb_space': { en: 'space', fr: 'espace' },
    'kb_done': { en: 'DONE', fr: 'OK' },

    'hr_sub': {
      en: 'Pair a standard Bluetooth heart-rate chest strap (Polar, Garmin, Wahoo, Coospo, Fitbit…).',
      fr: 'Appairez une ceinture ou un capteur cardiaque Bluetooth standard (Polar, Garmin, Wahoo, Coospo, Fitbit…).'
    },
    'hr_source': { en: 'Heart rate source', fr: 'Source du pouls' },
    'hr_auto': { en: 'Automatic', fr: 'Automatique' },
    'hr_strap_only': { en: 'Strap only', fr: 'Ceinture seule' },
    'hr_board_only': { en: 'Grips only', fr: 'Poignées seules' },
    'hr_paired_group': { en: 'Paired strap', fr: 'Ceinture appairée' },
    'hr_none_paired': { en: 'No strap paired', fr: 'Aucune ceinture appairée' },
    'hr_connected': { en: 'Connected', fr: 'Connectée' },
    'hr_not_in_range': { en: 'Searching / out of range', fr: 'Recherche / hors de portée' },
    'btn_forget': { en: 'FORGET', fr: 'OUBLIER' },
    'btn_scan': { en: 'SCAN', fr: 'RECHERCHER' },
    'btn_scanning': { en: 'SCANNING…', fr: 'RECHERCHE…' },
    'btn_pair': { en: 'PAIR', fr: 'APPAIRER' },
    'hr_none_found': { en: 'No straps found yet — put yours on so it wakes up.', fr: 'Aucun capteur détecté — mettez-le sur vous pour l’activer.' },

    'deck_sub': {
      en: 'Warm-up and cool-down preferences. Hardware limits are read directly from the FitPro board.',
      fr: 'Réglages d’échauffement et de récupération. Les limites matérielles sont lues sur la carte FitPro.'
    },
    'deck_warmup': { en: 'Warm-up duration', fr: 'Durée d’échauffement' },
    'deck_cooldown': { en: 'Cool-down duration', fr: 'Durée de récupération' },
    'deck_warmup_speed': { en: 'Warm-up speed', fr: 'Vitesse d’échauffement' },
    'deck_limits': { en: 'Detected hardware limits', fr: 'Limites matérielles détectées' },

    'screen_sub': {
      en: 'Language, text/button scale, brightness, and idle screen sleep.',
      fr: 'Langue, taille de l’interface, luminosité et mise en veille.'
    },
    'lang_row': { en: 'Language', fr: 'Langue' },
    'ui_scale_row': { en: 'Interface scale', fr: 'Taille du texte et des boutons' },
    'brightness': { en: 'Brightness', fr: 'Luminosité' },
    'bright_dim': { en: 'Dim', fr: 'Faible' },
    'bright_normal': { en: 'Normal', fr: 'Normale' },
    'bright_bright': { en: 'Bright', fr: 'Forte' },
    'sleep_after': { en: 'Screen sleep after', fr: 'Veille écran après' },

    'about_sub': {
      en: 'STRIDE Next — Sealed FitPro Engine architecture.',
      fr: 'STRIDE Next — Architecture à moteur FitPro scellé.'
    },
    'treadmill_board': { en: 'Treadmill board', fr: 'Carte du tapis' },
    'console': { en: 'Console', fr: 'Console' },
    'reset_every': { en: 'Reset settings to defaults', fr: 'Réinitialiser les paramètres' },
    'btn_reset': { en: 'RESET', fr: 'RÉINITIALISER' }
  };

  function t(key, vars) {
    var entry = DICT[key];
    var l = lang();
    var s = entry ? (entry[l] || entry.fr || entry.en) : key;
    if (vars) {
      Object.keys(vars).forEach(function (k) {
        s = s.split('{' + k + '}').join(vars[k]);
      });
    }
    return s;
  }

  function apply(root) {
    var doc = root || global.document;
    if (!doc) return;
    if (doc === global.document && doc.documentElement) {
      doc.documentElement.lang = lang();
    }
    var list = doc.querySelectorAll('[data-i18n]');
    for (var i = 0; i < list.length; i++) {
      list[i].textContent = t(list[i].getAttribute('data-i18n'));
    }
  }

  global.STRIDE_I18N = { lang: lang, t: t, apply: apply };
})(window);
