import { useSyncExternalStore } from "react";
import {
  clearControl,
  CONTROL_TTL_MS,
  getProtection,
  markSos,
  onProtectionChange,
  openControl,
  readControl,
  recoverControls,
  removeSegments,
  setControlAuthority,
  watchControlExpiry,
  writeSegment,
  type BufferedSegment,
  type Protection,
  type RecoverableControl,
} from "@/audio/controlBuffer";
import { LoopRecorder, type RecordedSegment, type RecorderState } from "@/audio/recorder";
import {
  createPendingSos,
  enqueueSegments,
  forgetUnsaved,
  getPendingSos,
  listPendingChunks,
  listPendingSos,
  markLiveEnded,
  persistQueue,
  setPendingPosition,
  setPositionStatus,
  type PendingSos,
} from "@/audio/queue";
import { addControl, patchControl, randomId } from "@/lib/history";
import { serverConfigured } from "@/lib/config";
import { reportError } from "@/lib/errors";
import { readDriverInfo, resolveDriverInfo, villeForSos } from "@/lib/driverInfo";
import type { AuthorityKey } from "@/legal/authorities";
import type { UserProfile } from "@/lib/types";

/**
 * Session de vigilance : vit en dehors des composants pour que l'enregistrement continue
 * quand le conducteur consulte une fiche infraction pendant le contrôle.
 *
 * L'audio est aussi copié sur le téléphone (`controlBuffer`) pour être récupéré après un
 * rechargement. Ces écritures ne sont jamais attendues par le démarrage ni par le SOS.
 */

export type VigilancePhase = "idle" | "starting" | "recording" | "sending" | "live" | "recovered";

/** Contrôle interrompu (rechargement, fermeture), proposé au conducteur. Rien n'enregistre. */
export interface RecoveredControl {
  controlId: string;
  startedAt: number;
  /** Audio retrouvé sur le téléphone ; 0 s'il est déjà tout dans la file d'envoi. */
  durationMs: number;
  /** Heure du dernier son connu, null si inconnue. */
  lastSoundAt: number | null;
  authority: AuthorityKey | null;
  /** Renseigné si un SOS est déjà déclenché : « Reprendre » continue l'envoi en direct. */
  sosId: string | null;
}

export interface VigilanceState {
  phase: VigilancePhase;
  recorderState: RecorderState;
  startedAt: number | null;
  controlId: string | null;
  sosId: string | null;
  sosAt: number | null;
  authority: AuthorityKey | null;
  error: unknown;
  /** « off » : l'audio (ou le SOS) n'existe qu'en mémoire, il ne faut pas fermer l'application. */
  protection: Protection;
  /** Renseigné en phase « recovered », et pendant la reprise ou le SOS qui en part. */
  recovered: RecoveredControl | null;
}

export interface EndResult {
  sosId: string | null;
  /** Sans SOS : false si l'audio n'a pas pu être effacé (nouvel essai automatique). */
  erased: boolean;
}

interface SosRun {
  id: string;
  /** Résolue quand le SOS est dans la file. */
  created: Promise<unknown>;
  /** Résolue quand l'audio disponible y est aussi. */
  done: Promise<string>;
  /** Défini dès que la boucle audio a été confiée à la file ; suit les segments ajoutés ensuite. */
  queued?: Promise<unknown>;
  unsubscribe?: () => void;
}

interface Session {
  controlId: string;
  rec: LoopRecorder;
  /** Coupes demandées à l'enregistreur, une à la fois. */
  cuts: Promise<void>;
  sos: SosRun | null;
  ending: Promise<EndResult> | null;
  buffer: BufferWriter;
  unlock: Unlock;
}

interface Orphan {
  info: RecoveredControl;
  /** Copie en mémoire, si la relecture échoue au moment de s'en servir. */
  segments: RecordedSegment[];
  sosAt: number | null;
  /** SOS déclenché depuis cet écran, sans micro. */
  sos: { id: string; done: Promise<string> } | null;
}

/** Durée au-delà de laquelle le stockage ne fait plus attendre une action de l'utilisateur. */
const STORAGE_TIMEOUT_MS = 5_000;
const ERASE_RETRY_MS = 5_000;
/** Attente maximale de la récupération avant de relancer les envois à l'ouverture. */
const BOOT_WAIT_MS = 2_000;
/** Sans Web Locks, un contrôle écrit depuis moins longtemps est supposé actif ailleurs. */
const ACTIVE_WRITE_MS = 20_000;
const LOCK_RETRY_MS = 1_000;
const RECHECK_MS = 60_000;
const LOCK_PREFIX = "jasam-control:";

const blank = (): VigilanceState => ({
  phase: "idle",
  recorderState: "idle",
  startedAt: null,
  controlId: null,
  sosId: null,
  sosAt: null,
  authority: null,
  error: null,
  protection: protection(),
  recovered: null,
});

/** false tant qu'une partie de la file d'envoi n'existe qu'en mémoire. */
let queueSaved = true;
const protection = (): Protection => (queueSaved ? getProtection() : "off");

let state: VigilanceState = blank();
let session: Session | null = null;
let orphan: Orphan | null = null;
let resuming: Promise<void> | null = null;
let discarding: Promise<EndResult> | null = null;
/** Recherches de contrôles orphelins, une à la fois. */
let scanning: Promise<unknown> = Promise.resolve();
let boot: Promise<void> | null = null;
/** Change à chaque début et fin de SOS sur l'audio récupéré : une recherche antérieure est périmée. */
let generation = 0;
/** Contrôles terminés dont l'audio finit de passer dans la file. */
const closing = new Set<string>();
let knownUid: string | undefined;
const listeners = new Set<() => void>();

function setState(patch: Partial<VigilanceState>) {
  state = { ...state, ...patch };
  guardUnload();
  listeners.forEach((l) => l());
}

// ---------- Avertissement de fermeture ----------
let guarded = false;
const onBeforeUnload = (e: BeforeUnloadEvent) => {
  e.preventDefault();
  e.returnValue = "";
};

/** Actif sur toutes les pages. Une aide seulement : sur mobile, l'événement peut ne pas venir. */
function guardUnload() {
  const want = state.phase !== "idle" && state.phase !== "recovered";
  if (want === guarded || typeof window === "undefined") return;
  guarded = want;
  if (want) window.addEventListener("beforeunload", onBeforeUnload);
  else window.removeEventListener("beforeunload", onBeforeUnload);
}

onProtectionChange(() => setState({ protection: protection() }));

function setQueueSaved(saved: boolean) {
  queueSaved = saved;
  if (state.protection !== protection()) setState({ protection: protection() });
}

// ---------- Utilitaires ----------
const loadUploader = () => import("./uploader");

function kickUploads() {
  if (!serverConfigured) return;
  loadUploader()
    .then((m) => {
      m.installQueueTriggers();
      return m.processQueue();
    })
    .catch((e) => reportError(e, "uploader"));
}

/** Connexion anonyme anticipée : le SOS partira plus vite. */
function warmUpAuth() {
  if (!serverConfigured || !navigator.onLine) return;
  import("@/lib/session")
    .then((s) => s.ensureUser())
    .then((user) => {
      knownUid = user.uid;
    })
    .catch(() => undefined);
}

function updateControl(id: string, patch: Parameters<typeof patchControl>[1]) {
  patchControl(id, patch).catch((e) => reportError(e, "history"));
}

function bounded<T>(p: Promise<T>, fallback: T, ms = STORAGE_TIMEOUT_MS): Promise<T> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(fallback), ms);
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e) => (clearTimeout(t), reportError(e, "vigilance"), resolve(fallback)),
    );
  });
}

const ignore = () => undefined;

// ---------- Verrous (plusieurs onglets) ----------
type Unlock = () => void;

/** Prend le verrou du contrôle sans attendre. null : un autre onglet le tient. */
function claim(controlId: string): Promise<Unlock | null> {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (!locks) return Promise.resolve(ignore);
  return new Promise((resolve) => {
    locks
      .request(LOCK_PREFIX + controlId, { ifAvailable: true }, (lock) => {
        if (!lock) return void resolve(null);
        return new Promise<void>((release) => resolve(() => release()));
      })
      .catch((e) => {
        reportError(e, "web locks");
        resolve(ignore);
      });
  });
}

/** true si un contrôle enregistre dans un onglet (ne pas proposer de mise à jour). */
export async function hasControlLock(): Promise<boolean> {
  try {
    const held = (await navigator.locks?.query())?.held ?? [];
    return held.some((l) => l.name?.startsWith(LOCK_PREFIX));
  } catch {
    return false;
  }
}

// ---------- Copie de l'audio sur le téléphone ----------
const toBuffered = (s: RecordedSegment, complete: boolean): BufferedSegment => ({
  idx: s.idx,
  blob: s.blob,
  startedAt: s.startedAt,
  durationMs: s.durationMs,
  mimeType: s.mimeType,
  complete,
  ...(s.interruptedAfter ? { interruptedAfter: s.interruptedAfter } : {}),
});

/** Le dernier segment connu est celui qui précède la coupure. */
const markInterrupted = (segments: RecordedSegment[]): RecordedSegment[] =>
  segments.map((s, i) => (i === segments.length - 1 ? { ...s, interruptedAfter: "reload" as const } : s));

const isFresh = (s: RecordedSegment) => s.startedAt + s.durationMs > Date.now() - CONTROL_TTL_MS;

type BufferWriter = ReturnType<typeof bufferFor>;

function bufferFor(controlId: string, info: { startedAt: number; authority: AuthorityKey | null }, existing = false) {
  /** true dès que quelque chose de ce contrôle est sur le téléphone. */
  let stored = existing;
  const note = (ok: boolean) => ((stored ||= ok), ok);
  const open = () => openControl(controlId, info).then(note);
  let last: Promise<unknown> = open();

  return {
    write(segment: RecordedSegment, complete: boolean) {
      const write = () => writeSegment(controlId, toBuffered(segment, complete)).then(note);
      // Le contrôle n'a peut-être pas pu être déclaré au départ (stockage momentanément en panne).
      const done = write().then(async (ok) => ok || ((await open()) && write()));
      last = Promise.all([last, done]);
    },
    /** Les écritures sont refusées dès l'appel. false : de l'audio peut rester sur le téléphone. */
    async erase(): Promise<boolean> {
      if (await bounded(clearControl(controlId), false)) return true;
      await bounded(last, null);
      return !stored;
    },
  };
}

/** Retire du tampon un segment en file, sauf si la file n'existe qu'en mémoire (I1). */
async function releaseSegment(controlId: string, segment: RecordedSegment) {
  let saved = await persistQueue();
  await removeSegments(controlId, [segment.idx]);
  if (!saved) {
    // Stockage plein : la place libérée peut suffire à la file. Sinon le tampon reprend le segment.
    saved = await persistQueue();
    if (!saved) await writeSegment(controlId, toBuffered(segment, true));
  }
  setQueueSaved(saved);
}

/** N'efface le tampon qu'une fois la file sur le téléphone ou envoyée. Application tuée avant : il sera récupéré. */
async function eraseWhenSafe(erase: () => Promise<unknown>) {
  while (!(await persistQueue())) await new Promise((resolve) => setTimeout(resolve, ERASE_RETRY_MS));
  await erase();
}

/** Met un segment en file, puis le retire du tampon. N'échoue jamais. */
function queueSegment(controlId: string, sosId: string, segment: RecordedSegment): Promise<void> {
  return enqueueSegments(sosId, [segment]).then(
    () => {
      kickUploads();
      void releaseSegment(controlId, segment).catch((e) => reportError(e, "queue segment")); // non attendu
    },
    (e) => reportError(e, "queue segment"),
  );
}

const queueAll = (controlId: string, sosId: string, segments: RecordedSegment[]) =>
  Promise.all(segments.map((s) => queueSegment(controlId, sosId, s)));

// ---------- Contrôle ----------
function openSession(rec: LoopRecorder, controlId: string, buffer: BufferWriter, unlock: Unlock): Session {
  rec.onProgress((seg) => buffer.write(seg, false));
  rec.onSegment((seg) => buffer.write(seg, true));
  return { controlId, rec, cuts: Promise.resolve(), sos: null, ending: null, buffer, unlock };
}

function newRecorder() {
  const rec = new LoopRecorder();
  rec.onState((s) => setState({ recorderState: s }));
  return rec;
}

/** Ne touche jamais à un contrôle interrompu : il sera proposé de nouveau ensuite. */
export async function startVigilance(authority: AuthorityKey | null = null) {
  if (state.phase !== "idle" && state.phase !== "recovered") return;
  const previous = orphan;
  orphan = null;
  const controlId = randomId(12);
  void persistQueue().then(setQueueSaved);
  setState({ ...blank(), phase: "starting", controlId, authority });
  const rec = newRecorder();
  try {
    await rec.start();
  } catch (err) {
    rec.stop();
    orphan = previous;
    setState(
      previous
        ? { ...blank(), phase: "recovered", controlId: previous.info.controlId, recovered: previous.info, error: err }
        : { ...blank(), error: err },
    );
    throw err;
  }
  const startedAt = rec.startedAt;
  // Verrou et copie locale : demandés, jamais attendus.
  const lock = claim(controlId);
  const unlock = () => void lock.then((release) => release?.());
  session = openSession(rec, controlId, bufferFor(controlId, { startedAt, authority }), unlock);
  setState({ phase: "recording", startedAt, recorderState: rec.state });
  addControl({ id: controlId, startedAt, authority }).catch((e) => reportError(e, "history"));
  warmUpAuth();
}

export function setAuthority(authority: AuthorityKey | null) {
  setState({ authority });
  if (!state.controlId || state.phase === "recovered") return;
  updateControl(state.controlId, { authority });
  void setControlAuthority(state.controlId, authority);
}

function capturePosition(sosId: string) {
  if (!("geolocation" in navigator)) return;
  // GPS refusé ou indisponible : le SOS part quand même.
  const giveUp = (status: "denied" | "unavailable") => void setPositionStatus(sosId, status).then(kickUploads);
  try {
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        void setPendingPosition(sosId, {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy),
        }).then(kickUploads),
      (err) => giveUp(err.code === 1 ? "denied" : "unavailable"),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
    );
  } catch (err) {
    reportError(err, "geolocation");
    giveUp("unavailable");
  }
}

// ---------- SOS ----------
/** Coupe le segment en cours pour obtenir l'audio le plus récent. N'échoue jamais. */
function cutSegment(s: Session): Promise<void> {
  s.cuts = s.cuts
    .then(() => s.rec.cut())
    .then(
      () => undefined,
      (e) => reportError(e, "recorder cut"),
    );
  return s.cuts;
}

/** Confie la boucle audio à la file, puis chaque nouveau segment. Une seule fois par SOS. */
function handOff(s: Session, run: SosRun): Promise<unknown> {
  if (run.queued) return run.queued;
  // Copie et abonnement dans la même tâche : aucun segment perdu ni ajouté deux fois.
  const segments = s.rec.snapshot();
  run.unsubscribe = s.rec.onSegment((seg) => {
    run.queued = Promise.all([run.queued, queueSegment(s.controlId, run.id, seg)]);
  });
  run.queued = queueAll(s.controlId, run.id, segments);
  return run.queued;
}

function createSos(controlId: string, authority: AuthorityKey | null, profile: UserProfile | null) {
  navigator.vibrate?.([80, 60, 200]);
  const sosId = randomId(20);
  const sosAt = Date.now();
  // Lecture locale et immédiate : le SOS n'attend ni le réseau ni le profil.
  const driver = resolveDriverInfo(readDriverInfo(), profile, knownUid);
  const created = createPendingSos({
    sosId,
    controlId,
    createdAtClient: sosAt,
    ville: villeForSos(driver),
    authority,
    driverNom: profile?.nom,
    driverTelephone: driver.telephone,
    plaque: profile?.plaque,
    position: null,
    positionStatus: "geolocation" in navigator ? "pending" : "unavailable",
  });
  return { sosId, sosAt, created };
}

function afterCreated(controlId: string, sosId: string) {
  updateControl(controlId, { sosId });
  // L'audio de ce contrôle n'expire plus.
  void markSos(controlId, sosId);
  capturePosition(sosId);
  kickUploads();
  void persistQueue().then(setQueueSaved);
}

/** Fige les 5 dernières minutes, crée le SOS et passe en envoi direct. */
export async function triggerSos(profile: UserProfile | null): Promise<string> {
  const s = session;
  const o = s ? null : orphan;
  if (!o && (!s || s.ending)) throw new Error("Aucun contrôle en cours");
  if (s?.sos) return s.sos.done;
  if (o?.sos) return o.sos.done;
  if (o?.info.sosId) return o.info.sosId;
  if (!serverConfigured) {
    throw Object.assign(new Error("not configured"), { name: "ServerNotConfiguredError" });
  }
  if (o) return sosFromRecovered(o, profile);
  if (!s) throw new Error("Aucun contrôle en cours");

  setState({ phase: "sending" });
  const { sosId, sosAt, created } = createSos(s.controlId, state.authority, profile);
  const run: SosRun = { id: sosId, created, done: Promise.resolve(sosId) };
  s.sos = run;
  run.done = sendSos(s, run, sosAt);
  return run.done;
}

async function sendSos(s: Session, run: SosRun, sosAt: number): Promise<string> {
  // La coupe est demandée tout de suite, mais le SOS ne l'attend pas.
  const cut = cutSegment(s);
  try {
    await run.created;
  } catch (err) {
    reportError(err, "trigger sos");
    s.sos = null;
    if (session === s && !s.ending) setState({ phase: "recording" });
    throw err;
  }

  // Le contrôle a pu être terminé entre-temps : ne pas revenir à « live ».
  if (session === s && !s.ending) setState({ phase: "live", sosId: run.id, sosAt });
  afterCreated(s.controlId, run.id);

  await cut;
  await handOff(s, run);
  return run.id;
}

/** SOS depuis l'audio récupéré, sans micro. Il part même si cet audio est illisible. */
function sosFromRecovered(o: Orphan, profile: UserProfile | null): Promise<string> {
  const { controlId } = o.info;
  setState({ phase: "sending", error: null });
  const { sosId, sosAt, created } = createSos(controlId, state.authority ?? o.info.authority, profile);
  const run = { id: sosId, done: Promise.resolve(sosId) };
  o.sos = run;
  generation += 1;
  // Verrou demandé sans attendre : le SOS part même si un autre onglet le tient.
  const lock = claim(controlId);
  // Relu avant markSos : un segment de plus de 24 heures n'est jamais joint.
  const read = bounded(readControl(controlId), null);

  run.done = (async () => {
    try {
      await created;
    } catch (err) {
      reportError(err, "trigger sos");
      o.sos = null;
      void lock.then((release) => release?.());
      if (orphan === o) setState({ phase: "recovered" });
      throw err;
    }
    const control = await read;
    const segments = markInterrupted(control ? control.segments : o.segments.filter(isFresh));
    o.info = { ...o.info, sosId };
    o.sosAt = sosAt;
    if (orphan === o) setState({ phase: resuming ? "starting" : "recovered", recovered: o.info });
    afterCreated(controlId, sosId);
    await queueAll(controlId, sosId, segments);
    generation += 1;
    void lock.then((release) => release?.());
    return sosId;
  })();
  return run.done;
}

// ---------- Reprise ----------
/** Premier numéro libre quand une partie de l'audio est déjà dans la file, voire envoyée. */
async function nextIndex(sosId: string, buffered: BufferedSegment[]): Promise<number> {
  const [sos, chunks] = await Promise.all([getPendingSos(sosId), listPendingChunks(sosId)]);
  return 1 + Math.max(-1, sos?.lastSrcIdx ?? -1, ...chunks.map((c) => c.srcIdx ?? -1), ...buffered.map((s) => s.idx));
}

/**
 * « Reprendre », uniquement sur appui : redémarre le micro sur le contrôle interrompu.
 * Rejette si le micro est refusé ; le contrôle reste alors proposé.
 */
export function resumeVigilance(): Promise<void> {
  if (resuming) return resuming;
  const o = orphan;
  if (state.phase !== "recovered" || !o) return Promise.resolve();
  setState({ phase: "starting", error: null, authority: state.authority ?? o.info.authority });
  resuming = resume(o).finally(() => {
    resuming = null;
  });
  return resuming;
}

async function resume(o: Orphan) {
  const { controlId, startedAt } = o.info;
  const drop = () => {
    orphan = null;
    setState(blank());
    void scan();
  };
  await bounded(scanning, null);
  await o.sos?.done.catch(ignore);

  const unlock = await claim(controlId);
  if (!unlock) return drop(); // repris entre-temps dans un autre onglet

  const control = await bounded(readControl(controlId), null);
  let segments: RecordedSegment[] = [];
  let nextIdx = 0;
  if (o.info.sosId) nextIdx = await nextIndex(o.info.sosId, control?.segments ?? []);
  else {
    segments = markInterrupted(control ? control.segments : o.segments.filter(isFresh));
    if (!segments.length && !o.sos) {
      unlock(); // audio de plus de 24 heures
      return drop();
    }
  }

  const rec = newRecorder();
  try {
    await rec.start({ segments, nextIdx });
  } catch (err) {
    rec.stop();
    unlock();
    setState({ phase: "recovered", recorderState: "idle", error: err });
    throw err;
  }
  // SOS appuyé pendant la demande du micro : l'audio récupéré passe en file avant le nouveau.
  await o.sos?.done.catch(ignore);

  const authority = state.authority;
  const s = openSession(rec, controlId, bufferFor(controlId, { startedAt, authority }, true), unlock);
  const sosId = o.info.sosId;
  // La mention de coupure doit survivre à un nouveau rechargement.
  if (!sosId && segments.length) s.buffer.write(segments[segments.length - 1], true);
  session = s;
  orphan = null;
  if (sosId) {
    s.sos = { id: sosId, created: Promise.resolve(), done: Promise.resolve(sosId) };
    void handOff(s, s.sos);
  }
  setState({
    phase: sosId ? "live" : "recording",
    controlId,
    sosId,
    sosAt: o.sosAt,
    startedAt,
    recorderState: rec.state,
    recovered: null,
  });
  warmUpAuth();
}

// ---------- Fin du contrôle ----------
/** Termine le contrôle. Sans SOS, l'audio est effacé de la mémoire et du téléphone. */
export function endVigilance(): Promise<EndResult> {
  if (resuming) return resuming.then(endVigilance, endVigilance);
  const s = session;
  if (s) return (s.ending ??= finish(s));
  if (discarding) return discarding;
  if (orphan) {
    discarding = discard(orphan).finally(() => {
      discarding = null;
    });
    return discarding;
  }
  setState(blank());
  return Promise.resolve({ sosId: null, erased: true });
}

async function finish(s: Session): Promise<EndResult> {
  const run = s.sos;
  let sosId: string | null = null;
  if (run) {
    try {
      await run.created;
      sosId = run.id;
    } catch {
      // SOS non créé : l'erreur est remontée à l'appelant de triggerSos.
    }
  }
  if (run && sosId) {
    await s.cuts;
    void handOff(s, run); // si le SOS était encore en préparation
    await cutSegment(s); // dernier morceau, reçu par l'abonnement
    run.unsubscribe?.();
  }
  closing.add(s.controlId);
  // Sans SOS : écritures refusées avant l'arrêt de l'enregistreur (architecture §3.6).
  const erasing = sosId ? null : s.buffer.erase();
  try {
    s.rec.stop();
  } catch (err) {
    reportError(err, "recorder stop");
  }
  const closed = () => {
    closing.delete(s.controlId);
    s.unlock();
  };
  if (sosId) {
    // Le tampon n'est effacé qu'une fois tout l'audio dans la file ; le bouton n'attend pas.
    void Promise.resolve(run?.queued)
      .then(() => eraseWhenSafe(() => s.buffer.erase()))
      .finally(closed);
    await markLiveEnded(sosId);
    kickUploads();
  }
  const erased = erasing ? await erasing : true;
  if (erasing) closed();
  updateControl(s.controlId, { endedAt: Date.now() });
  if (session === s) {
    session = null;
    setState(blank());
    if (boot) void scan(); // un autre contrôle interrompu attend peut-être
  }
  return { sosId, erased };
}

/** « Terminer » sur un contrôle interrompu. */
async function discard(o: Orphan): Promise<EndResult> {
  const { controlId } = o.info;
  orphan = null;
  const leave = () => {
    if (!session && state.phase !== "starting") setState(blank());
    void scan();
  };
  await bounded(scanning, null);
  await o.sos?.done.catch(ignore);
  const sosId = o.info.sosId;

  const unlock = await claim(controlId);
  if (!unlock) {
    leave(); // un autre onglet s'en sert : ne rien effacer
    return { sosId, erased: false };
  }
  if (sosId) {
    const left = await bounded(readControl(controlId), null);
    if (left) await queueAll(controlId, sosId, left.segments);
  }
  const release = () => {
    closing.delete(controlId);
    unlock();
  };
  let erased = true;
  if (sosId && !(await bounded(persistQueue(), false))) {
    closing.add(controlId); // pas reproposé pendant l'attente
    void eraseWhenSafe(() => clearControl(controlId)).finally(release);
  } else {
    erased = await bounded(clearControl(controlId), false);
    release();
  }
  if (sosId) {
    await markLiveEnded(sosId);
    kickUploads();
  }
  updateControl(controlId, { endedAt: Date.now() });
  leave();
  return { sosId, erased };
}

// ---------- Récupération ----------
const sosControlIds = async () => (await listPendingSos()).flatMap((s) => (s.controlId ? [s.controlId] : []));

/**
 * Cherche les contrôles interrompus, met en file l'audio restant des SOS déjà déclenchés, et
 * propose le plus pertinent. Rend le délai après lequel réessayer si l'un semble actif ailleurs.
 */
async function scanOnce(): Promise<number | null> {
  const seen = generation;
  const bySos = new Map<string, PendingSos>();
  const pending = (await listPendingSos()).sort(
    (a, b) => Number(a.liveEnded) - Number(b.liveEnded) || b.createdAtClient - a.createdAtClient,
  );
  for (const s of pending) if (s.controlId && !bySos.has(s.controlId)) bySos.set(s.controlId, s);

  const controls = await recoverControls({ sosControlIds: bySos.keys() });
  const byId = new Map<string, RecoverableControl>(controls.map((c) => [c.controlId, c]));
  const ids = new Set(byId.keys());
  for (const [id, s] of bySos) if (!s.liveEnded || s.unsaved?.length) ids.add(id);

  let retry: number | null = null;
  const found: Orphan[] = [];
  for (const id of ids) {
    if (id === session?.controlId || closing.has(id)) continue;
    const control = byId.get(id);
    const sos = bySos.get(id);
    if (!navigator.locks && control) {
      const age = Date.now() - control.lastWriteAt;
      if (age >= 0 && age < ACTIVE_WRITE_MS) {
        retry = ACTIVE_WRITE_MS - age;
        continue;
      }
    }
    const unlock = await claim(id);
    if (!unlock) {
      retry ??= LOCK_RETRY_MS;
      continue;
    }
    try {
      const segments = control?.segments ?? [];
      let lastSoundAt = control?.lastSoundAt ?? null;
      if (sos) {
        // Le SOS est déjà décidé : le reste de l'audio part sans attendre le conducteur.
        if (segments.length) await queueAll(id, sos.sosId, markInterrupted(segments));
        if (sos.liveEnded) {
          if (await bounded(persistQueue(), false)) {
            await bounded(clearControl(id), false);
            await forgetUnsaved(sos.sosId);
          } else retry ??= LOCK_RETRY_MS; // toujours pas de place : la copie de secours reste
          kickUploads();
          continue;
        }
        if (lastSoundAt === null) {
          const ends = (await listPendingChunks(sos.sosId)).map((c) => c.recordedAt + c.durationMs);
          if (ends.length) lastSoundAt = Math.max(...ends);
        }
      }
      found.push({
        info: {
          controlId: id,
          startedAt: control?.startedAt ?? sos?.createdAtClient ?? Date.now(),
          durationMs: control?.durationMs ?? 0,
          lastSoundAt,
          authority: control?.authority ?? sos?.authority ?? null,
          sosId: sos?.sosId ?? null,
        },
        segments,
        sosAt: sos?.createdAtClient ?? null,
        sos: null,
      });
    } finally {
      unlock();
    }
  }
  if (seen === generation) propose(found);
  return retry;
}

function propose(found: Orphan[]) {
  if (session || resuming || discarding) return;
  if (state.phase !== "idle" && state.phase !== "recovered") return;
  found.sort(
    (a, b) => Number(!!b.info.sosId) - Number(!!a.info.sosId) || (b.info.lastSoundAt ?? 0) - (a.info.lastSoundAt ?? 0),
  );
  const same = found.find((f) => f.info.controlId === orphan?.info.controlId);
  let next = same ?? found[0] ?? null;
  // Déjà proposé : garder ce qui a été affiché (l'audio a pu passer dans la file entre-temps).
  if (same && orphan && same.info.sosId && same.info.durationMs === 0) {
    next = { ...orphan, info: { ...orphan.info, sosId: same.info.sosId }, sosAt: same.sosAt };
  }
  // Le SOS peut partir de cet écran : connexion anticipée.
  if (next && next.info.controlId !== orphan?.info.controlId) warmUpAuth();
  orphan = next;
  if (next) {
    setState({
      ...blank(),
      phase: "recovered",
      controlId: next.info.controlId,
      recovered: next.info,
      error: state.error,
      authority: state.phase === "recovered" ? state.authority : null,
    });
  } else if (state.phase === "recovered") setState(blank());
}

function scan(): Promise<number | null> {
  const run = scanning.then(scanOnce).catch((e) => {
    reportError(e, "recover control");
    return null;
  });
  scanning = run;
  return run;
}

/** À appeler une fois, dès l'ouverture. N'a pas besoin du serveur et n'échoue jamais. */
export function recoverControlOnBoot(): Promise<void> {
  if (boot) return boot;
  boot = scan().then((retry) => {
    // Juste après un rechargement, le verrou peut ne pas être encore libéré.
    if (retry !== null) setTimeout(() => void scan(), retry);
  });
  watchControlExpiry(sosControlIds);
  setInterval(() => {
    if (state.phase === "recovered") void scan(); // audio expiré, ou repris ailleurs
  }, RECHECK_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void scan();
  });
  return boot;
}

export function resumeUploadsOnBoot() {
  // Après la récupération : sinon un SOS terminé pourrait être retiré avant son dernier audio.
  if (boot) void bounded(boot, undefined, BOOT_WAIT_MS).then(kickUploads);
  else kickUploads();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useVigilance(): VigilanceState {
  return useSyncExternalStore(subscribe, () => state, () => state);
}
