/** D1 : les dossiers en cours d'un avocat écarté retournent au tableau, avec relance de l'alerte. */
import type { Firestore } from "firebase-admin/firestore";
import { releaseSos } from "./release.js";

type Data = Record<string, unknown>;

/** Retrait d'un avocat validé, y compris par suppression de sa fiche. Une demande jamais validée ne compte pas. */
export const lostApproval = (before: Data | undefined, after: Data | undefined): boolean =>
  (before?.verifie === true && after?.verifie !== true) || (before?.verifiedAt != null && !after);

/** Rejouable : un dossier déjà rendu sort de la requête. Un échec n'empêche pas les autres remises. */
export async function releaseDossiers(db: Firestore, uid: string, kind: "retirement" | "account_deletion"): Promise<number> {
  const taken = await db.collection("sos_alerts").where("lawyerId", "==", uid).where("status", "==", "taken").get();
  let released = 0;
  let failure: unknown;
  for (const sos of taken.docs) {
    try {
      if ((await releaseSos(db, sos.id, { kind, uid })).released) released++;
    } catch (e) {
      failure ??= e;
    }
  }
  if (failure) throw failure;
  return released;
}
