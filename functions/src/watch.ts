/**
 * Surveillance planifiée, hors du chemin de création et d'alerte d'un SOS : dossiers pris sans réponse (D4)
 * et afflux de SOS (D5).
 */
import { FieldValue, Timestamp, type Firestore } from "firebase-admin/firestore";
import { SOS_PER_HOUR_ALERT, UNANSWERED_AFTER_MS, UNANSWERED_ALERT_THRESHOLD } from "./limits.js";
import { withDeadline } from "./sosAlert.js";

export interface WatchDeps {
  /** Absent si aucun chat d'administration n'est configuré. `sosId` : dossier à ouvrir. */
  alertTeam?: (message: string, sosId?: string) => Promise<void>;
  logError(message: string, detail: unknown): void;
}

/**
 * Tient `unopened_takes` (illisible par les clients) : les dossiers pris et pas encore ouverts.
 * Relit le SOS dans une transaction : l'ordre des événements n'a pas d'importance.
 */
export async function syncUnopened(db: Firestore, sosId: string): Promise<void> {
  const sosRef = db.doc(`sos_alerts/${sosId}`);
  const entryRef = db.doc(`unopened_takes/${sosId}`);
  await db.runTransaction(async (tx) => {
    const sos = (await tx.get(sosRef)).data();
    const entry = await tx.get(entryRef);
    if (!sos || sos.status !== "taken" || !sos.lawyerId || sos.openedAt) {
      if (entry.exists) tx.delete(entryRef);
      return;
    }
    const takenAt = sos.takenAt ?? null;
    // Inchangée : on garde la marque de l'alerte déjà envoyée.
    if (entry.exists && entry.get("lawyerId") === sos.lawyerId && entry.get("takenAt")?.toMillis?.() === takenAt?.toMillis?.()) return;
    tx.set(entryRef, { lawyerId: sos.lawyerId, takenAt });
  });
}

/** Une alerte par avocat au seuil, puis seulement quand un nouveau dossier sans réponse s'ajoute. */
export async function checkUnanswered(db: Firestore, deps: WatchDeps, now = Date.now()): Promise<void> {
  const cutoff = Timestamp.fromMillis(now - UNANSWERED_AFTER_MS);
  const overdue = await db.collection("unopened_takes").where("takenAt", "<=", cutoff).get();
  const byLawyer = new Map<string, typeof overdue.docs>();
  for (const doc of overdue.docs) {
    const lawyerId = String(doc.get("lawyerId"));
    byLawyer.set(lawyerId, [...(byLawyer.get(lawyerId) ?? []), doc]);
  }
  for (const docs of byLawyer.values()) {
    if (docs.length < UNANSWERED_ALERT_THRESHOLD) continue;
    const fresh = docs.filter((d) => !d.get("alertedAt"));
    if (fresh.length === 0) continue;
    if (!deps.alertTeam) {
      deps.logError("No admin chat for unanswered cases", docs.length);
      continue;
    }
    const minutes = UNANSWERED_AFTER_MS / 60_000;
    try {
      await withDeadline(
        deps.alertTeam(`⚠️ Un avocat a ${docs.length} dossiers pris et non ouverts depuis plus de ${minutes} minutes.`, fresh.at(-1)!.id),
      );
      const batch = db.batch();
      // `update` : une entrée supprimée entre-temps fait échouer le lot, repris au passage suivant.
      fresh.forEach((d) => batch.update(d.ref, { alertedAt: FieldValue.serverTimestamp() }));
      await batch.commit();
    } catch (e) {
      deps.logError("Unanswered cases alert failed", e);
    }
  }
}

/** Une alerte par épisode : l'épisode finit quand l'heure glissante repasse sous le seuil. */
export async function checkSosFlood(db: Firestore, deps: WatchDeps, now = Date.now()): Promise<void> {
  const since = Timestamp.fromMillis(now - 60 * 60 * 1000);
  const count = (await db.collection("sos_alerts").where("createdAt", ">", since).count().get()).data().count;
  const state = db.doc("server_state/sos_flood");
  const active = (await state.get()).get("active") === true;

  if (count < SOS_PER_HOUR_ALERT) {
    if (active) await state.set({ active: false, endedAt: FieldValue.serverTimestamp() }, { merge: true });
    return;
  }
  if (active) return;
  if (!deps.alertTeam) return deps.logError("No admin chat for SOS flood", count);
  // Marqué après l'envoi : un échec est retenté au passage suivant.
  await withDeadline(deps.alertTeam(`⚠️ Afflux de SOS : ${count} en une heure.`));
  await state.set({ active: true, startedAt: FieldValue.serverTimestamp(), count });
}

/** Les deux contrôles sont indépendants. */
export async function runWatch(db: Firestore, deps: WatchDeps, now = Date.now()): Promise<void> {
  const results = await Promise.allSettled([checkUnanswered(db, deps, now), checkSosFlood(db, deps, now)]);
  results.forEach((r) => r.status === "rejected" && deps.logError("Watch step failed", r.reason));
}
