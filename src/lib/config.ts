// Aucun import lourd ici : ce module est chargé par l'écran d'accueil.

/** Le site et le serveur ont la même adresse. `VITE_SERVER=off` : version sans serveur (recherche et enregistrement local). */
export const serverConfigured = import.meta.env.VITE_SERVER !== "off";

/** Bot Telegram qui donne les codes de connexion et envoie les alertes (sans @). */
export const telegramBot = (import.meta.env.VITE_TELEGRAM_BOT_USERNAME as string | undefined)?.trim() || undefined;

/** Base d'infractions publiée par l'admin. */
export function publishedInfractionsUrl(): string | null {
  return serverConfigured ? "/api/infractions.json" : null;
}
