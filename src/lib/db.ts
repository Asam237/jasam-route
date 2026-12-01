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
import type { AudioChunkDoc, Infraction, LawyerProfile, SosAlert, UserProfile } from "./types";
import { ensureUser } from "./session";

const db = () => fb().db;

const toSos = (d: QueryDocumentSnapshot<DocumentData> | { id: string; data: () => DocumentData }): SosAlert =>
  ({ id: d.id, ...d.data() }) as SosAlert;

type OnError = (e: unknown) => void;

// ---------- Profil ----------
export async function saveProfile(data: Pick<UserProfile, "nom" | "telephone" | "plaque" | "ville">, firstConsent: boolean) {
  const user = await ensureUser();
  const clean = {
    nom: (data.nom ?? "").trim().slice(0, 80),
    telephone: (data.telephone ?? "").replace(/[^\d+]/g, "").slice(0, 20),
    plaque: (data.plaque ?? "").trim().toUpperCase().slice(0, 16),
    ville: (data.ville ?? "Douala").slice(0, 40),
    updatedAt: serverTimestamp(),
    ...(firstConsent ? { consentAt: serverTimestamp() } : {}),
  };
  await setDoc(doc(db(), "users", user.uid), clean, { merge: true });
}

// ---------- SOS (conducteur) ----------
export function watchSos(id: string, cb: (s: SosAlert | null) => void, onError?: OnError): Unsubscribe {
  return onSnapshot(
    doc(db(), "sos_alerts", id),
    (snap) => cb(snap.exists() ? toSos(snap) : null),
    (e) => onError?.(e),
  );
}

export function watchMySos(uid: string, cb: (s: SosAlert[]) => void, onError?: OnError): Unsubscribe {
  const q = query(collection(db(), "sos_alerts"), where("driverId", "==", uid), orderBy("createdAt", "desc"), limit(50));
  return onSnapshot(q, (snap) => cb(snap.docs.map(toSos)), (e) => onError?.(e));
}

export function watchChunks(sosId: string, cb: (c: AudioChunkDoc[]) => void, onError?: OnError): Unsubscribe {
  const q = query(collection(db(), "sos_alerts", sosId, "chunks"), orderBy("seq", "asc"));
  return onSnapshot(q, (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as AudioChunkDoc)), (e) => onError?.(e));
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

export async function applyAsLawyer(data: Pick<LawyerProfile, "nom" | "telephone" | "ville" | "barreau">) {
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
export const deleteMyAccount = call<void, { ok: true }>("deleteMyAccount");
