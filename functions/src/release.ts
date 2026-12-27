/** Remise à disposition d'un SOS pris, et clôture d'un faux SOS. Chaque opération laisse une trace. */
import { FieldValue, Timestamp, type Firestore } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { DRIVER_RELEASE_COOLDOWN_MS } from "./limits.js";
import { runSosAlert, type AlertDeps, type AlertResult } from "./sosAlert.js";

type Data = Record<string, unknown>;

export type Actor =
  | { kind: "user"; uid: string; role?: unknown }
  /** L'avocat est retiré ou supprime son compte : ses dossiers en cours sont rendus. */
  | { kind: "retirement" | "account_deletion"; uid: string };

const trace = (db: Firestore) => db.collection("sos_audit").doc();

/** Avocats écartés de ce SOS (D2) : ni repris par eux (règle Firestore), ni alertés de nouveau. */
export const excludedLawyers = (sos: Data): string[] =>
  Array.isArray(sos.excludedLawyerIds) ? sos.excludedLawyerIds.filter((id): id is string => typeof id === "string") : [];

const timeInCameroon = (ms: number) =>
  new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Douala" }).format(ms);

/**
 * À la demande du conducteur, de l'avocat assigné ou d'un admin : le SOS redevient `open`, sans avocat.
 * L'alerte est relancée par `sosRealert`. `released: false` : le SOS était déjà libre.
 */
export async function releaseSos(db: Firestore, sosId: string, actor: Actor, now = Date.now()): Promise<{ released: boolean }> {
  const ref = db.doc(`sos_alerts/${sosId}`);
  return db.runTransaction(async (tx) => {
    const sos = (await tx.get(ref)).data();
    if (!sos) throw new HttpsError("not-found", "SOS introuvable.");
    const previous = typeof sos.lawyerId === "string" ? sos.lawyerId : "";

    let by: "driver" | "lawyer" | "admin" | "retirement" | "account_deletion" | undefined;
    if (actor.kind !== "user") {
      if (previous !== actor.uid) return { released: false };
      // Revalidé entre-temps : il garde ses dossiers.
      if (actor.kind === "retirement" && (await tx.get(db.doc(`lawyers/${actor.uid}`))).get("verifie") === true) {
        return { released: false };
      }
      by = actor.kind;
    } else if (actor.role === "admin") by = "admin";
    else if (sos.driverId === actor.uid) by = "driver";
    else if (previous === actor.uid && actor.role === "lawyer") {
      const fiche = await tx.get(db.doc(`lawyers/${actor.uid}`));
      if (fiche.get("verifie") === true) by = "lawyer";
    }
    if (!by) throw new HttpsError("permission-denied", "Ce dossier n'est pas le vôtre.");

    if (sos.status === "open") return { released: false };
    if (sos.status !== "taken" || !previous) throw new HttpsError("failed-precondition", "Ce dossier est clos.");

    // D3 : seul le conducteur est limité.
    if (by === "driver") {
      const last = (sos.lastDriverReleaseAt as Timestamp | undefined)?.toMillis();
      const retryAt = last === undefined ? 0 : last + DRIVER_RELEASE_COOLDOWN_MS;
      if (now < retryAt) {
        // Minute supérieure : à l'heure affichée, la demande passe.
        const shown = timeInCameroon(Math.ceil(retryAt / 60_000) * 60_000);
        throw new HttpsError("resource-exhausted", `Vous pourrez demander un autre avocat à partir de ${shown}.`, { retryAt });
      }
    }

    // Anciennes notes écrites dans le SOS : rangées chez leur auteur, jamais montrées au suivant.
    const notes = typeof sos.notes === "string" ? sos.notes : "";
    const notesRef = ref.collection("lawyer_notes").doc(previous);
    const hasNotes = notes !== "" && (await tx.get(notesRef)).exists;
    if (notes !== "" && !hasNotes) tx.create(notesRef, { text: notes, updatedAt: FieldValue.serverTimestamp() });

    const gone = FieldValue.delete();
    tx.update(ref, {
      status: "open",
      lawyerId: null,
      lawyerNom: gone,
      lawyerTelephone: gone,
      takenAt: gone,
      openedAt: gone,
      notifiedAt: gone,
      notifiedCount: gone,
      notes: gone,
      excludedLawyerIds: [...new Set([...excludedLawyers(sos), previous])],
      ...(by === "driver" ? { lastDriverReleaseAt: Timestamp.fromMillis(now) } : {}),
    });
    tx.create(trace(db), {
      type: "release",
      sosId,
      by,
      // Le conducteur est déjà désigné par le SOS : son identifiant n'est pas recopié ici.
      ...(by === "admin" && actor.kind === "user" ? { byUid: actor.uid } : {}),
      previousLawyerId: previous,
      ...(hasNotes ? { previousNotes: notes } : {}),
      recordedAt: FieldValue.serverTimestamp(),
    });
    return { released: true };
  });
}

/** Clôture par un admin d'un SOS manifestement faux, après vérification humaine. */
export async function closeFalseSos(db: Firestore, sosId: string, adminUid: string): Promise<{ closed: boolean }> {
  const ref = db.doc(`sos_alerts/${sosId}`);
  return db.runTransaction(async (tx) => {
    const sos = (await tx.get(ref)).data();
    if (!sos) throw new HttpsError("not-found", "SOS introuvable.");
    if (sos.status === "closed") return { closed: false };
    tx.update(ref, { status: "closed", closedAt: FieldValue.serverTimestamp() });
    tx.create(trace(db), {
      type: "close_false",
      sosId,
      byUid: adminUid,
      previousStatus: sos.status ?? null,
      recordedAt: FieldValue.serverTimestamp(),
    });
    return { closed: true };
  });
}

export const wasReleased = (before: Data | undefined, after: Data | undefined): boolean =>
  before?.status === "taken" && after?.status === "open" && !after.lawyerId;

/** Relance l'alerte d'un SOS rendu, sans les avocats écartés. Sans effet s'il n'est plus libre. */
export async function runRealert(released: Data, deps: AlertDeps): Promise<AlertResult | null> {
  const excluded = new Set(excludedLawyers(released));
  try {
    if ((await deps.readSos())?.status !== "open") return null;
  } catch (e) {
    deps.logError("SOS read failed", e); // dans le doute, on alerte
  }
  return runSosAlert(released, {
    ...deps,
    findLawyers: async (city) => (await deps.findLawyers(city)).filter((lawyer) => !excluded.has(lawyer.id)),
  });
}
