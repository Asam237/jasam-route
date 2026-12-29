/** Choix des destinataires d'un SOS : la ville d'abord, tout le Cameroun ensuite. Fonctions pures. */

/** Copie de `CITIES` (src/lib/types.ts) : les fonctions ne peuvent pas importer le client. Un test compare les deux. */
export const CITIES = ["Douala", "Yaoundé", "Bafoussam", "Garoua", "Bamenda", "Limbé", "Kribi", "Buea", "Maroua", "Bertoua"] as const;

export type City = (typeof CITIES)[number];
export type AlertScope = "city" | "country";

export interface LawyerContact {
  id: string;
  telegramChatId?: unknown;
}

/** Destinataires déjà essayés, pour ne pas les recontacter à la seconde vague. */
export interface Contacted {
  lawyerIds: Set<string>;
  chatIds: Set<string>;
}

/** La ville reçue du téléphone n'est utilisée que si elle figure dans la liste ; sinon `null` (alerte nationale). */
export function knownCity(value: unknown): City | null {
  return CITIES.find((city) => city === value) ?? null;
}

/**
 * Protection contre la double livraison. `notifiedAt` seul ne prouve rien : un client peut l'écrire
 * à la création. `alertScope`, lui, n'est écrit que par le serveur (refusé par les règles).
 */
export function alreadyAlerted(sos: Record<string, unknown>): boolean {
  return (sos.alertScope === "city" || sos.alertScope === "country") && sos.notifiedAt != null;
}

/** Conversations Telegram à contacter, sans doublon et sans celles déjà essayées. */
export function pickChatIds(lawyers: LawyerContact[], contacted: Contacted): string[] {
  const picked: string[] = [];
  for (const { id, telegramChatId } of lawyers) {
    const tried = contacted.lawyerIds.has(id);
    contacted.lawyerIds.add(id);
    if (tried || typeof telegramChatId !== "string" || !telegramChatId || contacted.chatIds.has(telegramChatId)) continue;
    contacted.chatIds.add(telegramChatId);
    picked.push(telegramChatId);
  }
  return picked;
}
