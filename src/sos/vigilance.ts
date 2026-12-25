import { useSyncExternalStore } from "react";
import { LoopRecorder, type RecorderState, type Segment } from "@/audio/recorder";
import {
  createPendingSos,
  enqueueSegments,
  markLiveEnded,
  setPendingPosition,
  setPositionStatus,
} from "@/audio/queue";
import { addControl, patchControl, randomId } from "@/lib/history";
import { firebaseConfigured } from "@/lib/config";
import { reportError } from "@/lib/errors";
import { readDriverInfo, resolveDriverInfo, villeForSos } from "@/lib/driverInfo";
import type { AuthorityKey } from "@/legal/authorities";
import type { UserProfile } from "@/lib/types";

/**
 * Session de vigilance : vit en dehors des composants pour que l'enregistrement continue
 * quand le conducteur consulte une fiche infraction pendant le contrôle.
 */

export type VigilancePhase = "idle" | "starting" | "recording" | "sending" | "live";

export interface VigilanceState {
  phase: VigilancePhase;
  recorderState: RecorderState;
  startedAt: number | null;
  controlId: string | null;
  sosId: string | null;
  sosAt: number | null;
  authority: AuthorityKey | null;
  error: unknown;
}

const initial: VigilanceState = {
  phase: "idle",
  recorderState: "idle",
  startedAt: null,
  controlId: null,
  sosId: null,
  sosAt: null,
  authority: null,
  error: null,
};

interface SosRun {
  id: string;
  /** Résolue quand le SOS est dans la file. */
  created: Promise<unknown>;
  /** Résolue quand l'audio disponible y est aussi. */
  done: Promise<string>;
  /** Défini dès que la boucle audio a été confiée à la file. */
  queued?: Promise<unknown>;
  unsubscribe?: () => void;
}

interface Session {
  controlId: string;
  rec: LoopRecorder;
  /** Coupes demandées à l'enregistreur, une à la fois. */
  cuts: Promise<void>;
  sos: SosRun | null;
  ending: Promise<{ sosId: string | null }> | null;
}

let state: VigilanceState = initial;
let session: Session | null = null;
let knownUid: string | undefined;
const listeners = new Set<() => void>();

function setState(patch: Partial<VigilanceState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

const loadUploader = () => import("./uploader");

function kickUploads() {
  if (!firebaseConfigured) return;
  loadUploader()
    .then((m) => {
      m.installQueueTriggers();
      return m.processQueue();
    })
    .catch((e) => reportError(e, "uploader"));
}

/** Connexion anonyme anticipée : le SOS partira plus vite. */
function warmUpAuth() {
  if (!firebaseConfigured || !navigator.onLine) return;
  import("@/lib/session")
    .then((s) => s.ensureUser())
    .then((user) => {
      knownUid = user.uid;
    })
    .catch(() => undefined);
}

export async function startVigilance(authority: AuthorityKey | null = null) {
  if (state.phase !== "idle") return;
  const controlId = randomId(12);
  setState({ ...initial, phase: "starting", controlId, authority });
  const rec = new LoopRecorder();
  rec.onState((s) => setState({ recorderState: s }));
  try {
    await rec.start();
  } catch (err) {
    rec.stop();
    setState({ ...initial, error: err });
    throw err;
  }
  session = { controlId, rec, cuts: Promise.resolve(), sos: null, ending: null };
  const startedAt = rec.startedAt;
  setState({ phase: "recording", startedAt, recorderState: rec.state });
  addControl({ id: controlId, startedAt, authority }).catch((e) => reportError(e, "history"));
  warmUpAuth();
}

export function setAuthority(authority: AuthorityKey | null) {
  setState({ authority });
  if (state.controlId) updateControl(state.controlId, { authority });
}

function updateControl(id: string, patch: Parameters<typeof patchControl>[1]) {
  patchControl(id, patch).catch((e) => reportError(e, "history"));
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

/** Met un segment en file ; il part dès qu'il est prêt. */
const queueSegment = (sosId: string, seg: Segment) =>
  enqueueSegments(sosId, [seg]).then(kickUploads, (e) => reportError(e, "queue segment"));

/** Confie la boucle audio à la file, puis chaque nouveau segment. Une seule fois par SOS. */
function handOff(s: Session, run: SosRun): Promise<unknown> {
  if (run.queued) return run.queued;
  // Copie et abonnement dans la même tâche : aucun segment perdu ni ajouté deux fois.
  const segments = s.rec.snapshot();
  run.unsubscribe = s.rec.onSegment((seg) => void queueSegment(run.id, seg));
  run.queued = Promise.all(segments.map((seg) => queueSegment(run.id, seg)));
  return run.queued;
}

/** Fige les 5 dernières minutes, crée le SOS et passe en envoi direct. */
export async function triggerSos(profile: UserProfile | null): Promise<string> {
  const s = session;
  if (!s || s.ending) throw new Error("Aucun contrôle en cours");
  if (s.sos) return s.sos.done;
  if (!firebaseConfigured) {
    throw Object.assign(new Error("not configured"), { name: "FirebaseNotConfiguredError" });
  }

  setState({ phase: "sending" });
  navigator.vibrate?.([80, 60, 200]);

  const sosId = randomId(20);
  const sosAt = Date.now();
  // Lecture locale et immédiate : le SOS n'attend ni le réseau ni le profil.
  const driver = resolveDriverInfo(readDriverInfo(), profile, knownUid);
  const created = createPendingSos({
    sosId,
    controlId: s.controlId,
    createdAtClient: sosAt,
    ville: villeForSos(driver),
    authority: state.authority,
    driverNom: profile?.nom,
    driverTelephone: driver.telephone,
    plaque: profile?.plaque,
    position: null,
    positionStatus: "geolocation" in navigator ? "pending" : "unavailable",
  });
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

  updateControl(s.controlId, { sosId: run.id });
  // Le contrôle a pu être terminé entre-temps : ne pas revenir à « live ».
  if (session === s && !s.ending) setState({ phase: "live", sosId: run.id, sosAt });
  capturePosition(run.id);
  kickUploads();

  await cut;
  await handOff(s, run);
  return run.id;
}

/** Termine le contrôle. Sans SOS, la boucle audio est effacée. */
export function endVigilance(): Promise<{ sosId: string | null }> {
  const s = session;
  if (!s) {
    setState(initial);
    return Promise.resolve({ sosId: null });
  }
  return (s.ending ??= finish(s));
}

async function finish(s: Session): Promise<{ sosId: string | null }> {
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
  try {
    s.rec.stop();
  } catch (err) {
    reportError(err, "recorder stop");
  }
  if (sosId) {
    await markLiveEnded(sosId);
    kickUploads();
  }
  updateControl(s.controlId, { endedAt: Date.now() });
  if (session === s) {
    session = null;
    setState(initial);
  }
  return { sosId };
}

export function resumeUploadsOnBoot() {
  kickUploads();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useVigilance(): VigilanceState {
  return useSyncExternalStore(subscribe, () => state, () => state);
}
