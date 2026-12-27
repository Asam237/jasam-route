/**
 * Suppression d'un compte, option B (décision du 2026-12-27) : les SOS sont détachés de la personne, les SOS
 * ouverts sont clos, l'audio et les empreintes sont conservés. Rejouable : le compte est supprimé en dernier.
 */
import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { releaseDossiers } from "./retirement.js";
import { withDeadline } from "./sosAlert.js";
import { dropLawyerRole, findUser, userNotFound, type AuthAdmin } from "./verification.js";

export interface DeletionDeps {
  /** Prévient l'avocat d'un dossier pris. Au mieux : un échec n'arrête pas la suppression. */
  notifyLawyer(lawyerId: string, sosId: string): Promise<void>;
  logError(message: string, detail: unknown): void;
}

export interface DeletionCounts {
  detached: number;
  closed: number;
  released: number;
}

export async function deleteAccount(
  db: Firestore,
  auth: AuthAdmin,
  uid: string,
  deps: DeletionDeps,
  pageSize = 100,
): Promise<DeletionCounts> {
  const counts: DeletionCounts = { detached: 0, closed: 0, released: 0 };
  const user = await findUser(auth, uid);

  // Avocat : plus d'accès ni d'alerte, puis ses dossiers en cours retournent au tableau.
  if (user) await dropLawyerRole(auth, uid, user);
  const lawyerRef = db.doc(`lawyers/${uid}`);
  if ((await lawyerRef.get()).exists) await lawyerRef.update({ verifie: false, disponible: false });
  counts.released = await releaseDossiers(db, uid, "account_deletion");

  // Conducteur : un SOS détaché sort de la requête, la boucle avance donc aussi après une reprise.
  const mine = db.collection("sos_alerts").where("driverId", "==", uid).limit(pageSize);
  for (;;) {
    const page = await db.runTransaction(async (tx) => {
      const found = await tx.get(mine);
      let closed = 0;
      const toNotify: { lawyerId: string; sosId: string }[] = [];
      for (const doc of found.docs) {
        const sos = doc.data();
        const open = sos.status === "open";
        if (open) closed++;
        if (sos.status === "taken" && typeof sos.lawyerId === "string" && sos.lawyerId !== uid) {
          toNotify.push({ lawyerId: sos.lawyerId, sosId: doc.id });
        }
        tx.update(doc.ref, {
          driverId: "",
          driverNom: "",
          driverTelephone: "",
          plaque: "",
          position: null,
          positionAccuracy: null,
          ...(open ? { status: "closed", closedAt: FieldValue.serverTimestamp() } : {}),
        });
      }
      return { size: found.size, closed, toNotify };
    });
    counts.detached += page.size;
    counts.closed += page.closed;
    await Promise.all(
      page.toNotify.map(({ lawyerId, sosId }) =>
        withDeadline(deps.notifyLawyer(lawyerId, sosId)).catch((e) => deps.logError("Lawyer notice failed", e)),
      ),
    );
    if (page.size < pageSize) break;
  }

  const codes = await db.collection("telegram_link_codes").where("lawyerId", "==", uid).get();
  const batch = db.batch();
  codes.docs.forEach((d) => batch.delete(d.ref));
  batch.delete(lawyerRef);
  batch.delete(db.doc(`users/${uid}`));
  await batch.commit();

  // Déjà supprimé par un essai précédent (réponse perdue) : c'est un succès.
  if (user) {
    try {
      await auth.revokeRefreshTokens(uid);
      await auth.deleteUser(uid);
    } catch (e) {
      if (!userNotFound(e)) throw e;
    }
  }
  return counts;
}
