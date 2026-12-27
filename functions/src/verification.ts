/**
 * Validation, refus et retrait d'un avocat. Rejouable : en cas de retrait, le rôle part d'abord, puis les
 * sessions, et la fiche n'est modifiée qu'en dernier. Une interruption se répare en relançant l'appel.
 */
import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";

export interface AuthUser {
  customClaims?: Record<string, unknown>;
}

export interface AuthAdmin {
  getUser(uid: string): Promise<AuthUser>;
  setCustomUserClaims(uid: string, claims: Record<string, unknown>): Promise<void>;
  revokeRefreshTokens(uid: string): Promise<void>;
  deleteUser(uid: string): Promise<void>;
}

export const userNotFound = (e: unknown) => (e as { code?: unknown })?.code === "auth/user-not-found";

export async function findUser(auth: AuthAdmin, uid: string): Promise<AuthUser | null> {
  try {
    return await auth.getUser(uid);
  } catch (e) {
    if (userNotFound(e)) return null;
    throw e;
  }
}

export const TELEGRAM_UNLINK = () => ({
  telegramChatId: FieldValue.delete(),
  telegramLinkedAt: FieldValue.delete(),
  telegramLinkCode: FieldValue.delete(),
});

/** Retire le rôle `lawyer` sans toucher aux autres claims (un admin garde le sien). */
export async function dropLawyerRole(auth: AuthAdmin, uid: string, user: AuthUser): Promise<void> {
  if (user.customClaims?.role !== "lawyer") return;
  const claims = { ...user.customClaims };
  delete claims.role;
  await auth.setCustomUserClaims(uid, claims);
}

/** Le client surveille ce champ pour rafraîchir son jeton. */
const roleMirror = (role: "driver" | "lawyer") => ({ role, claimsUpdatedAt: FieldValue.serverTimestamp() });

export async function approveLawyer(db: Firestore, auth: AuthAdmin, uid: string): Promise<void> {
  const ref = db.doc(`lawyers/${uid}`);
  if (!(await ref.get()).exists) throw new HttpsError("not-found", "Demande introuvable.");
  const user = await findUser(auth, uid);
  if (!user) throw new HttpsError("not-found", "Compte introuvable.");
  const isAdmin = user.customClaims?.role === "admin";

  // Le rôle seul n'ouvre aucun accès (les règles exigent aussi `verifie`) : posé d'abord, un échec
  // laisse la demande « en attente », que l'admin peut revalider.
  if (!isAdmin) await auth.setCustomUserClaims(uid, { ...user.customClaims, role: "lawyer" });
  const batch = db.batch();
  batch.update(ref, { verifie: true, verifiedAt: FieldValue.serverTimestamp() });
  if (!isAdmin) batch.set(db.doc(`users/${uid}`), roleMirror("lawyer"), { merge: true });
  await batch.commit();
}

/** Refus d'une demande ou retrait d'un avocat validé. */
export async function rejectLawyer(db: Firestore, auth: AuthAdmin, uid: string): Promise<void> {
  const ref = db.doc(`lawyers/${uid}`);
  const fiche = await ref.get();
  const user = await findUser(auth, uid);

  if (user && user.customClaims?.role !== "admin") {
    // Une simple demande refusée ne déconnecte pas la personne : elle n'a jamais eu d'accès.
    const hadAccess = user.customClaims?.role === "lawyer" || fiche.get("verifie") === true || fiche.get("verifiedAt") != null;
    await dropLawyerRole(auth, uid, user);
    if (hadAccess) await auth.revokeRefreshTokens(uid);
  }

  const batch = db.batch();
  if (fiche.get("verifie") === true) batch.update(ref, { verifie: false, disponible: false, ...TELEGRAM_UNLINK() });
  else if (fiche.exists) batch.delete(ref);
  if (user && user.customClaims?.role !== "admin") batch.set(db.doc(`users/${uid}`), roleMirror("driver"), { merge: true });
  await batch.commit();
}
