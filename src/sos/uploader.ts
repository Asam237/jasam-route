import { errorCode, request } from "@/lib/api";
import { ensureUser } from "@/lib/session";
import { reportError } from "@/lib/errors";
import {
  confirmPosition,
  confirmSos,
  getPendingSos,
  isAppending,
  listPendingChunks,
  listPendingSos,
  patchSos,
  removeChunk,
  removeSosIfDone,
  type PendingChunk,
  type PendingSos,
} from "@/audio/queue";
import { extensionFor } from "@/audio/recorder";
import { bindPhone, listPhones, readPhone, removePhone, rejectPhone } from "./phoneOutbox";

export { processQueue as flushUploads };

/*
 * Deux boucles indépendantes : les documents (SOS, position), une par SOS pour qu'aucun n'attende
 * un autre ; l'audio (segments, fin du direct), un élément à la fois, SOS le plus récent d'abord.
 *
 * Aucune opération réseau n'est attendue sans limite. Une opération abandonnée peut aboutir plus tard :
 * rien n'est marqué envoyé sans acquittement, et la reprise reconnaît ce qui existe déjà.
 */
const WRITE_TIMEOUT_MS = 20_000;
const AUTH_TIMEOUT_MS = 20_000;
/** Doublé à chaque nouvel essai d'un même fichier, pour les réseaux très lents. */
const UPLOAD_TIMEOUT_MS = 60_000;
const UPLOAD_TIMEOUT_MAX_MS = 240_000;

/** Une attente trop longue coupe la requête : elle ne garde pas le réseau pour elle. */
function withTimeout<T>(op: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T> {
  const abort = new AbortController();
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      abort.abort();
      reject(Object.assign(new Error("timeout"), { code: "timeout" }));
    }, ms);
    op(abort.signal).then(
      (v) => (clearTimeout(t), resolve(v)),
      (e) => (clearTimeout(t), reject(e)),
    );
  });
}

type SosPatch = { position: PendingSos["position"] } | { driverTelephone: string } | { liveEnded: true };
const patchOnServer = (sosId: string, json: SosPatch) =>
  withTimeout((signal) => request("PATCH", `sos/${sosId}`, { json, signal, timeoutMs: WRITE_TIMEOUT_MS }), WRITE_TIMEOUT_MS);

const currentUser = () => withTimeout(ensureUser, AUTH_TIMEOUT_MS);

/** Coupe aux longueurs admises par le serveur (worker/src/sos.ts). */
function clip(value: string | undefined, max: number): string {
  return String(value ?? "")
    .slice(0, max)
    .replace(/[\uD800-\uDBFF]$/, "");
}

const newestFirst = (list: PendingSos[]) => [...list].sort((a, b) => b.createdAtClient - a.createdAtClient);

interface Created {
  position: { latitude: number; longitude: number } | null;
  positionAccuracy: number | null;
}

/** Rejouable : si une tentative précédente a abouti, le serveur rend le dossier existant. */
async function syncSosDoc(sos: PendingSos): Promise<void> {
  const { uid } = await currentUser();
  // Jamais attendu : la mémoire du téléphone ne retarde pas le SOS.
  if (!sos.uid) void patchSos(sos.sosId, { uid }).catch((e) => reportError(e, "upload queue"));
  const json = {
    driverNom: clip(sos.driverNom, 80),
    driverTelephone: clip(sos.driverTelephone, 20),
    plaque: clip(sos.plaque, 16),
    ville: clip(sos.ville, 40),
    authority: sos.authority,
    position: sos.position,
    clientCreatedAt: sos.createdAtClient,
  };
  const { position: p, positionAccuracy } = await withTimeout(
    (signal) => request<Created>("PUT", `sos/${sos.sosId}`, { json, signal, timeoutMs: WRITE_TIMEOUT_MS }),
    WRITE_TIMEOUT_MS,
  );
  // Le dossier déjà reçu ne contient pas forcément la position connue depuis.
  await confirmSos(sos.sosId, p && { lat: p.latitude, lng: p.longitude, accuracy: positionAccuracy ?? 0 }, uid);
  void bindPhone(sos.sosId, uid);
}

const uploadAttempts = new Map<string, number>();

/** Audio et fiche partent ensemble. Un segment déjà reçu est reconnu par le serveur à son empreinte. */
async function uploadChunk(c: PendingChunk) {
  const path = `sos/${c.sosId}/chunks/${c.seq}`;
  const attempt = uploadAttempts.get(path) ?? 0;
  uploadAttempts.set(path, attempt + 1);
  const meta = {
    sha256: c.sha256,
    prevSha256: c.prevSha256,
    recordedAt: Math.round(c.recordedAt),
    durationMs: Math.round(c.durationMs),
    mimeType: c.mimeType || "audio/webm",
    ext: extensionFor(c.mimeType),
    ...(c.interruptedAfter ? { interruptedAfter: c.interruptedAfter } : {}),
  };
  const ms = Math.min(UPLOAD_TIMEOUT_MS * 2 ** attempt, UPLOAD_TIMEOUT_MAX_MS);
  await withTimeout(
    (signal) =>
      request("PUT", path, {
        body: c.blob,
        headers: { "Content-Type": "application/octet-stream", "X-Segment": JSON.stringify(meta) },
        signal,
        timeoutMs: ms,
      }),
    ms,
  );
  uploadAttempts.delete(path);
  await removeChunk(c);
}

// ---------- Boucles ----------
/** Une seule exécution à la fois ; une demande reçue pendant l'exécution la fait repartir (rien n'est oublié). */
class Loop {
  current: Promise<void> | null = null;
  private again = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private delay = 5_000;

  /** `pass` renvoie false si quelque chose reste à réessayer. */
  constructor(private readonly pass: () => Promise<boolean>) {}

  request(): Promise<void> {
    this.again = true;
    this.current ??= this.drain();
    return this.current;
  }

  private async drain() {
    let ok = true;
    while (this.again) {
      this.again = false;
      try {
        ok = await this.pass();
      } catch (err) {
        reportError(err, "upload queue");
        ok = false;
      }
    }
    this.current = null;
    if (ok) {
      clearTimeout(this.timer);
      this.timer = undefined;
      this.delay = 5_000;
    } else if (this.timer === undefined) {
      this.timer = setTimeout(() => {
        this.timer = undefined;
        void this.request();
      }, this.delay);
      this.delay = Math.min(this.delay * 2, 60_000);
    }
  }
}

/** SOS puis position. */
async function sendSos(sosId: string) {
  let sos = await getPendingSos(sosId);
  if (!sos) return;

  if (!sos.synced) {
    try {
      await syncSosDoc(sos);
    } catch (err) {
      // Session fermée ailleurs : le SOS part aussitôt sous un nouveau compte.
      if (errorCode(err) !== "unauthenticated") throw err;
      await syncSosDoc(sos);
    }
    void audioLoop.request(); // l'audio ne pouvait pas partir avant le document
  }

  // État à jour : le GPS a pu arriver pendant la création.
  sos = await getPendingSos(sosId);
  if (!sos) return;
  if (sos.synced && sos.position && !sos.positionSynced) {
    await currentUser();
    await patchOnServer(sosId, { position: sos.position });
    await confirmPosition(sosId, sos.position);
  }
  await removeSosIfDone(sosId);
}

/** Numéro ajouté ou corrigé après le SOS. Un refus du serveur le met en échec : pas de nouvel essai. */
async function sendPhone(sosId: string) {
  const entry = await readPhone(sosId);
  if (entry?.state !== "pending") return;
  const sos = await getPendingSos(sosId);
  if (sos && !sos.synced) return;

  const user = await currentUser();
  // Autre compte connecté : le numéro attend le retour du compte du SOS.
  const owner = sos?.uid ?? entry.uid;
  if (owner && owner !== user.uid) return;

  try {
    await patchOnServer(sosId, { driverTelephone: entry.telephone });
  } catch (err) {
    const code = errorCode(err) ?? "";
    if (!["failed-precondition", "permission-denied", "invalid-argument"].includes(code)) throw err;
    reportError(err, "upload queue");
    await rejectPhone(entry, code === "failed-precondition" ? "closed" : "refused");
    return;
  }
  await removePhone(entry);
}

/** Position et numéro sont indépendants : l'échec de l'un n'empêche pas l'autre. */
async function documentsPass(sosId: string): Promise<boolean> {
  if (!navigator.onLine) return true;
  let failure: { error: unknown } | undefined;
  try {
    await sendSos(sosId);
  } catch (error) {
    failure = { error };
  }
  await sendPhone(sosId);
  if (failure) throw failure.error;
  return true;
}

async function audioPass(): Promise<boolean> {
  const failed = new Set<string>();
  const handled = new Set<string>();
  while (navigator.onLine) {
    // Relu à chaque tour : un SOS plus récent ou un nouveau segment passe devant.
    const list = newestFirst((await listPendingSos()).filter((s) => s.synced && !failed.has(s.sosId)));
    const chunks = (await listPendingChunks()).filter((c) => !handled.has(`${c.sosId}:${c.seq}`));
    const ending = list.find(
      (s) =>
        s.liveEnded &&
        !s.liveEndSynced &&
        !handled.has(s.sosId) &&
        !isAppending(s.sosId) &&
        !s.unsaved?.length && // la copie de secours va encore rendre des segments
        !chunks.some((c) => c.sosId === s.sosId),
    );
    const next = list.map((s) => chunks.find((c) => c.sosId === s.sosId)).find((c) => c !== undefined);
    const sosId = ending?.sosId ?? next?.sosId;
    if (!sosId) break;

    try {
      await currentUser();
      if (ending) {
        await patchOnServer(sosId, { liveEnded: true });
        await patchSos(sosId, { liveEndSynced: true });
        handled.add(sosId);
      } else if (next) {
        await uploadChunk(next);
        handled.add(`${next.sosId}:${next.seq}`);
      }
    } catch (err) {
      reportError(err, "upload queue");
      failed.add(sosId); // les autres SOS continuent
    }
  }
  for (const s of await listPendingSos()) await removeSosIfDone(s.sosId);
  return failed.size === 0;
}

const audioLoop = new Loop(audioPass);
const documentLoops = new Map<string, Loop>();

function documentsFor(sosId: string): Loop {
  let loop = documentLoops.get(sosId);
  if (!loop) documentLoops.set(sosId, (loop = new Loop(() => documentsPass(sosId))));
  return loop;
}

async function dispatch() {
  if (!navigator.onLine) return;
  const pending = await listPendingSos();
  const runs = newestFirst(pending).map((s) => documentsFor(s.sosId).request());
  if (pending.length > 0) runs.push(audioLoop.request());
  // Lus après le départ des SOS, qui ne les attendent pas.
  const known = new Set(pending.map((s) => s.sosId));
  for (const p of await listPhones()) {
    if (p.state === "pending" && !known.has(p.sosId)) runs.push(documentsFor(p.sosId).request());
  }
  await Promise.all(runs);
  if (pending.length > 0) await audioLoop.current; // relancé par un SOS tout juste créé
}

/** Envoie tout ce qui attend. Sans danger à appeler souvent. */
export function processQueue(): Promise<void> {
  return dispatch().catch((err) => reportError(err, "upload queue"));
}

let installed = false;
export function installQueueTriggers() {
  if (installed) return;
  installed = true;
  window.addEventListener("online", () => void processQueue());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void processQueue();
  });
  void processQueue();
}
