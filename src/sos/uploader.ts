import { doc, getDoc, GeoPoint, serverTimestamp, setDoc, Timestamp, updateDoc } from "firebase/firestore";
import { getMetadata, ref, uploadBytes } from "firebase/storage";
import { fb } from "@/lib/firebase";
import { ensureUser } from "@/lib/session";
import { reportError } from "@/lib/errors";
import {
  chunkDocId,
  confirmPosition,
  confirmSos,
  getPendingSos,
  isAppending,
  listPendingChunks,
  listPendingSos,
  markChunkUploaded,
  patchSos,
  removeChunk,
  removeSosIfDone,
  storagePathFor,
  type PendingChunk,
  type PendingSos,
} from "@/audio/queue";
import { bindPhone, listPhones, readPhone, removePhone, rejectPhone } from "./phoneOutbox";

export { processQueue as flushUploads };

/*
 * Deux boucles indépendantes : les documents (SOS, position), une par SOS pour qu'aucun n'attende
 * un autre ; l'audio (fichiers, segments, fin du direct), un élément à la fois, SOS le plus récent d'abord.
 *
 * Aucune opération réseau n'est attendue sans limite. Une opération abandonnée peut aboutir plus tard :
 * rien n'est marqué envoyé sans acquittement, et la reprise reconnaît ce qui existe déjà.
 */
const WRITE_TIMEOUT_MS = 20_000;
const READ_TIMEOUT_MS = 15_000;
const AUTH_TIMEOUT_MS = 20_000;
/** Doublé à chaque nouvel essai d'un même fichier, pour les réseaux très lents. */
const UPLOAD_TIMEOUT_MS = 60_000;
const UPLOAD_TIMEOUT_MAX_MS = 240_000;

const isDenied = (e: unknown) => {
  const code = (e as { code?: string })?.code;
  return code === "permission-denied" || code === "storage/unauthorized";
};

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(Object.assign(new Error("timeout"), { code: "timeout" })), ms);
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e) => (clearTimeout(t), reject(e)),
    );
  });
}

const currentUser = () => withTimeout(ensureUser(), AUTH_TIMEOUT_MS);

/** Coupe aux longueurs de firestore.rules : un champ trop long ferait refuser tout le SOS. */
function clip(value: string | undefined, max: number): string {
  return String(value ?? "")
    .slice(0, max)
    .replace(/[\uD800-\uDBFF]$/, "");
}

const newestFirst = (list: PendingSos[]) => [...list].sort((a, b) => b.createdAtClient - a.createdAtClient);

async function syncSosDoc(sos: PendingSos, uid: string) {
  const { db } = fb();
  const sosRef = doc(db, "sos_alerts", sos.sosId);
  let onServer = sos.position;
  // Jamais attendu : la mémoire du téléphone ne retarde pas le SOS.
  if (!sos.uid) void patchSos(sos.sosId, { uid }).catch((e) => reportError(e, "upload queue"));
  try {
    await withTimeout(
      setDoc(sosRef, {
        driverId: uid,
        driverNom: clip(sos.driverNom, 80),
        driverTelephone: clip(sos.driverTelephone, 20),
        plaque: clip(sos.plaque, 16),
        ville: clip(sos.ville, 40),
        authority: sos.authority,
        status: "open",
        lawyerId: null,
        position: sos.position ? new GeoPoint(sos.position.lat, sos.position.lng) : null,
        positionAccuracy: sos.position?.accuracy ?? null,
        createdAt: serverTimestamp(),
        clientCreatedAt: Timestamp.fromMillis(sos.createdAtClient),
      }),
      WRITE_TIMEOUT_MS,
    );
  } catch (err) {
    // Une tentative précédente a peut-être déjà réussi : le document existe alors déjà.
    if (!isDenied(err)) throw err;
    const snap = await withTimeout(getDoc(sosRef), READ_TIMEOUT_MS);
    if (!snap.exists() || snap.data().driverId !== uid || snap.metadata?.hasPendingWrites) throw err;
    // Ce document-là ne contient pas forcément la position connue depuis.
    const p = snap.data().position;
    onServer = p ? { lat: p.latitude, lng: p.longitude, accuracy: snap.data().positionAccuracy } : null;
  }
  await confirmSos(sos.sosId, onServer, uid);
  void bindPhone(sos.sosId, uid);
}

const uploadAttempts = new Map<string, number>();

async function uploadChunk(c: PendingChunk) {
  const { db, storage } = fb();
  const path = storagePathFor(c.sosId, c.seq, c.mimeType);
  const fileRef = ref(storage, path);

  if (!c.uploaded) {
    const attempt = uploadAttempts.get(path) ?? 0;
    uploadAttempts.set(path, attempt + 1);
    try {
      await withTimeout(
        uploadBytes(fileRef, c.blob, {
          contentType: c.mimeType.split(";")[0] || "audio/webm",
          customMetadata: { sha256: c.sha256, seq: String(c.seq) },
        }),
        Math.min(UPLOAD_TIMEOUT_MS * 2 ** attempt, UPLOAD_TIMEOUT_MAX_MS),
      );
    } catch (err) {
      if (!isDenied(err)) throw err;
      const meta = await withTimeout(getMetadata(fileRef), READ_TIMEOUT_MS);
      if (meta.customMetadata?.sha256 !== c.sha256) throw err;
    }
    uploadAttempts.delete(path);
    await markChunkUploaded(c);
  }

  const chunkRef = doc(db, "sos_alerts", c.sosId, "chunks", chunkDocId(c.seq));
  const data = {
    seq: c.seq,
    storagePath: path,
    sha256: c.sha256,
    prevSha256: c.prevSha256,
    recordedAt: Timestamp.fromMillis(c.recordedAt),
    uploadedAt: serverTimestamp(),
    size: c.blob.size,
    mimeType: c.mimeType,
    durationMs: Math.round(c.durationMs),
  };
  const write = (extra: { interruptedAfter?: "reload" }) =>
    withTimeout(setDoc(chunkRef, { ...data, ...extra }), WRITE_TIMEOUT_MS);
  try {
    await write(c.interruptedAfter ? { interruptedAfter: c.interruptedAfter } : {});
  } catch (err) {
    if (!isDenied(err)) throw err;
    const snap = await withTimeout(getDoc(chunkRef), READ_TIMEOUT_MS);
    if (snap.exists()) {
      if (snap.data().sha256 !== c.sha256 || snap.metadata?.hasPendingWrites) throw err;
    } else {
      // Règles pas encore à jour : elles refusent la mention. La preuve passe avant elle.
      if (!c.interruptedAfter) throw err;
      await write({});
    }
  }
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
    const user = await currentUser();
    await syncSosDoc(sos, user.uid);
    void audioLoop.request(); // l'audio ne pouvait pas partir avant le document
  }

  // État à jour : le GPS a pu arriver pendant la création.
  sos = await getPendingSos(sosId);
  if (!sos) return;
  if (sos.synced && sos.position && !sos.positionSynced) {
    await currentUser();
    const { db } = fb();
    await withTimeout(
      updateDoc(doc(db, "sos_alerts", sosId), {
        position: new GeoPoint(sos.position.lat, sos.position.lng),
        positionAccuracy: sos.position.accuracy,
      }),
      WRITE_TIMEOUT_MS,
    );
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

  const sosRef = doc(fb().db, "sos_alerts", sosId);
  try {
    await withTimeout(updateDoc(sosRef, { driverTelephone: entry.telephone }), WRITE_TIMEOUT_MS);
  } catch (err) {
    if (!isDenied(err) && (err as { code?: string })?.code !== "not-found") throw err;
    reportError(err, "upload queue");
    let data: { status?: unknown } | undefined;
    try {
      data = (await withTimeout(getDoc(sosRef), READ_TIMEOUT_MS)).data();
    } catch (e) {
      if (!isDenied(e)) throw e;
    }
    await rejectPhone(entry, data?.status === "closed" ? "closed" : "refused");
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
        !chunks.some((c) => c.sosId === s.sosId),
    );
    const next = list.map((s) => chunks.find((c) => c.sosId === s.sosId)).find((c) => c !== undefined);
    const sosId = ending?.sosId ?? next?.sosId;
    if (!sosId) break;

    try {
      await currentUser();
      if (ending) {
        const { db } = fb();
        await withTimeout(updateDoc(doc(db, "sos_alerts", sosId), { liveEndedAt: serverTimestamp() }), WRITE_TIMEOUT_MS);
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
