/** Traduit les erreurs du serveur ou du navigateur en messages compréhensibles par un conducteur. */
export function humanError(err: unknown): string {
  const code = (err as { code?: string })?.code ?? "";
  const name = (err as { name?: string })?.name ?? "";
  const map: Record<string, string> = {
    "unavailable": "Service indisponible. Vérifiez votre connexion.",
    "timeout": "Le réseau est trop lent. Réessayez.",
  };
  if (map[code]) return map[code];
  if (name === "NotAllowedError") return "Accès au micro refusé. Autorisez le micro dans les réglages du navigateur.";
  if (name === "NotFoundError") return "Aucun micro détecté sur cet appareil.";
  if (name === "NotReadableError") return "Le micro est déjà utilisé par une autre application.";
  if (name === "NotSupportedError")
    return "Ce navigateur ne permet pas d'enregistrer. Utilisez Chrome (Android) ou Safari (iPhone, iOS 16.4+).";
  if (name === "ServerNotConfiguredError")
    return "Le serveur n'est pas encore configuré. La recherche hors ligne reste disponible.";
  // Les refus du serveur sont déjà rédigés en français.
  if (name === "ApiError" && err instanceof Error && err.message) return err.message;
  if (typeof navigator !== "undefined" && !navigator.onLine) return "Vous êtes hors ligne. Réessayez quand le réseau revient.";
  return "Une erreur inattendue s'est produite. Réessayez.";
}

export function reportError(err: unknown, context?: string) {
  // Point d'accroche unique pour brancher Sentry plus tard.
  console.error(`[JASAM]${context ? ` ${context}` : ""}`, err);
}
