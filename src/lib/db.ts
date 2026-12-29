import { currentAccount } from "./account";
import { request, send, untilReachable } from "./api";
import { serverConfigured } from "./config";
import { watch } from "./live";
import {
  CITIES,
  toStamps,
  type AudioChunkDoc,
  type BoardSos,
  type Infraction,
  type LawyerProfile,
  type SosAlert,
  type Timestamp,
  type UserProfile,
} from "./types";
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

type OnError = (e: unknown) => void;
type Unsubscribe = () => void;
type Raw = Record<string, unknown>;

const id = encodeURIComponent;
const post = <T>(path: string, json?: unknown) => request<T>("POST", path, { json });

// ---------- Profil ----------
/** Tentatives faites pendant cette session, pour ne pas réécrire en boucle après un refus. */
const attempted = new Set<string>();

/** Une ville envoyée est toujours une ville choisie par le conducteur : elle vaut confirmation. */
const withCity = (ville: string) => ({ ville, villeConfirmee: ville });

/** `ville` absente : le conducteur n'a rien choisi, la ville existante et sa confirmation restent telles quelles. */
export async function saveProfile(data: Pick<UserProfile, "nom" | "telephone" | "plaque" | "ville">, firstConsent: boolean) {
  const telephone = cleanTelephone(data.telephone ?? "");
  const ville = data.ville === undefined ? undefined : cleanVille(data.ville);
  // Une ville saisie plus tôt et jamais envoyée ne doit pas être déclarée synchronisée par cet envoi.
  const before = readDriverInfo();
  const villeWaiting = ville === undefined && !!before?.pending && before.ville !== null;
  // Sur le téléphone d'abord : le SOS dispose de la valeur même si le serveur est injoignable.
  saveDriverInfo({ telephone, ville }, serverConfigured ? currentAccount()?.uid : null);
  const savedAt = readDriverInfo()?.updatedAt;

  const user = await ensureUser();
  bindDriverInfo(user.uid);
  const clean = {
    nom: (data.nom ?? "").trim().slice(0, 80),
    telephone,
    plaque: (data.plaque ?? "").trim().toUpperCase().slice(0, 16),
    ...(ville !== undefined ? withCity(ville) : {}),
    ...(firstConsent ? { consent: true } : {}),
  };
  await untilReachable("profile", () => request("PUT", "profile", { json: clean }));
  if (savedAt !== undefined && !villeWaiting) markDriverInfoSynced(savedAt);
}

/** Copie la saisie locale en attente vers users/{uid}, si le consentement est enregistré. */
export async function syncDriverInfo(uid: string, profile: UserProfile | null): Promise<void> {
  const info = readDriverInfo();
  if (!info || info.uid !== uid || !canSyncProfile(profile) || currentAccount()?.uid !== uid) return;
  if (!info.pending) return;

  const key = `${uid}|#${info.updatedAt}`;
  if (attempted.has(key)) return;
  attempted.add(key);
  try {
    await request("PUT", "profile", {
      json: {
        ...(info.telephone !== null ? { telephone: info.telephone } : {}),
        ...(info.ville !== null ? withCity(info.ville) : {}),
      },
    });
    markDriverInfoSynced(info.updatedAt);
  } catch (e) {
    reportError(e, "sync driver info"); // reste en attente, réessayé à la prochaine session
  }
}

// ---------- SOS (conducteur) ----------
const list = <T>(cb: (items: T[]) => void) => (items: Raw[]) => cb(items.map((x) => toStamps<T>(x)));

export function watchSos(sosId: string, cb: (s: SosAlert) => void, onError?: OnError): Unsubscribe {
  return watch<Raw>(`sos/${id(sosId)}`, [`sos:${sosId}`], (s) => cb(toStamps(s)), onError, { keep: true });
}

export function watchMySos(uid: string, cb: (s: SosAlert[]) => void, onError?: OnError): Unsubscribe {
  return watch("sos", [`user:${uid}`], list(cb), onError, { keep: true });
}

export function watchChunks(sosId: string, cb: (c: AudioChunkDoc[]) => void, onError?: OnError): Unsubscribe {
  return watch(`sos/${id(sosId)}/chunks`, [`sos:${sosId}`], list(cb), onError, { keep: true });
}

const closeSos = (sosId: string) => post(`sos/${id(sosId)}/close`);
export const closeSosAsDriver = closeSos;
export const closeSosAsLawyer = closeSos;

// ---------- Avocat ----------
export function watchLawyer(uid: string, cb: (l: LawyerProfile | null) => void, onError?: OnError): Unsubscribe {
  return watch<Raw | null>("lawyer", [`user:${uid}`], (l) => cb(l && toStamps(l)), onError, { keep: true });
}

/** Contrairement au conducteur, un avocat doit avoir une ville. */
function assertLawyerCity(ville: string) {
  if (!(CITIES as readonly string[]).includes(ville)) {
    throw Object.assign(new Error("La ville d'exercice est obligatoire."), { code: "invalid-argument" });
  }
}

export async function applyAsLawyer(data: Pick<LawyerProfile, "nom" | "telephone" | "ville" | "barreau">) {
  assertLawyerCity(data.ville);
  await post("lawyer", {
    nom: data.nom.trim(),
    telephone: data.telephone.replace(/[^\d+]/g, ""),
    ville: data.ville,
    barreau: data.barreau.trim(),
  });
}

export async function updateLawyer(patch: Partial<Pick<LawyerProfile, "disponible" | "telephone" | "ville">>) {
  if (patch.ville !== undefined) assertLawyerCity(patch.ville);
  await request("PATCH", "lawyer", { json: patch });
}

// Tableau des SOS libres : fiches publiques seulement, sans donnée personnelle.
export const BOARD_PAGE = 30;

/** SOS de la ville, sans ville, et alertes nationales, du plus récent au plus ancien. */
export function watchOpenSos(
  ville: string,
  size: number,
  cb: (list: BoardSos[], hasMore: boolean) => void,
  onError?: OnError,
): Unsubscribe {
  return watch<{ list: Raw[]; hasMore: boolean }>(
    `board?ville=${id(ville)}&size=${size}`,
    ["board"],
    (b) => cb(b.list.map((x) => toStamps<BoardSos>(x)), b.hasMore),
    onError,
  );
}

export function watchBoardEntry(sosId: string, cb: (s: BoardSos | null) => void, onError?: OnError): Unsubscribe {
  return watch<Raw | null>(`board/${id(sosId)}`, ["board"], (s) => cb(s && toStamps(s)), onError);
}

export function watchAssignedSos(uid: string, cb: (s: SosAlert[]) => void, onError?: OnError): Unsubscribe {
  return watch("assigned", [`user:${uid}`], list(cb), onError, { keep: true });
}

/** « Je prends » : le serveur garantit que le premier gagne (`already-taken` ensuite). Échoue hors ligne, sans mise en attente. */
export const takeSos = (sosId: string) => post(`sos/${id(sosId)}/take`);

export const markOpened = (sosId: string) => post(`sos/${id(sosId)}/open`);

/** `null` : aucune note. Hors ligne et jamais lues, elles sont signalées indisponibles. */
export function watchLawyerNote(sosId: string, cb: (text: string | null) => void, onError?: OnError): Unsubscribe {
  return watch<{ text: string | null }>(`sos/${id(sosId)}/note`, [], (n) => cb(n.text), onError, { keep: true });
}

/** Réessaie au retour du réseau, tant que l'application reste ouverte. */
export async function saveNotes(sosId: string, notes: string) {
  const json = { text: notes.slice(0, 4000) };
  await untilReachable(`note:${sosId}`, () => request("PUT", `sos/${id(sosId)}/note`, { json }));
}

export async function fetchChunkBlob(sosId: string, seq: number): Promise<Blob> {
  return (await send("GET", `sos/${id(sosId)}/chunks/${seq}`, { timeoutMs: 60_000 })).blob();
}

// ---------- Admin ----------
export function watchInfractions(cb: (i: Infraction[]) => void, onError?: OnError): Unsubscribe {
  return watch("admin/infractions", ["admin"], cb, onError);
}

const IMPORT_SIZE = 100;
export async function importInfractions(items: Infraction[]) {
  for (let i = 0; i < items.length; i += IMPORT_SIZE) await post("admin/infractions", { list: items.slice(i, i + IMPORT_SIZE) });
}

export const saveInfraction = (inf: Infraction) => importInfractions([inf]);

export async function infractionExists(slug: string) {
  return (await request<Infraction[]>("GET", "admin/infractions")).some((i) => i.slug === slug);
}

export const deleteInfraction = (slug: string) => request("DELETE", `admin/infractions/${id(slug)}`);

export interface PublishMeta {
  version: number;
  count: number;
  publishedAt?: Timestamp;
}
export function watchPublishMeta(cb: (m: PublishMeta | null) => void): Unsubscribe {
  return watch<Raw | null>("admin/publish", ["admin"], (m) => cb(m && toStamps(m)), () => cb(null));
}

export type LawyerRow = LawyerProfile & { uid: string };
export function watchLawyers(cb: (l: LawyerRow[]) => void, onError?: OnError): Unsubscribe {
  return watch("admin/lawyers", ["admin"], list(cb), onError);
}

export const publishInfractions = () => post<{ version: number; count: number }>("admin/publish");
export const verifyLawyer = ({ uid, approve }: { uid: string; approve: boolean }) => post(`admin/lawyers/${id(uid)}/verify`, { approve });
export const claimAdmin = () => post("admin/claim");
/** `released: false` : le SOS était déjà libre. */
export const releaseSos = ({ sosId }: { sosId: string }) => post<{ released: boolean }>(`sos/${id(sosId)}/release`);
/** `closed: false` : le SOS était déjà clos. */
export const closeFalseSos = ({ sosId }: { sosId: string }) => post<{ closed: boolean }>(`sos/${id(sosId)}/close-false`);

/** Après une suppression réussie, efface aussi les valeurs gardées sur le téléphone. */
export async function deleteMyAccount(): Promise<void> {
  await request("DELETE", "account");
  clearDriverInfo();
}
