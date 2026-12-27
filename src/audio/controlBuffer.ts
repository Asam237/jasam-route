import { createStore, type UseStore } from "idb-keyval";
import type { AuthorityKey } from "@/legal/authorities";

/**
 * Tampon local de l'audio d'un contrôle (IndexedDB `jasam-control` / `buffer`), pour le récupérer
 * après un rechargement.
 *
 * - Aucune fonction ne rejette : un quota plein ou IndexedDB absent n'interrompt jamais l'enregistrement.
 * - Chaque opération tient dans une transaction ; la vérification du statut et l'écriture sont indissociables.
 * - Seul `openControl` crée un contrôle : une écriture arrivée après l'effacement est ignorée.
 * - Sans SOS, un segment de plus de 24 heures n'est jamais rendu.
 */

export const MAX_BUFFERED_SEGMENTS = 10;
export const CONTROL_TTL_MS = 24 * 60 * 60 * 1000;
/** Recul d'horloge toléré (resynchronisation réseau) avant de considérer l'âge d'un segment invérifiable. */
export const CLOCK_TOLERANCE_MS = 5 * 60 * 1000;
const WATCH_MS = 60_000;

export interface BufferedSegment {
  /** Numéro du segment dans le contrôle (distinct de `seq`, numéro dans le SOS). */
  idx: number;
  blob: Blob;
  startedAt: number;
  durationMs: number;
  mimeType: string;
  /** false tant que le segment est en cours d'enregistrement. */
  complete: boolean;
  interruptedAfter?: "reload";
}

export interface RecoverableControl {
  controlId: string;
  startedAt: number;
  authority: AuthorityKey | null;
  /** Renseigné si un SOS a été déclenché pendant ce contrôle. */
  sosId: string | null;
  /** Triés par `idx`. */
  segments: BufferedSegment[];
  durationMs: number;
  /** Fin du dernier son conservé, heure du téléphone. */
  lastSoundAt: number;
  /** Dernière écriture : sert à repérer un contrôle actif ailleurs quand Web Locks manque. */
  lastWriteAt: number;
}

export interface ExpiryOptions {
  /** `controlId` des SOS en attente d'envoi : leurs segments n'expirent jamais. */
  sosControlIds?: Iterable<string>;
}

// `seenAt` et `offsetMs` forment une horloge qui ne recule jamais, même si celle du téléphone recule.
interface Session {
  controlId: string;
  startedAt: number;
  authority: AuthorityKey | null;
  status: "active" | "ending";
  lastWriteAt: number;
  sosId?: string;
  seenAt: number;
  offsetMs: number;
  lastAgedFrom: number;
}

/** `agedFrom` : point de départ des 24 heures (fin du segment), sur l'horloge de la session. */
type StoredSegment = BufferedSegment & { agedFrom: number };

interface Entry {
  session?: Session;
  segments: Map<string, StoredSegment>;
}

const sessionKey = (controlId: string) => `s:${controlId}`;
const segmentKey = (controlId: string, idx: number) => `a:${controlId}:${idx}`;

/** Contrôles terminés depuis ce chargement de page : plus aucune écriture, même déjà demandée. */
const ended = new Set<string>();

// ---------- État de la protection ----------
export type Protection = "on" | "off";
let protection: Protection = "on";
const protectionListeners = new Set<(p: Protection) => void>();

export const getProtection = (): Protection => protection;
export function onProtectionChange(listener: (p: Protection) => void) {
  protectionListeners.add(listener);
  return () => void protectionListeners.delete(listener);
}
function setProtection(next: Protection) {
  if (next === protection) return;
  protection = next;
  protectionListeners.forEach((l) => {
    try {
      l(next);
    } catch (err) {
      console.warn("controlBuffer : écouteur en échec", err);
    }
  });
}

// ---------- Accès à la base ----------
let store: UseStore | undefined;
const hasIdb = () => typeof indexedDB !== "undefined";

/** Lit tout le magasin, puis exécute `work` dans la même transaction. Résout après validation. */
async function transact<T>(
  mode: IDBTransactionMode,
  work: (all: Map<string, Entry>, os: IDBObjectStore) => T,
): Promise<{ ok: true; value: T } | { ok: false }> {
  if (!hasIdb()) return { ok: false };
  try {
    store ??= createStore("jasam-control", "buffer");
    const value = await store(
      mode,
      (os) =>
        new Promise<T>((resolve, reject) => {
          const tx = os.transaction;
          let result: T;
          let failure: unknown;
          tx.oncomplete = () => resolve(result);
          tx.onabort = () => reject(failure ?? tx.error);
          const keys = os.getAllKeys();
          const values = os.getAll();
          values.onsuccess = () => {
            try {
              result = work(group(keys.result, values.result), os);
            } catch (err) {
              failure = err;
              tx.abort();
            }
          };
        }),
    );
    return { ok: true, value };
  } catch (err) {
    console.warn("controlBuffer : opération impossible", err);
    return { ok: false };
  }
}

function group(keys: IDBValidKey[], values: unknown[]) {
  const all = new Map<string, Entry>();
  keys.forEach((rawKey, i) => {
    const key = String(rawKey);
    const isSession = key.startsWith("s:");
    const controlId = isSession ? key.slice(2) : key.slice(2, key.lastIndexOf(":"));
    const entry: Entry = all.get(controlId) ?? { segments: new Map() };
    if (isSession) entry.session = values[i] as Session;
    else entry.segments.set(key, values[i] as StoredSegment);
    all.set(controlId, entry);
  });
  return all;
}

// ---------- Horloge et expiration ----------
function observe(session: Session, now: number): Session {
  const offsetMs = session.offsetMs + Math.max(0, session.seenAt - (now + session.offsetMs));
  return { ...session, offsetMs, seenAt: now + offsetMs };
}

/** `session` doit venir de `observe`. */
function isExpired(seg: StoredSegment, session: Session, now: number) {
  // Horloge antérieure à l'enregistrement lui-même : âge invérifiable, traité comme expiré.
  if (seg.startedAt + seg.durationMs > now + CLOCK_TOLERANCE_MS) return true;
  return session.seenAt - seg.agedFrom >= CONTROL_TTL_MS;
}

function toRecoverable(controlId: string, entry: Entry, keep: Set<string>): RecoverableControl | null {
  if (!entry.session || entry.session.status !== "active" || ended.has(controlId)) return null;
  const now = Date.now();
  const session = observe(entry.session, now);
  const exempt = !!session.sosId || keep.has(controlId);
  const segments = [...entry.segments.values()]
    .filter((s) => exempt || !isExpired(s, session, now))
    .sort((a, b) => a.idx - b.idx)
    .map(({ agedFrom: _agedFrom, ...s }): BufferedSegment => s);
  if (!segments.length) return null;
  return {
    controlId,
    startedAt: session.startedAt,
    authority: session.authority,
    sosId: session.sosId ?? null,
    segments,
    durationMs: segments.reduce((sum, s) => sum + s.durationMs, 0),
    lastSoundAt: Math.max(...segments.map((s) => s.startedAt + s.durationMs)),
    lastWriteAt: session.lastWriteAt,
  };
}

// ---------- Écriture ----------
/** Déclare un contrôle. Sans effet s'il existe déjà (reprise). Ne pas attendre avant d'enregistrer. */
export async function openControl(
  controlId: string,
  info: { startedAt: number; authority: AuthorityKey | null },
): Promise<boolean> {
  if (ended.has(controlId)) return false;
  const res = await transact("readwrite", (all, os) => {
    const existing = all.get(controlId)?.session;
    if (existing) return existing.status === "active";
    if (ended.has(controlId)) return false;
    const now = Date.now();
    const session: Session = {
      controlId,
      startedAt: info.startedAt,
      authority: info.authority,
      status: "active",
      lastWriteAt: now,
      seenAt: now,
      offsetMs: 0,
      lastAgedFrom: now,
    };
    os.put(session, sessionKey(controlId));
    return true;
  });
  setProtection(res.ok ? "on" : "off");
  return res.ok && res.value;
}

/**
 * Écrit ou réécrit un segment (fragment en cours ou segment terminé) et purge au-delà des 10 derniers.
 * Un fragment arrivé en retard ne remplace pas une version plus complète.
 * Rend true si le segment est sur le téléphone.
 */
export async function writeSegment(controlId: string, segment: BufferedSegment): Promise<boolean> {
  if (ended.has(controlId)) return false;
  const res = await transact("readwrite", (all, os) => {
    const entry = all.get(controlId);
    if (!entry?.session || entry.session.status !== "active" || ended.has(controlId)) return false;
    const now = Date.now();
    const session = observe(entry.session, now);
    const key = segmentKey(controlId, segment.idx);
    const previous = entry.segments.get(key);
    if (previous && !segment.complete && (previous.complete || previous.durationMs > segment.durationMs)) return true;

    const newer = [...entry.segments.values()].filter((s) => s.idx > segment.idx).length;
    if (newer >= MAX_BUFFERED_SEGMENTS) return false;

    const agedFrom = Math.min(segment.startedAt + segment.durationMs + session.offsetMs, session.seenAt);
    const stored: StoredSegment = { ...segment, agedFrom };
    if (previous?.interruptedAfter) stored.interruptedAfter = previous.interruptedAfter;
    entry.segments.set(key, stored);
    os.put(stored, key);
    [...entry.segments]
      .sort(([, a], [, b]) => b.idx - a.idx)
      .slice(MAX_BUFFERED_SEGMENTS)
      .forEach(([old]) => os.delete(old));
    os.put({ ...session, lastWriteAt: now, lastAgedFrom: session.seenAt }, sessionKey(controlId));
    return true;
  });
  // Une écriture ignorée (contrôle terminé ou jamais déclaré) ne dit rien de l'état du stockage.
  if (!ended.has(controlId) && (!res.ok || res.value)) setProtection(res.ok ? "on" : "off");
  return res.ok && res.value;
}

/** L'agent peut être précisé après le début du contrôle. */
export async function setControlAuthority(controlId: string, authority: AuthorityKey | null): Promise<void> {
  await transact("readwrite", (all, os) => {
    const session = all.get(controlId)?.session;
    if (session?.status === "active" && !ended.has(controlId)) os.put({ ...session, authority }, sessionKey(controlId));
  });
}

/** À appeler au déclenchement du SOS : les segments de ce contrôle n'expirent plus. */
export async function markSos(controlId: string, sosId: string): Promise<boolean> {
  const res = await transact("readwrite", (all, os) => {
    const session = all.get(controlId)?.session;
    if (!session || session.status !== "active" || ended.has(controlId)) return false;
    os.put({ ...session, sosId }, sessionKey(controlId));
    return true;
  });
  return res.ok && res.value;
}

/** Retire des segments désormais dans la file d'envoi. */
export async function removeSegments(controlId: string, idxs: number[]): Promise<boolean> {
  const res = await transact("readwrite", (_all, os) => {
    idxs.forEach((idx) => os.delete(segmentKey(controlId, idx)));
  });
  return res.ok;
}

// ---------- Effacement ----------
function deleteControl(os: IDBObjectStore, controlId: string, entry: Entry) {
  entry.segments.forEach((_s, key) => os.delete(key));
  os.delete(sessionKey(controlId));
}

/**
 * Efface tout un contrôle. Les écritures sont refusées dès l'appel, avant tout `await`.
 * Rend true seulement si l'effacement est validé (ou s'il n'y a pas d'IndexedDB, donc rien à effacer).
 * En cas d'échec, il est retenté par `recoverControls` et `purgeExpired`.
 */
export async function clearControl(controlId: string): Promise<boolean> {
  ended.add(controlId);
  if (!hasIdb()) return true;
  // Trace durable d'abord : si l'application est tuée ensuite, l'ouverture suivante termine l'effacement.
  await transact("readwrite", (all, os) => {
    const session = all.get(controlId)?.session;
    if (session) os.put({ ...session, status: "ending" }, sessionKey(controlId));
  });
  const res = await transact("readwrite", (all, os) => {
    const entry = all.get(controlId);
    if (entry) deleteControl(os, controlId, entry);
  });
  return res.ok;
}

/** Efface tous les contrôles, avec ou sans SOS (suppression du compte). */
export async function clearAllControls(): Promise<boolean> {
  if (!hasIdb()) return true;
  const res = await transact("readwrite", (all, os) => {
    all.forEach((_entry, controlId) => ended.add(controlId));
    os.clear();
  });
  return res.ok;
}

/** Efface les segments de plus de 24 heures sans SOS et termine les effacements interrompus. */
export async function purgeExpired(options: ExpiryOptions = {}): Promise<boolean> {
  const keep = new Set(options.sosControlIds);
  const clocks: Session[] = [];
  // Suppressions seules : un quota plein ne doit pas pouvoir les annuler.
  const res = await transact("readwrite", (all, os) => {
    const now = Date.now();
    all.forEach((entry, controlId) => {
      if (!entry.session || entry.session.status === "ending" || ended.has(controlId)) {
        deleteControl(os, controlId, entry);
        return;
      }
      if (entry.session.sosId || keep.has(controlId)) return;
      const session = observe(entry.session, now);
      let left = entry.segments.size;
      entry.segments.forEach((seg, key) => {
        if (!isExpired(seg, session, now)) return;
        os.delete(key);
        left -= 1;
      });
      if (left === 0 && session.seenAt - session.lastAgedFrom >= CONTROL_TTL_MS) os.delete(sessionKey(controlId));
      else clocks.push(session);
    });
  });
  if (!res.ok) return false;
  if (clocks.length) {
    await transact("readwrite", (all, os) => {
      for (const { controlId, seenAt, offsetMs } of clocks) {
        const current = all.get(controlId)?.session;
        if (current && seenAt >= current.seenAt) os.put({ ...current, seenAt, offsetMs }, sessionKey(controlId));
      }
    });
  }
  return true;
}

// ---------- Lecture ----------
/** Relit un contrôle au moment de s'en servir. Lecture seule, sans purge : n'attend aucune écriture. */
export async function readControl(controlId: string, options: ExpiryOptions = {}): Promise<RecoverableControl | null> {
  const res = await transact("readonly", (all) => {
    const entry = all.get(controlId);
    return entry ? toRecoverable(controlId, entry, new Set(options.sosControlIds)) : null;
  });
  return res.ok ? res.value : null;
}

/** À l'ouverture : purge, puis rend les contrôles ayant de l'audio, le plus récent d'abord. */
export async function recoverControls(options: ExpiryOptions = {}): Promise<RecoverableControl[]> {
  const keep = new Set(options.sosControlIds);
  await purgeExpired({ sosControlIds: keep });
  const res = await transact("readonly", (all) =>
    [...all]
      .map(([controlId, entry]) => toRecoverable(controlId, entry, keep))
      .filter((c): c is RecoverableControl => c !== null)
      .sort((a, b) => b.lastSoundAt - a.lastSoundAt),
  );
  return res.ok ? res.value : [];
}

/** Purge au retour au premier plan et chaque minute. Rend la fonction d'arrêt. */
export function watchControlExpiry(getSosControlIds?: () => Promise<Iterable<string>>): () => void {
  const run = async () => {
    try {
      await purgeExpired({ sosControlIds: await getSosControlIds?.() });
    } catch (err) {
      // Liste des SOS illisible : ne rien effacer plutôt que de perdre une preuve.
      console.warn("controlBuffer : purge reportée", err);
    }
  };
  const onVisibility = () => {
    if (document.visibilityState === "visible") void run();
  };
  const timer = setInterval(() => void run(), WATCH_MS);
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibility);
  return () => {
    clearInterval(timer);
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibility);
  };
}
