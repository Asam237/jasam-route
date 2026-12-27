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
import { CITIES, type AudioChunkDoc, type BoardSos, type Infraction, type LawyerProfile, type SosAlert, type UserProfile } from "./types";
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

/** `ville` absente : le conducteur n'a rien choisi, la ville existante et sa confirmation restent telles quelles. */
export async function saveProfile(data: Pick<UserProfile, "nom" | "telephone" | "plaque" | "ville">, firstConsent: boolean) {
  const telephone = cleanTelephone(data.telephone ?? "");
  const ville = data.ville === undefined ? undefined : cleanVille(data.ville);
  // Une ville saisie plus tôt et jamais envoyée ne doit pas être déclarée synchronisée par cet envoi.
  const before = readDriverInfo();
  const villeWaiting = ville === undefined && !!before?.pending && before.ville !== null;
  // Sur le téléphone d'abord : le SOS dispose de la valeur même si le serveur est injoignable.
  saveDriverInfo({ telephone, ville }, firebaseConfigured ? fb().auth.currentUser?.uid : null);
  const savedAt = readDriverInfo()?.updatedAt;

  const user = await ensureUser();
  bindDriverInfo(user.uid);
  const clean = {
    nom: (data.nom ?? "").trim().slice(0, 80),
    telephone,
    plaque: (data.plaque ?? "").trim().toUpperCase().slice(0, 16),
    ...(ville !== undefined ? { ville } : {}),
    updatedAt: serverTimestamp(),
    ...(firstConsent ? { consentAt: serverTimestamp() } : {}),
  };
  const saved = setDoc(doc(db(), "users", user.uid), clean, { merge: true });
  if (ville !== undefined) writeConfirmation(user.uid, ville);
  await saved;
  if (savedAt !== undefined && !villeWaiting) markDriverInfoSynced(savedAt);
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

// Tableau des SOS libres : `sos_board` seulement, jamais les documents SOS (données personnelles).
export const BOARD_PAGE = 30;

const toBoard = (d: { id: string; data: () => DocumentData }): BoardSos => ({ ...(d.data() as Omit<BoardSos, "id">), id: d.id });
const createdMs = (s: BoardSos) => s.createdAt?.toMillis?.() ?? 0;

/**
 * SOS de la ville et sans ville, plus les alertes nationales, sans doublon. Deux écoutes : si l'une
 * échoue, l'autre reste affichée. `hasMore` : une des deux a atteint la limite demandée.
 */
export function watchOpenSos(
  ville: string,
  size: number,
  cb: (list: BoardSos[], hasMore: boolean) => void,
  onError?: OnError,
): Unsubscribe {
  const board = collection(db(), "sos_board");
  const queries = [
    query(board, where("ville", "in", [...new Set([ville, ""])]), orderBy("createdAt", "desc"), limit(size)),
    query(board, where("alertScope", "==", "country"), orderBy("createdAt", "desc"), limit(size)),
  ];
  /** undefined : pas encore de réponse ; null : écoute en échec. */
  const results: (BoardSos[] | null | undefined)[] = queries.map(() => undefined);
  const emit = () => {
    if (results.includes(undefined) || results.every((r) => r === null)) return;
    const byId = new Map(results.flatMap((r) => r ?? []).map((s) => [s.id, s]));
    cb(
      [...byId.values()].sort((a, b) => createdMs(b) - createdMs(a)),
      results.some((r) => !!r && r.length >= size),
    );
  };
  const stops = queries.map((q, i) =>
    onSnapshot(
      q,
      (snap) => {
        results[i] = snap.docs.map(toBoard);
        emit();
      },
      (e) => {
        results[i] = null;
        onError?.(e);
        emit();
      },
    ),
  );
  return () => stops.forEach((stop) => stop());
}

export function watchBoardEntry(id: string, cb: (s: BoardSos | null) => void, onError?: OnError): Unsubscribe {
  return onSnapshot(
    doc(db(), "sos_board", id),
    (snap) => cb(snap.exists() ? toBoard({ id: snap.id, data: () => snap.data() }) : null),
    (e) => onError?.(e),
  );
}

export function watchAssignedSos(uid: string, cb: (s: SosAlert[]) => void, onError?: OnError): Unsubscribe {
  const q = query(collection(db(), "sos_alerts"), where("lawyerId", "==", uid), orderBy("createdAt", "desc"), limit(50));
  return onSnapshot(q, (snap) => cb(snap.docs.map(toSos)), (e) => onError?.(e));
}

/**
 * « Je prends » : écriture seule, la règle garantit que le premier gagne. La transaction la fait échouer
 * hors ligne au lieu de la mettre en attente.
 * `readFirst` : réservé à l'admin, qui peut lire le SOS et que les règles A laisseraient écraser une prise.
 */
export async function takeSos(
  id: string,
  lawyer: { uid: string; nom: string; telephone: string },
  { readFirst = false }: { readFirst?: boolean } = {},
) {
  const sosRef = doc(db(), "sos_alerts", id);
  const taken = () => Object.assign(new Error("Déjà pris"), { code: "already-taken" });
  try {
    await runTransaction(db(), async (tx) => {
      if (readFirst) {
        const current = (await tx.get(sosRef)).data();
        if (!current || current.status !== "open" || current.lawyerId) throw taken();
      }
      tx.update(sosRef, {
        status: "taken",
        lawyerId: lawyer.uid,
        lawyerNom: lawyer.nom,
        lawyerTelephone: lawyer.telephone,
        takenAt: serverTimestamp(),
      });
    });
  } catch (err) {
    const code = (err as { code?: string }).code;
    // Refus de la règle : le SOS n'est plus libre (ou n'existe plus).
    if (code === "permission-denied" || code === "not-found") throw taken();
    throw err;
  }
}

export async function markOpened(id: string) {
  await updateDoc(doc(db(), "sos_alerts", id), { openedAt: serverTimestamp() });
}

const noteRef = (sosId: string, uid: string) => doc(db(), "sos_alerts", sosId, "lawyer_notes", uid);

/** `null` : aucune note rangée ici. Un cache vide ne permet pas de le savoir : rien n'est signalé. */
export function watchLawyerNote(sosId: string, uid: string, cb: (text: string | null) => void, onError?: OnError): Unsubscribe {
  return onSnapshot(
    noteRef(sosId, uid),
    { includeMetadataChanges: true },
    (snap) => {
      if (snap.exists()) cb(String(snap.data().text ?? ""));
      else if (!snap.metadata.fromCache) cb(null);
    },
    (e) => onError?.(e),
  );
}

export async function saveNotes(sosId: string, uid: string, notes: string) {
  await setDoc(noteRef(sosId, uid), { text: notes.slice(0, 4000), updatedAt: serverTimestamp() });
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
/** `released: false` : le SOS était déjà libre. */
export const releaseSos = call<{ sosId: string }, { ok: true; released: boolean }>("releaseSos");
/** `closed: false` : le SOS était déjà clos. */
export const closeFalseSos = call<{ sosId: string }, { ok: true; closed: boolean }>("closeFalseSos");
export const createTelegramLink = call<void, { code: string; expiresAt: number }>("createTelegramLink");
export const unlinkTelegram = call<void, { ok: true }>("unlinkTelegram");
const deleteRemoteAccount = call<void, { ok: true }>("deleteMyAccount");
/** Après une suppression réussie, efface aussi les valeurs gardées sur le téléphone. */
export async function deleteMyAccount(): Promise<{ ok: true }> {
  const result = await deleteRemoteAccount();
  clearDriverInfo();
  return result;
}
