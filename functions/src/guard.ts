/** Erreurs des fonctions appelables et validation des identifiants reçus. */
import { logger } from "firebase-functions/v2";
import { HttpsError } from "firebase-functions/v2/https";

/** Identifiant de document : aucune barre oblique, longueur bornée. */
export function requireDocId(value: unknown): string {
  if (typeof value !== "string" || !/^[^/]{1,128}$/.test(value) || value === "." || value === "..") {
    throw new HttpsError("invalid-argument", "Identifiant manquant ou invalide.");
  }
  return value;
}

/** Seul le code de l'erreur est journalisé : un message peut contenir un identifiant ou une donnée. */
export const errorCode = (e: unknown): string => String((e as { code?: unknown })?.code ?? (e as Error)?.name ?? "unknown");

export async function guard<T>(name: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof HttpsError) throw e;
    logger.error(`${name} failed`, { code: errorCode(e) });
    throw new HttpsError("internal", "L'opération n'a pas abouti. Réessayez.");
  }
}
