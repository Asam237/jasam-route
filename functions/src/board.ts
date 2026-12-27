/**
 * Tableau des SOS ouverts (`sos_board`), trace des prises et nettoyage des champs réservés.
 * Rien ici ne précède ni ne conditionne la création d'un SOS ou son alerte.
 */
import { FieldPath, FieldValue, type Firestore, type QueryDocumentSnapshot } from "firebase-admin/firestore";
import { knownCity } from "./audience.js";
import { syncUnopened } from "./watch.js";

type Data = Record<string, unknown>;

const AUTHORITIES: readonly unknown[] = ["POLICE", "GENDARMERIE", "POLICE_MUNI"];

/** Champs que seuls le serveur ou un avocat écrivent : sans valeur s'ils arrivent à la création. */
const RESERVED = ["notifiedAt", "notifiedCount", "takenAt", "lawyerNom", "lawyerTelephone", "openedAt", "closedAt", "notes"] as const;

/** Fiche publique d'un SOS (quatre champs au plus, aucune donnée personnelle), ou `null` s'il n'est plus libre. */
export function boardEntry(sos: Data | undefined): Data | null {
  if (!sos || sos.status !== "open" || sos.lawyerId) return null;
  return {
    ville: knownCity(sos.ville) ?? "",
    createdAt: sos.createdAt ?? null,
    authority: AUTHORITIES.includes(sos.authority) ? sos.authority : null,
    ...(sos.alertScope === "city" || sos.alertScope === "country" ? { alertScope: sos.alertScope } : {}),
  };
}

export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  const comparable = a as { isEqual?: (other: unknown) => boolean };
  if (typeof comparable.isEqual === "function") return comparable.isEqual(b);
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => sameValue((a as Data)[k], (b as Data)[k]));
}

/**
 * Recopie l'état actuel du SOS. Le contenu de l'événement n'est jamais utilisé : l'ordre de livraison
 * n'est pas garanti. La transaction empêche de recréer la fiche d'un SOS pris entre-temps.
 */
export async function syncBoard(db: Firestore, sosId: string): Promise<void> {
  const sosRef = db.doc(`sos_alerts/${sosId}`);
  const boardRef = db.doc(`sos_board/${sosId}`);
  await db.runTransaction(async (tx) => {
    const sos = await tx.get(sosRef);
    const board = await tx.get(boardRef);
    const entry = boardEntry(sos.data());
    if (!entry) {
      if (board.exists) tx.delete(boardRef);
    } else if (!board.exists || !sameValue(board.data(), entry)) {
      tx.set(boardRef, entry);
    }
  });
}

/** Supprime les champs réservés reçus à la création, s'ils portent encore la valeur envoyée par le téléphone. */
export async function cleanupReservedFields(db: Firestore, sosId: string, created: Data): Promise<void> {
  const suspects = RESERVED.filter((field) => field in created);
  if (suspects.length === 0) return;
  const ref = db.doc(`sos_alerts/${sosId}`);
  await db.runTransaction(async (tx) => {
    const current = (await tx.get(ref)).data();
    if (!current) return;
    const taken = current.status !== "open" || current.lawyerId != null;
    const alerted = current.alertScope != null; // `notified*` viennent alors du serveur
    const patch: Record<string, FieldValue> = {};
    for (const field of suspects) {
      if (taken && (field === "takenAt" || field === "lawyerNom" || field === "lawyerTelephone")) continue;
      if (alerted && (field === "notifiedAt" || field === "notifiedCount")) continue;
      if (field in current && sameValue(current[field], created[field])) patch[field] = FieldValue.delete();
    }
    if (Object.keys(patch).length > 0) tx.update(ref, patch);
  });
}

export interface LogDeps {
  logError(message: string, detail: unknown): void;
}

/** Trace d'une prise (`sos_audit`, illisible par les clients). */
export async function recordTake(db: Firestore, sosId: string, sos: Data): Promise<void> {
  const lawyerId = String(sos.lawyerId);
  const takenAt = sos.takenAt as { toMillis?: () => number } | undefined;
  // Identifiant déterministe : un événement livré deux fois ne laisse qu'une trace.
  const trace = db.doc(`sos_audit/take_${sosId}_${lawyerId}_${takenAt?.toMillis?.() ?? 0}`);
  await db.runTransaction(async (tx) => {
    if ((await tx.get(trace)).exists) return;
    tx.create(trace, { type: "take", sosId, lawyerId, takenAt: sos.takenAt ?? null, recordedAt: FieldValue.serverTimestamp() });
  });
}

export interface SosWrite {
  sosId: string;
  before?: Data;
  after?: Data;
}

/**
 * Traitement d'une écriture sur un SOS. Chaque étape est rejouable et indépendante des autres ;
 * la première erreur est relancée à la fin pour que l'événement soit livré à nouveau.
 */
export async function handleSosWrite(db: Firestore, { sosId, before, after }: SosWrite, deps: LogDeps): Promise<void> {
  const steps = [() => syncBoard(db, sosId), () => syncUnopened(db, sosId)];
  if (before && after?.lawyerId && before.lawyerId !== after.lawyerId) steps.push(() => recordTake(db, sosId, after));
  if (!before && after) steps.push(() => cleanupReservedFields(db, sosId, after));

  let failure: unknown;
  for (const step of steps) {
    try {
      await step();
    } catch (e) {
      deps.logError("sos_board step failed", e);
      failure ??= e;
    }
  }
  if (failure) throw failure;
}

/** Reprise des SOS déjà ouverts ou pris, par pages. Rejouable à volonté. */
export async function backfillBoard(db: Firestore, pageSize = 200): Promise<{ processed: number; failed: number }> {
  let processed = 0;
  let failed = 0;
  for (const [status, sync] of [["open", syncBoard], ["taken", syncUnopened]] as const) {
    let last: QueryDocumentSnapshot | undefined;
    do {
      let query = db.collection("sos_alerts").where("status", "==", status).orderBy(FieldPath.documentId()).limit(pageSize);
      if (last) query = query.startAfter(last);
      const page = await query.get();
      for (const doc of page.docs) {
        try {
          await sync(db, doc.id);
          processed++;
        } catch {
          failed++;
        }
      }
      last = page.size === pageSize ? page.docs.at(-1) : undefined;
    } while (last);
  }
  return { processed, failed };
}
