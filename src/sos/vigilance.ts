import { useSyncExternalStore } from "react";
import { LoopRecorder, type RecorderState } from "@/audio/recorder";
import { createPendingSos, enqueueSegments, markLiveEnded, setPendingPosition } from "@/audio/queue";
import { addControl, patchControl, randomId } from "@/lib/history";
import { firebaseConfigured } from "@/lib/config";
import { reportError } from "@/lib/errors";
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

let state: VigilanceState = initial;
let recorder: LoopRecorder | null = null;
let unsubSegments: (() => void) | null = null;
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
  recorder = rec;
  const startedAt = rec.startedAt;
  setState({ phase: "recording", startedAt, recorderState: rec.state });
  void addControl({ id: controlId, startedAt, authority });
  warmUpAuth();
}

export function setAuthority(authority: AuthorityKey | null) {
  setState({ authority });
  if (state.controlId) void patchControl(state.controlId, { authority });
}

function capturePosition(sosId: string) {
  if (!("geolocation" in navigator)) return;
  navigator.geolocation.getCurrentPosition(
    (pos) =>
      void setPendingPosition(sosId, {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: Math.round(pos.coords.accuracy),
      }).then(kickUploads),
    () => undefined, // GPS refusé ou indisponible : le SOS part quand même
    { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
  );
}

/** Fige les 5 dernières minutes, crée le SOS et passe en envoi direct. */
export async function triggerSos(profile: UserProfile | null): Promise<string> {
  if (!recorder || (state.phase !== "recording" && state.phase !== "live")) {
    throw new Error("Aucun contrôle en cours");
  }
  if (state.sosId) return state.sosId;
  if (!firebaseConfigured) {
    throw Object.assign(new Error("not configured"), { name: "FirebaseNotConfiguredError" });
  }

  setState({ phase: "sending" });
  navigator.vibrate?.([80, 60, 200]);

  const rec = recorder;
  const sosId = randomId(20);
  const sosAt = Date.now();
  try {
    await rec.cut(); // récupère l'audio des dernières secondes
    const segments = rec.snapshot();
    await createPendingSos({
      sosId,
      createdAtClient: sosAt,
      ville: profile?.ville || "Douala",
      authority: state.authority,
      driverNom: profile?.nom,
      driverTelephone: profile?.telephone,
      plaque: profile?.plaque,
      position: null,
    });
    await enqueueSegments(sosId, segments);
  } catch (err) {
    reportError(err, "trigger sos");
    setState({ phase: "recording" });
    throw err;
  }

  // Chaque nouveau segment part dès qu'il est prêt.
  unsubSegments = rec.onSegment((seg) => {
    void enqueueSegments(sosId, [seg]).then(kickUploads);
  });

  if (state.controlId) void patchControl(state.controlId, { sosId });
  setState({ phase: "live", sosId, sosAt });
  capturePosition(sosId);
  kickUploads();
  return sosId;
}

/** Termine le contrôle. Sans SOS, la boucle audio est effacée. */
export async function endVigilance(): Promise<{ sosId: string | null }> {
  const { sosId, controlId } = state;
  if (recorder) {
    if (sosId) await recorder.cut(); // dernier morceau envoyé via onSegment
    unsubSegments?.();
    unsubSegments = null;
    recorder.stop();
    recorder = null;
  }
  if (sosId) {
    await markLiveEnded(sosId);
    kickUploads();
  }
  if (controlId) void patchControl(controlId, { endedAt: Date.now() });
  setState(initial);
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
