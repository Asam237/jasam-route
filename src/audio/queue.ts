import { createStore, del, entries, get, set, update } from "idb-keyval";
import { sha256Hex } from "./hash";
import { extensionFor, type Segment } from "./recorder";
import type { AuthorityKey } from "@/legal/authorities";

/**
 * File d'envoi persistante (IndexedDB).
 * Un segment n'est supprimé du téléphone qu'APRÈS confirmation de l'envoi (fichier + document Firestore).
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
}

export interface PendingChunk {
  sosId: string;
  seq: number;
  blob: Blob;
  sha256: string;
  prevSha256: string | null;
  recordedAt: number;
  durationMs: number;
  mimeType: string;
  uploaded: boolean;
}

const hasIdb = typeof indexedDB !== "undefined";
const sosStore = hasIdb ? createStore("jasam-queue-sos", "sos") : undefined;
const chunkStore = hasIdb ? createStore("jasam-queue-chunks", "chunks") : undefined;

const chunkKey = (sosId: string, seq: number) => `${sosId}:${String(seq).padStart(5, "0")}`;
export const chunkDocId = (seq: number) => String(seq).padStart(5, "0");
export const storagePathFor = (sosId: string, seq: number, mime: string) =>
  `audio/${sosId}/${String(seq).padStart(5, "0")}.${extensionFor(mime)}`;

// ---------- Notifications pour l'interface ----------
const listeners = new Set<() => void>();
export function onQueueChange(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}
const emit = () => listeners.forEach((l) => l());

// ---------- Écriture (sérialisée pour garantir l'ordre de la chaîne de hash) ----------
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const p = chain.then(fn, fn);
  chain = p.catch(() => undefined);
  return p;
}

export function createPendingSos(
  data: Omit<PendingSos, "synced" | "positionSynced" | "liveEnded" | "liveEndSynced" | "nextSeq" | "lastHash">,
) {
  return serial(async () => {
    const sos: PendingSos = {
      ...data,
      synced: false,
      positionSynced: data.position === null ? false : true,
      liveEnded: false,
      liveEndSynced: false,
      nextSeq: 0,
      lastHash: null,
    };
    await set(sos.sosId, sos, sosStore);
    emit();
    return sos;
  });
}

export function enqueueSegments(sosId: string, segments: Segment[]) {
  return serial(async () => {
    const sos = await get<PendingSos>(sosId, sosStore);
    if (!sos) throw new Error("SOS inconnu dans la file locale");
    let { nextSeq, lastHash } = sos;
    for (const seg of segments) {
      const sha256 = await sha256Hex(seg.blob);
      const chunk: PendingChunk = {
        sosId,
        seq: nextSeq,
        blob: seg.blob,
        sha256,
        prevSha256: lastHash,
        recordedAt: seg.startedAt,
        durationMs: seg.durationMs,
        mimeType: seg.mimeType,
        uploaded: false,
      };
      await set(chunkKey(sosId, nextSeq), chunk, chunkStore);
      lastHash = sha256;
      nextSeq += 1;
    }
    await update<PendingSos>(sosId, (s) => (s ? { ...s, nextSeq, lastHash } : s!), sosStore);
    emit();
  });
}

export function setPendingPosition(sosId: string, position: PendingSos["position"]) {
  return serial(async () => {
    await update<PendingSos>(sosId, (s) => (s ? { ...s, position, positionSynced: false } : s!), sosStore);
    emit();
  });
}

export function markLiveEnded(sosId: string) {
  return serial(async () => {
    await update<PendingSos>(sosId, (s) => (s ? { ...s, liveEnded: true } : s!), sosStore);
    emit();
  });
}

// ---------- Lecture ----------
export function getPendingSos(sosId: string): Promise<PendingSos | undefined> {
  return get<PendingSos>(sosId, sosStore);
}

export async function listPendingSos(): Promise<PendingSos[]> {
  if (!sosStore) return [];
  return (await entries<string, PendingSos>(sosStore)).map(([, v]) => v);
}

export async function listPendingChunks(sosId?: string): Promise<PendingChunk[]> {
  if (!chunkStore) return [];
  const all = (await entries<string, PendingChunk>(chunkStore)).map(([, v]) => v);
  return all.filter((c) => !sosId || c.sosId === sosId).sort((a, b) => a.seq - b.seq);
}

export async function queueStatus(sosId: string) {
  const [sos, chunks] = await Promise.all([get<PendingSos>(sosId, sosStore), listPendingChunks(sosId)]);
  return {
    known: !!sos,
    synced: sos?.synced ?? true,
    total: sos?.nextSeq ?? 0,
    pending: chunks.length,
  };
}

// ---------- Suppression après confirmation ----------
export async function markChunkUploaded(c: PendingChunk) {
  await set(chunkKey(c.sosId, c.seq), { ...c, uploaded: true }, chunkStore);
}
export async function removeChunk(c: PendingChunk) {
  await del(chunkKey(c.sosId, c.seq), chunkStore);
  emit();
}
export async function patchSos(sosId: string, patch: Partial<PendingSos>) {
  await serial(() => update<PendingSos>(sosId, (s) => (s ? { ...s, ...patch } : s!), sosStore));
  emit();
}
export async function removeSos(sosId: string) {
  await serial(() => del(sosId, sosStore));
  emit();
}
