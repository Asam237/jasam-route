import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from "firebase/firestore";
import { getBlob, ref } from "firebase/storage";
import { httpsCallable } from "firebase/functions";
import { fb } from "./firebase";
import { firebaseConfigured } from "./config";
import { CITIES, type AudioChunkDoc, type Infraction, type LawyerProfile, type SosAlert, type UserProfile } from "./types";
import { ensureUser } from "./session";
import {
  bindDriverInfo,
  canSyncProfile,
  cleanTelephone,
  cleanVille,
  clearDriverInfo,
  markDriverInfoSynced,
  readDriverInfo,
  saveDriverInfo,
} from "./driverInfo";
import { reportError } from "./errors";

const db = () => fb().db;

const toSos = (d: QueryDocumentSnapshot<DocumentData> | { id: string; data: () => DocumentData }): SosAlert =>
  ({ id: d.id, ...d.data() }) as SosAlert;

type OnError = (e: unknown) => void;

// ---------- Profil ----------
/** Tentatives faites pendant cette session, pour ne pas réécrire en boucle après un refus. */
const attempted = new Set<string>();

/**
 * `villeConfirmee` part dans une écriture séparée : des règles pas encore à jour la refusent
 * sans faire perdre le reste du profil, y compris pour une écriture mise en file hors ligne.
 * Jamais attendue : hors ligne, elle ne se résout qu'au retour du réseau.
 */
function writeConfirmation(uid: string, villeConfirmee: string) {
  attempted.add(`${uid}|${villeConfirmee}`);
  updateDoc(doc(db(), "users", uid), { villeConfirmee }).catch((e) => reportError(e, "save villeConfirmee"));
}

export async function saveProfile(data: Pick<UserProfile, "nom" | "telephone" | "plaque" | "ville">, firstConsent: boolean) {
  const telephone = cleanTelephone(data.telephone ?? "");
  const ville = cleanVille(data.ville ?? "");
  // Sur le téléphone d'abord : le SOS dispose de la valeur même si le serveur est injoignable.
  saveDriverInfo({ telephone, ville }, firebaseConfigured ? fb().auth.currentUser?.uid : null);
  const savedAt = readDriverInfo()?.updatedAt;

  const user = await ensureUser();
  bindDriverInfo(user.uid);
  const clean = {
    nom: (data.nom ?? "").trim().slice(0, 80),
    telephone,
    plaque: (data.plaque ?? "").trim().toUpperCase().slice(0, 16),
    ville,
    updatedAt: serverTimestamp(),
    ...(firstConsent ? { consentAt: serverTimestamp() } : {}),
  };
  const saved = setDoc(doc(db(), "users", user.uid), clean, { merge: true });
  writeConfirmation(user.uid, ville);
  await saved;
  if (savedAt !== undefined) markDriverInfoSynced(savedAt);
}

/** Copie la saisie locale en attente vers users/{uid}, si le consentement est enregistré. */
export async function syncDriverInfo(uid: string, profile: UserProfile | null): Promise<void> {
  const info = readDriverInfo();
  if (!info || info.uid !== uid || !canSyncProfile(profile) || fb().auth.currentUser?.uid !== uid) return;

  if (!info.pending) {
    // Confirmation refusée plus tôt par d'anciennes règles : un nouvel essai par session.
    const v = info.villeConfirmee;
    if (v && profile?.ville === v && profile.villeConfirmee !== v && !attempted.has(`${uid}|${v}`)) writeConfirmation(uid, v);
    return;
  }

  const key = `${uid}|#${info.updatedAt}`;
  if (attempted.has(key)) return;
  attempted.add(key);
  const saved = setDoc(
    doc(db(), "users", uid),
    {
      ...(info.telephone !== null ? { telephone: info.telephone } : {}),
      ...(info.ville !== null ? { ville: info.ville } : {}),
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );
  if (info.ville !== null) writeConfirmation(uid, info.villeConfirmee);
  try {
    await saved;
    markDriverInfoSynced(info.updatedAt);
  } catch (e) {
    reportError(e, "sync driver info"); // reste en attente, réessayé à la prochaine session
  }
}

// ---------- SOS (conducteur) ----------
export type WatchedSos = SosAlert & { hasPendingWrites?: boolean };

/** `metadata` : signale aussi les écritures locales pas encore acquittées par le serveur. */
export function watchSos(
  id: string,
  cb: (s: WatchedSos | null) => void,
  onError?: OnError,
  { metadata = false }: { metadata?: boolean } = {},
): Unsubscribe {
  return onSnapshot(
    doc(db(), "sos_alerts", id),
    { includeMetadataChanges: metadata },
    (snap) => cb(snap.exists() ? { ...toSos(snap), ...(metadata ? { hasPendingWrites: snap.metadata.hasPendingWrites } : {}) } : null),
    (e) => onError?.(e),
  );
}

export function watchMySos(uid: string, cb: (s: SosAlert[]) => void, onError?: OnError): Unsubscribe {
  const q = query(collection(db(), "sos_alerts"), where("driverId", "==", uid), orderBy("createdAt", "desc"), limit(50));
  return onSnapshot(q, (snap) => cb(snap.docs.map(toSos)), (e) => onError?.(e));
}

export function watchChunks(
  sosId: string,
  cb: (c: (AudioChunkDoc & { hasPendingWrites?: boolean })[]) => void,
  onError?: OnError,
  { metadata = false }: { metadata?: boolean } = {},
): Unsubscribe {
  const q = query(collection(db(), "sos_alerts", sosId, "chunks"), orderBy("seq", "asc"));
  return onSnapshot(
    q,
    { includeMetadataChanges: metadata },
    (snap) =>
      cb(
        snap.docs.map(
          (d) => ({ id: d.id, ...d.data(), ...(metadata ? { hasPendingWrites: d.metadata.hasPendingWrites } : {}) }) as AudioChunkDoc,
        ),
      ),
    (e) => onError?.(e),
  );
}

export async function closeSosAsDriver(id: string) {
  await updateDoc(doc(db(), "sos_alerts", id), { status: "closed", closedAt: serverTimestamp() });
}

// ---------- Avocat ----------
export function watchLawyer(uid: string, cb: (l: LawyerProfile | null) => void, onError?: OnError): Unsubscribe {
  return onSnapshot(
    doc(db(), "lawyers", uid),
    (snap) => cb(snap.exists() ? (snap.data() as LawyerProfile) : null),
    (e) => onError?.(e),
  );
}

/** Contrairement au conducteur, un avocat doit avoir une ville. */
function assertLawyerCity(ville: string) {
  if (!(CITIES as readonly string[]).includes(ville)) {
    throw Object.assign(new Error("La ville d'exercice est obligatoire."), { code: "invalid-argument" });
  }
}

export async function applyAsLawyer(data: Pick<LawyerProfile, "nom" | "telephone" | "ville" | "barreau">) {
  assertLawyerCity(data.ville);
  const user = await ensureUser();
  await setDoc(doc(db(), "lawyers", user.uid), {
    nom: data.nom.trim(),
    telephone: data.telephone.replace(/[^\d+]/g, ""),
    ville: data.ville,
    barreau: data.barreau.trim(),
    verifie: false,
    disponible: false,
    createdAt: serverTimestamp(),
  });
}

export async function updateLawyer(uid: string, patch: Partial<Pick<LawyerProfile, "disponible" | "telephone" | "ville" | "telegramLinkCode">>) {
  if (patch.ville !== undefined) assertLawyerCity(patch.ville);
  await updateDoc(doc(db(), "lawyers", uid), patch);
}

export function watchOpenSos(ville: string, cb: (s: SosAlert[]) => void, onError?: OnError): Unsubscribe {
  const q = query(
    collection(db(), "sos_alerts"),
    where("status", "==", "open"),
    where("ville", "==", ville),
    orderBy("createdAt", "desc"),
    limit(30),
  );
  return onSnapshot(q, (snap) => cb(snap.docs.map(toSos)), (e) => onError?.(e));
}

export function watchAssignedSos(uid: string, cb: (s: SosAlert[]) => void, onError?: OnError): Unsubscribe {
  const q = query(collection(db(), "sos_alerts"), where("lawyerId", "==", uid), orderBy("createdAt", "desc"), limit(50));
  return onSnapshot(q, (snap) => cb(snap.docs.map(toSos)), (e) => onError?.(e));
}

/** « Je prends » : le premier avocat qui écrit gagne. */
export async function takeSos(id: string, lawyer: { uid: string; nom: string; telephone: string }) {
  const sosRef = doc(db(), "sos_alerts", id);
  await runTransaction(db(), async (tx) => {
    const snap = await tx.get(sosRef);
    if (!snap.exists()) throw Object.assign(new Error("SOS introuvable"), { code: "not-found" });
    const data = snap.data();
    if (data.status !== "open" || data.lawyerId) throw Object.assign(new Error("Déjà pris"), { code: "already-taken" });
    tx.update(sosRef, {
      status: "taken",
      lawyerId: lawyer.uid,
      lawyerNom: lawyer.nom,
      lawyerTelephone: lawyer.telephone,
      takenAt: serverTimestamp(),
    });
  });
}

export async function markOpened(id: string) {
  await updateDoc(doc(db(), "sos_alerts", id), { openedAt: serverTimestamp() });
}

export async function saveNotes(id: string, notes: string) {
  await updateDoc(doc(db(), "sos_alerts", id), { notes: notes.slice(0, 4000) });
}

export async function closeSosAsLawyer(id: string) {
  await updateDoc(doc(db(), "sos_alerts", id), { status: "closed", closedAt: serverTimestamp() });
}

export async function fetchChunkBlob(path: string): Promise<Blob> {
  return getBlob(ref(fb().storage, path));
}

// ---------- Admin ----------
export function watchInfractions(cb: (i: Infraction[]) => void, onError?: OnError): Unsubscribe {
  return onSnapshot(
    query(collection(db(), "infractions"), orderBy("libelle")),
    (snap) => cb(snap.docs.map((d) => ({ ...(d.data() as Infraction), slug: d.id }))),
    (e) => onError?.(e),
  );
}

export async function saveInfraction(inf: Infraction) {
  const { slug, ...rest } = inf;
  await setDoc(doc(db(), "infractions", slug), { ...rest, slug, updatedAt: serverTimestamp() });
}

export async function infractionExists(slug: string) {
  return (await getDoc(doc(db(), "infractions", slug))).exists();
}

export async function deleteInfraction(slug: string) {
  await deleteDoc(doc(db(), "infractions", slug));
}

export async function importInfractions(list: Infraction[]) {
  for (let i = 0; i < list.length; i += 400) {
    const batch = writeBatch(db());
    for (const inf of list.slice(i, i + 400)) {
      batch.set(doc(db(), "infractions", inf.slug), { ...inf, updatedAt: serverTimestamp() });
    }
    await batch.commit();
  }
}

export interface PublishMeta {
  version: number;
  count: number;
  publishedAt?: { toDate: () => Date };
}
export function watchPublishMeta(cb: (m: PublishMeta | null) => void): Unsubscribe {
  return onSnapshot(
    doc(db(), "meta", "infractions"),
    (snap) => cb(snap.exists() ? (snap.data() as PublishMeta) : null),
    () => cb(null),
  );
}

export type LawyerRow = LawyerProfile & { uid: string };
export function watchLawyers(cb: (l: LawyerRow[]) => void, onError?: OnError): Unsubscribe {
  return onSnapshot(
    query(collection(db(), "lawyers"), orderBy("createdAt", "desc"), limit(200)),
    (snap) => cb(snap.docs.map((d) => ({ uid: d.id, ...(d.data() as LawyerProfile) }))),
    (e) => onError?.(e),
  );
}

// ---------- Cloud Functions ----------
function call<I, O>(name: string) {
  return async (input: I): Promise<O> => (await httpsCallable<I, O>(fb().functions, name)(input)).data;
}

export const publishInfractions = call<void, { version: number; count: number }>("publishInfractions");
export const verifyLawyer = call<{ uid: string; approve: boolean }, { ok: true }>("verifyLawyer");
export const claimAdmin = call<void, { ok: true }>("claimAdmin");
const deleteRemoteAccount = call<void, { ok: true }>("deleteMyAccount");
/** Après une suppression réussie, efface aussi les valeurs gardées sur le téléphone. */
export async function deleteMyAccount(): Promise<{ ok: true }> {
  const result = await deleteRemoteAccount();
  clearDriverInfo();
  return result;
}
