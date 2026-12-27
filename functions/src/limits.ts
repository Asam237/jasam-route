/**
 * Seuils réglables du suivi des SOS (D3 à D5, décisions du 2026-12-27) : valeurs de départ, à ajuster
 * pendant le pilote. Aucun ne bloque ni ne retarde un SOS ou son alerte.
 */

/** D3 : le conducteur peut demander un autre avocat une fois par période et par SOS. */
export const DRIVER_RELEASE_COOLDOWN_MS = 10 * 60 * 1000;

/** D4 : un dossier pris et non ouvert est « sans réponse » après ce délai. */
export const UNANSWERED_AFTER_MS = 10 * 60 * 1000;

/** D5 : l'équipe est prévenue à partir de ce nombre de SOS sur une heure glissante. */
export const SOS_PER_HOUR_ALERT = 20;

/** Q2 : dossiers sans réponse d'un même avocat à partir desquels l'équipe est prévenue. */
export const UNANSWERED_ALERT_THRESHOLD = 3;

/** Fréquence de la surveillance planifiée (choix technique) : une alerte part au plus tard après ce délai. */
export const WATCH_SCHEDULE = "every 5 minutes";
