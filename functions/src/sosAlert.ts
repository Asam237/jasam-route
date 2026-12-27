/** Déroulement de l'alerte d'un SOS. Les accès à Firestore et Telegram sont injectés pour être testables. */
import { alreadyAlerted, knownCity, pickChatIds, type AlertScope, type City, type Contacted, type LawyerContact } from "./audience.js";
import { sosMessage } from "./telegram.js";

export interface AlertDeps {
  /** Relit le document du SOS. */
  readSos(): Promise<Record<string, unknown> | undefined>;
  /** Avocats vérifiés et disponibles ; `null` pour tout le Cameroun. */
  findLawyers(city: City | null): Promise<LawyerContact[]>;
  send(chatId: string, message: string): Promise<void>;
  /** Absent si aucun chat d'administration n'est configuré. */
  sendAdmin?: (message: string) => Promise<void>;
  /** Rend le SOS national avant l'envoi au pays. */
  writeCountryScope(): Promise<void>;
  writeResult(scope: AlertScope, count: number): Promise<void>;
  logError(message: string, detail: unknown): void;
}

export interface AlertResult {
  scope: AlertScope;
  city: City | null;
  sent: number;
}

/**
 * Délai maximal d'un envoi, au-dessus de celui de `sendTelegram` (10 s). Garantit que l'état final
 * est écrit avant l'arrêt de la fonction, même si un envoi ne rend jamais la main.
 */
export const SEND_DEADLINE_MS = 12_000;

export function withDeadline(work: Promise<void>): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Telegram deadline exceeded")), SEND_DEADLINE_MS);
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

/** Retourne `null` si le SOS a déjà été traité. */
export async function runSosAlert(created: Record<string, unknown>, deps: AlertDeps, at = new Date()): Promise<AlertResult | null> {
  // Une lecture en échec ne doit jamais empêcher l'alerte : on repart du document créé.
  const read = async (): Promise<Record<string, unknown> | undefined> => {
    try {
      return await deps.readSos();
    } catch (e) {
      deps.logError("SOS read failed", e);
      return created;
    }
  };

  const current = await read();
  if (!current || alreadyAlerted(current)) return null;

  const city = knownCity(current.ville);
  const contacted: Contacted = { lawyerIds: new Set(), chatIds: new Set() };
  const message = (scope: AlertScope) => sosMessage({ city, scope, authority: current.authority, at });

  const wave = async (target: City | null, scope: AlertScope): Promise<number> => {
    let lawyers: LawyerContact[];
    try {
      lawyers = await deps.findLawyers(target);
    } catch (e) {
      deps.logError("Lawyer query failed", e);
      return 0;
    }
    const text = message(scope);
    const results = await Promise.allSettled(pickChatIds(lawyers, contacted).map((chatId) => withDeadline(deps.send(chatId, text))));
    results.forEach((r) => r.status === "rejected" && deps.logError("Telegram send failed", r.reason));
    return results.filter((r) => r.status === "fulfilled").length;
  };

  let scope: AlertScope = "city";
  let sent = city ? await wave(city, scope) : 0;

  // Élargissement : sans ville connue, ou si aucun envoi n'a réussi dans la ville et que le SOS est toujours ouvert.
  if (!city || (sent === 0 && (await read())?.status === "open")) {
    scope = "country";
    try {
      await deps.writeCountryScope();
    } catch (e) {
      deps.logError("alertScope write failed", e); // réécrit avec le résultat
    }
    sent = await wave(null, scope);
  }

  // État final écrit avant l'alerte à l'équipe, qui peut être lente. Un second essai si l'écriture échoue.
  try {
    await deps.writeResult(scope, sent).catch(() => deps.writeResult(scope, sent));
  } catch (e) {
    deps.logError("SOS result write failed", e);
  }

  if (sent === 0 && deps.sendAdmin) {
    const where = scope === "country" ? "dans tout le Cameroun" : `à ${city}`;
    try {
      await withDeadline(deps.sendAdmin(`⚠️ SOS sans avocat joint ${where}.\n\n${message(scope)}`));
    } catch (e) {
      deps.logError("Admin alert failed", e);
    }
  }

  return { scope, city, sent };
}
