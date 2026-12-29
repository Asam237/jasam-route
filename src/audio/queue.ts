import { createStore, del, entries, get, set } from "idb-keyval";
import { sha256Hex } from "./hash";
import type { Segment } from "./recorder";
import type { AuthorityKey } from "@/legal/authorities";
import type { PositionStatus } from "@/sos/sosState";

/**
 * File d'envoi persistante (IndexedDB, avec repli en mémoire si le stockage manque ou échoue).
 * Un segment n'est supprimé du téléphone qu'APRÈS confirmation de l'envoi par le serveur.
 */

export interface PendingSos {
  sosId: string;
  createdAtClient: number;
  ville: string;
  authority: AuthorityKey | null;
  driverNom?: string;
  driverTelephone?: string;
  plaque?: string;
  position: { lat: number; lng: number; accuracy: number } | null;
  synced: boolean;
  positionSynced: boolean;
  liveEnded: boolean;
  liveEndSynced: boolean;
  nextSeq: number;
  lastHash: string | null;
  // Champs ajoutés : facultatifs, une file écrite par l'ancienne version reste lisible.
  controlId?: string;
  lastSrcIdx?: number;
  positionStatus?: PositionStatus;
  /** Horloge du téléphone au moment de l'acquittement du SOS. */
  confirmedAt?: number;
  /** Compte sous lequel le SOS a été envoyé (ou tenté) : seul lui peut envoyer la suite. */
  uid?: string;
  /**
   * Segments numérotés mais refusés par le stockage du téléphone : ils n'existaient qu'en mémoire. Après un
   * arrêt brutal, la copie de secours les remet en file au même endroit de la chaîne (I1).
   */
  unsaved?: UnsavedChunk[];
}

export type UnsavedChunk = Pick<PendingChunk, "seq" | "sha256" | "prevSha256"> & { srcIdx: number };

export interface PendingChunk {
  sosId: string;
  seq: number;
  blob: Blob;
  sha256: string;
  prevSha256: string | null;
  recordedAt: number;
  durationMs: number;
  mimeType: string;
  /** Numéro du segment dans le contrôle : empêche de le mettre deux fois en file. */
  srcIdx?: number;
  /** L'enregistrement a été coupé juste après ce segment. Déclaratif, hors du hash. */
  interruptedAfter?: "reload";
}

export type QueueSegment = Segment & { idx?: number };

// ---------- Stockage ----------
const IDB_TIMEOUT_MS = 5_000;
/** Après un blocage, les opérations suivantes sont tentées mais presque plus attendues. */
const IDB_STUCK_TIMEOUT_MS = 100;

const hasIdb = typeof indexedDB !== "undefined";
let stuck = false;

function bounded<T>(op: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(
      () => {
        stuck = true;
        reject(new Error("IndexedDB ne répond pas"));
      },
      stuck ? IDB_STUCK_TIMEOUT_MS : IDB_TIMEOUT_MS,
    );
    op().then(
      (v) => ((stuck = false), clearTimeout(t), resolve(v)),
      (e) => (clearTimeout(t), reject(e)),
    );
  });
}

const warn = (err: unknown) => console.warn("[JASAM] stockage de la file", err);

/** Table clé/valeur qui ne lève jamais : ce qu'IndexedDB refuse reste en mémoire. */
export function table<T>(dbName: string, storeName: string) {
  const store = hasIdb ? createStore(dbName, storeName) : undefined;
  /** Copie de ce que ce processus a écrit : sert si la relecture échoue. */
  const cache = new Map<string, T>();
  /** Écritures qu'IndexedDB n'a pas prises (null : suppression). Prioritaires sur IndexedDB. */
  const unsaved = new Map<string, T | null>();

  return {
    async get(key: string): Promise<T | undefined> {
      if (unsaved.has(key)) return unsaved.get(key) ?? undefined;
      if (!store) return undefined;
      try {
        return await bounded(() => get<T>(key, store));
      } catch (err) {
        warn(err);
        return cache.get(key);
      }
    },
    /** false : gardé en mémoire seulement. */
    async set(key: string, value: T): Promise<boolean> {
      cache.set(key, value);
      try {
        if (!store) throw new Error("IndexedDB absent");
        await bounded(() => set(key, value, store));
        unsaved.delete(key);
        return true;
      } catch (err) {
        if (store) warn(err);
        unsaved.set(key, value);
        return false;
      }
    },
    async del(key: string) {
      cache.delete(key);
      if (!store) return void unsaved.delete(key);
      try {
        await bounded(() => del(key, store));
        unsaved.delete(key);
      } catch (err) {
        warn(err);
        unsaved.set(key, null);
      }
    },
    /** Retente ce qu'IndexedDB a refusé. `lock` évite d'écraser une écriture plus récente. */
    async retry(lock: (key: string, fn: () => Promise<void>) => Promise<void>): Promise<boolean> {
      for (const key of [...unsaved.keys()]) {
        await lock(key, async () => {
          const value = unsaved.get(key);
          if (value === undefined) return;
          if (value === null) await this.del(key);
          else await this.set(key, value);
        });
      }
      return unsaved.size === 0;
    },
    async entries(): Promise<[string, T][]> {
      let stored: [string, T][] = [];
      if (store) {
        try {
          stored = await bounded(() => entries<string, T>(store));
        } catch (err) {
          warn(err);
          stored = [...cache];
        }
      }
      const all = new Map(stored);
      for (const [k, v] of unsaved) {
        if (v === null) all.delete(k);
        else all.set(k, v);
      }
      return [...all];
    },
  };
}

const sosTable = table<PendingSos>("jasam-queue-sos", "sos");
const chunkTable = table<PendingChunk>("jasam-queue-chunks", "chunks");

/** Une ancienne version pouvait laisser des entrées vides : elles ne sont pas des SOS. */
const isSos = (v: unknown): v is PendingSos => typeof (v as PendingSos | undefined)?.sosId === "string";
const isChunk = (v: unknown): v is PendingChunk =>
  typeof (v as PendingChunk | undefined)?.sosId === "string" && typeof (v as PendingChunk).seq === "number";

const chunkKey = (sosId: string, seq: number) => `${sosId}:${String(seq).padStart(5, "0")}`;

// ---------- Notifications pour l'interface ----------
const listeners = new Set<() => void>();
export function onQueueChange(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}
const emit = () =>
  listeners.forEach((l) => {
    try {
      l();
    } catch (err) {
      console.error("[JASAM] écoute de la file", err);
    }
  });

// ---------- Écritures sérialisées ----------
function keyedLock() {
  const chains = new Map<string, Promise<unknown>>();
  return <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    const prev = chains.get(key) ?? Promise.resolve();
    const p = prev.then(fn, fn);
    chains.set(
      key,
      p.catch(() => undefined),
    );
    return p;
  };
}
/** Lecture puis écriture d'un SOS : toujours brève, pour ne jamais faire attendre la position ou la fin. */
const recordLock = keyedLock();
/** Ordre des segments (chaîne de hash). Le hachage, lui, ne bloque pas `recordLock`. */
const audioLock = keyedLock();

/** Ajouts de segments en cours, par SOS : un SOS n'est pas retiré tant qu'il en reste. */
const appending = new Map<string, number>();
export const isAppending = (sosId: string) => (appending.get(sosId) ?? 0) > 0;

/** Positions demandées par ce processus. Après un rechargement, plus aucune réponse n'arrivera. */
const awaitingPosition = new Set<string>();

async function readSos(sosId: string): Promise<PendingSos | undefined> {
  const s = await sosTable.get(sosId);
  return isSos(s) ? s : undefined;
}

/** Ne recrée jamais un SOS absent. */
function updateSos(sosId: string, change: (s: PendingSos) => PendingSos) {
  return recordLock(sosId, async () => {
    const s = await readSos(sosId);
    if (s) await sosTable.set(sosId, change(s));
  }).then(emit);
}

export function createPendingSos(
  data: Omit<PendingSos, "synced" | "positionSynced" | "liveEnded" | "liveEndSynced" | "nextSeq" | "lastHash">,
) {
  if (data.positionStatus === "pending") awaitingPosition.add(data.sosId);
  return recordLock(data.sosId, async () => {
    const sos: PendingSos = {
      ...data,
      synced: false,
      positionSynced: data.position === null ? false : true,
      liveEnded: false,
      liveEndSynced: false,
      nextSeq: 0,
      lastHash: null,
    };
    await sosTable.set(sos.sosId, sos);
    emit();
    return sos;
  });
}

const after = (s: PendingSos, c: PendingChunk): PendingSos => ({
  ...s,
  nextSeq: c.seq + 1,
  lastHash: c.sha256,
  ...(c.srcIdx === undefined ? {} : { lastSrcIdx: c.srcIdx }),
});

/** Réaligne la chaîne sur les segments écrits avant un arrêt brutal de l'application. */
async function realign(sos: PendingSos): Promise<PendingSos> {
  let s = sos;
  for (;;) {
    const c = await chunkTable.get(chunkKey(s.sosId, s.nextSeq));
    if (!isChunk(c)) return s;
    s = after(s, c);
  }
}

async function hashTwice(blob: Blob): Promise<string> {
  try {
    return await sha256Hex(blob);
  } catch {
    return sha256Hex(blob);
  }
}

export function enqueueSegments(sosId: string, segments: QueueSegment[]) {
  appending.set(sosId, (appending.get(sosId) ?? 0) + 1);
  return audioLock(sosId, async () => {
    if (!(await readSos(sosId))) throw new Error("SOS inconnu dans la file locale");
    let failure: unknown;
    for (const seg of segments) {
      let sha256: string;
      try {
        sha256 = await hashTwice(seg.blob);
      } catch (err) {
        failure = err; // un segment illisible n'empêche pas les suivants
        continue;
      }
      await recordLock(sosId, async () => {
        const stored = await readSos(sosId);
        if (!stored) throw new Error("SOS inconnu dans la file locale");
        const sos = await realign(stored);
        const lost = sos.unsaved?.find((u) => u.srcIdx === seg.idx && u.sha256 === sha256);
        if (lost) {
          if (isChunk(await chunkTable.get(chunkKey(sosId, lost.seq)))) return;
        } else if (seg.idx !== undefined && sos.lastSrcIdx !== undefined && seg.idx <= sos.lastSrcIdx) return;
        const chunk: PendingChunk = {
          sosId,
          seq: lost?.seq ?? sos.nextSeq,
          blob: seg.blob,
          sha256,
          prevSha256: lost ? lost.prevSha256 : sos.lastHash,
          recordedAt: seg.startedAt,
          durationMs: seg.durationMs,
          mimeType: seg.mimeType,
          ...(seg.idx === undefined ? {} : { srcIdx: seg.idx }),
          ...(seg.interruptedAfter ? { interruptedAfter: seg.interruptedAfter } : {}),
        };
        const saved = await chunkTable.set(chunkKey(sosId, chunk.seq), chunk);
        if (lost) return; // déjà compté dans la chaîne ; oublié une fois envoyé
        // L'état de la chaîne suit chaque segment, pas la série entière.
        const next = after(sos, chunk);
        if (!saved && chunk.srcIdx !== undefined) {
          const { seq, prevSha256, srcIdx } = chunk;
          next.unsaved = [...(sos.unsaved ?? []), { seq, sha256, prevSha256, srcIdx }];
        }
        await sosTable.set(sosId, next);
      });
      emit();
    }
    if (failure) throw failure;
  }).finally(() => appending.set(sosId, (appending.get(sosId) ?? 1) - 1));
}

export function setPendingPosition(sosId: string, position: PendingSos["position"]) {
  awaitingPosition.delete(sosId);
  return updateSos(sosId, (s) => ({ ...s, position, positionSynced: false, positionStatus: "attached" }));
}

/** GPS refusé ou indisponible. */
export function setPositionStatus(sosId: string, positionStatus: "denied" | "unavailable") {
  awaitingPosition.delete(sosId);
  return updateSos(sosId, (s) => (s.position ? s : { ...s, positionStatus }));
}

export function markLiveEnded(sosId: string) {
  return updateSos(sosId, (s) => ({ ...s, liveEnded: true }));
}

// ---------- Acquittements du serveur ----------
type Position = PendingSos["position"];
const samePosition = (a: Position, b: Position) =>
  !!a && !!b && a.lat === b.lat && a.lng === b.lng && a.accuracy === b.accuracy;

/** Le document du SOS est sur le serveur ; `onServer` est la position qu'il contient. */
export function confirmSos(sosId: string, onServer: Position, uid?: string) {
  return updateSos(sosId, (s) => ({
    ...s,
    ...(uid ? { uid } : {}),
    synced: true,
    confirmedAt: s.confirmedAt ?? Date.now(),
    positionSynced: samePosition(s.position, onServer),
  }));
}

export function confirmPosition(sosId: string, sent: Position) {
  return updateSos(sosId, (s) => ({ ...s, positionSynced: samePosition(s.position, sent) }));
}

/**
 * À appeler après avoir libéré de la place. Rend false si une partie de la file n'existe encore
 * qu'en mémoire (perdue si l'application est fermée).
 */
export async function persistQueue(): Promise<boolean> {
  const chunks = await chunkTable.retry((key, fn) => recordLock(key.slice(0, key.lastIndexOf(":")), fn));
  const sos = await sosTable.retry((key, fn) => recordLock(key, fn));
  return chunks && sos;
}

// ---------- Lecture ----------
export function getPendingSos(sosId: string): Promise<PendingSos | undefined> {
  return readSos(sosId);
}

export async function listPendingSos(): Promise<PendingSos[]> {
  const found: PendingSos[] = [];
  for (const [key, value] of await sosTable.entries()) {
    if (isSos(value)) found.push(value);
    else
      await recordLock(key, async () => {
        if (!(await readSos(key))) await sosTable.del(key);
      });
  }
  return found;
}

export async function listPendingChunks(sosId?: string): Promise<PendingChunk[]> {
  const all = (await chunkTable.entries()).map(([, v]) => v).filter(isChunk);
  return all.filter((c) => !sosId || c.sosId === sosId).sort((a, b) => a.seq - b.seq);
}

export interface QueueStatus {
  known: boolean;
  synced: boolean;
  total: number;
  pending: number;
  ville?: string;
  positionStatus?: PositionStatus;
  positionSynced?: boolean;
  confirmedAt?: number;
}

export async function queueStatus(sosId: string): Promise<QueueStatus> {
  const [sos, chunks] = await Promise.all([readSos(sosId), listPendingChunks(sosId)]);
  if (!sos) return { known: false, synced: false, total: 0, pending: chunks.length };
  let positionStatus = sos.positionStatus ?? (sos.position ? "attached" : undefined);
  if (positionStatus === "pending" && !awaitingPosition.has(sosId)) positionStatus = "unavailable";
  return {
    known: true,
    synced: sos.synced,
    total: Math.max(sos.nextSeq, ...chunks.map((c) => c.seq + 1)),
    pending: chunks.length,
    ville: sos.ville,
    positionStatus,
    positionSynced: sos.synced && !!sos.position && sos.positionSynced,
    confirmedAt: sos.confirmedAt,
  };
}

// ---------- Suppression après confirmation ----------
export async function removeChunk(c: PendingChunk) {
  await recordLock(c.sosId, async () => {
    // Segment écrit juste avant un arrêt brutal : son numéro ne doit pas resservir après sa suppression.
    const s = await readSos(c.sosId);
    const wasUnsaved = s?.unsaved?.some((u) => u.seq === c.seq);
    if (s && (s.nextSeq <= c.seq || wasUnsaved)) {
      const next = s.nextSeq <= c.seq ? after(s, c) : s;
      await sosTable.set(c.sosId, wasUnsaved ? { ...next, unsaved: next.unsaved?.filter((u) => u.seq !== c.seq) } : next);
    }
    await chunkTable.del(chunkKey(c.sosId, c.seq));
  });
  emit();
}
export function patchSos(sosId: string, patch: Partial<PendingSos>) {
  return updateSos(sosId, (s) => ({ ...s, ...patch }));
}
/** La copie de secours a rendu tout ce qu'elle avait : ce qui manque encore est perdu et ne retient plus le SOS. */
export const forgetUnsaved = (sosId: string) =>
  updateSos(sosId, (s) => (s.unsaved?.length ? { ...s, unsaved: [] } : s));

export async function removeSos(sosId: string) {
  awaitingPosition.delete(sosId);
  await recordLock(sosId, () => sosTable.del(sosId));
  emit();
}

/** Retire le SOS seulement si tout ce qui le concerne est acquitté. */
export async function removeSosIfDone(sosId: string) {
  const removed = await recordLock(sosId, async () => {
    const s = await readSos(sosId);
    if (!s || !s.synced || !s.liveEnded || !s.liveEndSynced) return false;
    if ((s.position && !s.positionSynced) || awaitingPosition.has(sosId) || isAppending(sosId)) return false;
    if (s.unsaved?.length || (await listPendingChunks(sosId)).length > 0) return false;
    await sosTable.del(sosId);
    return true;
  });
  if (removed) emit();
}

/** Suppression du compte : efface la file, sauf les SOS de `keep` et leur audio. */
export async function clearQueue(keep: ReadonlySet<string> = new Set()) {
  for (const s of await listPendingSos()) {
    if (!keep.has(s.sosId)) await removeSos(s.sosId);
  }
  for (const c of await listPendingChunks()) {
    if (!keep.has(c.sosId)) await recordLock(c.sosId, () => chunkTable.del(chunkKey(c.sosId, c.seq)));
  }
  emit();
}
