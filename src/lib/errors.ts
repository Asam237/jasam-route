/** Traduit les erreurs Firebase / navigateur en messages compréhensibles par un conducteur. */
export function humanError(err: unknown): string {
  const code = (err as { code?: string })?.code ?? "";
  const name = (err as { name?: string })?.name ?? "";
  const map: Record<string, string> = {
    "auth/invalid-email": "Adresse e-mail invalide.",
    "auth/invalid-action-code": "Ce lien de connexion a expiré ou a déjà servi. Demandez-en un nouveau.",
    "auth/expired-action-code": "Ce lien de connexion a expiré. Demandez-en un nouveau.",
    "auth/network-request-failed": "Pas de connexion internet. Réessayez quand le réseau revient.",
    "auth/too-many-requests": "Trop de tentatives. Patientez quelques minutes.",
    "auth/operation-not-allowed": "Ce mode de connexion n'est pas activé sur le serveur.",
    "auth/admin-restricted-operation": "Ce mode de connexion n'est pas activé sur le serveur.",
    "auth/quota-exceeded": "Limite d'envoi d'e-mails atteinte pour aujourd'hui. Réessayez demain.",
    "permission-denied": "Accès refusé. Votre compte n'a pas les droits nécessaires.",
    "functions/permission-denied": "Accès refusé. Votre compte n'a pas les droits nécessaires.",
    "unavailable": "Service indisponible. Vérifiez votre connexion.",
    "functions/unavailable": "Service indisponible. Vérifiez votre connexion.",
    "functions/internal": "Erreur du serveur. Réessayez dans un instant.",
    "storage/unauthorized": "Accès au fichier refusé.",
    "storage/retry-limit-exceeded": "Réseau trop faible pour envoyer le fichier. Il sera renvoyé automatiquement.",
    "storage/object-not-found": "Fichier introuvable.",
    "not-found": "Élément introuvable.",
    "failed-precondition": "Opération impossible dans l'état actuel.",
    "functions/failed-precondition": "Opération impossible dans l'état actuel.",
    "already-taken": "Vous ne pouvez pas prendre ce SOS : un autre avocat l'a pris ou il a été clos, ou bien ce dossier vous a été retiré et vous ne pouvez plus le reprendre.",
  };
  if (map[code]) return map[code];
  if (name === "NotAllowedError") return "Accès au micro refusé. Autorisez le micro dans les réglages du navigateur.";
  if (name === "NotFoundError") return "Aucun micro détecté sur cet appareil.";
  if (name === "NotReadableError") return "Le micro est déjà utilisé par une autre application.";
  if (name === "NotSupportedError")
    return "Ce navigateur ne permet pas d'enregistrer. Utilisez Chrome (Android) ou Safari (iPhone, iOS 16.4+).";
  if (name === "FirebaseNotConfiguredError")
    return "Le serveur n'est pas encore configuré. La recherche hors ligne reste disponible.";
  if (err instanceof Error && err.message) {
    // Les messages des Cloud Functions (HttpsError) sont déjà rédigés en français.
    if (code.startsWith("functions/")) return err.message;
  }
  if (typeof navigator !== "undefined" && !navigator.onLine) return "Vous êtes hors ligne. Réessayez quand le réseau revient.";
  return "Une erreur inattendue s'est produite. Réessayez.";
}

export function reportError(err: unknown, context?: string) {
  // Point d'accroche unique pour brancher Sentry plus tard.
  console.error(`[JASAM]${context ? ` ${context}` : ""}`, err);
}
