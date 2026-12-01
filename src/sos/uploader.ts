import { doc, getDoc, GeoPoint, serverTimestamp, setDoc, Timestamp, updateDoc } from "firebase/firestore";
import { getMetadata, ref, uploadBytes } from "firebase/storage";
import { fb } from "@/lib/firebase";
import { ensureUser } from "@/lib/session";
import { reportError } from "@/lib/errors";
import {
  chunkDocId,
  getPendingSos,
  listPendingChunks,
  listPendingSos,
  markChunkUploaded,
  patchSos,
  removeChunk,
  removeSos,
  storagePathFor,
  type PendingChunk,
  type PendingSos,
} from "@/audio/queue";

export { processQueue as flushUploads };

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

async function syncSosDoc(sos: PendingSos, uid: string) {
  const { db } = fb();
  const sosRef = doc(db, "sos_alerts", sos.sosId);
  try {
    await withTimeout(
      setDoc(sosRef, {
        driverId: uid,
        driverNom: sos.driverNom ?? "",
        driverTelephone: sos.driverTelephone ?? "",
        plaque: sos.plaque ?? "",
        ville: sos.ville,
        authority: sos.authority,
        status: "open",
        lawyerId: null,
        position: sos.position ? new GeoPoint(sos.position.lat, sos.position.lng) : null,
        positionAccuracy: sos.position?.accuracy ?? null,
        createdAt: serverTimestamp(),
        clientCreatedAt: Timestamp.fromMillis(sos.createdAtClient),
      }),
      20_000,
    );
  } catch (err) {
    // Une tentative précédente a peut-être déjà réussi : le document existe alors déjà.
    if (!isDenied(err)) throw err;
    const snap = await getDoc(sosRef);
    if (!snap.exists() || snap.data().driverId !== uid) throw err;
  }
  await patchSos(sos.sosId, { synced: true, positionSynced: !!sos.position });
}

async function uploadChunk(c: PendingChunk) {
  const { db, storage } = fb();
  const path = storagePathFor(c.sosId, c.seq, c.mimeType);
  const fileRef = ref(storage, path);

  if (!c.uploaded) {
    try {
      await uploadBytes(fileRef, c.blob, {
        contentType: c.mimeType.split(";")[0] || "audio/webm",
        customMetadata: { sha256: c.sha256, seq: String(c.seq) },
      });
    } catch (err) {
      if (!isDenied(err)) throw err;
      const meta = await getMetadata(fileRef);
      if (meta.customMetadata?.sha256 !== c.sha256) throw err;
    }
    await markChunkUploaded(c);
  }

  const chunkRef = doc(db, "sos_alerts", c.sosId, "chunks", chunkDocId(c.seq));
  try {
    await withTimeout(
      setDoc(chunkRef, {
        seq: c.seq,
        storagePath: path,
        sha256: c.sha256,
        prevSha256: c.prevSha256,
        recordedAt: Timestamp.fromMillis(c.recordedAt),
        uploadedAt: serverTimestamp(),
        size: c.blob.size,
        mimeType: c.mimeType,
        durationMs: Math.round(c.durationMs),
      }),
      20_000,
    );
  } catch (err) {
    if (!isDenied(err)) throw err;
    const snap = await getDoc(chunkRef);
    if (!snap.exists() || snap.data().sha256 !== c.sha256) throw err;
  }
  await removeChunk(c);
}

let running: Promise<void> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let retryDelay = 5_000;

async function runOnce(): Promise<void> {
  if (!navigator.onLine) return;
  const pending = await listPendingSos();
  if (pending.length === 0) return;

  const user = await ensureUser();
  const { db } = fb();

  for (const listed of pending) {
    if (!listed.synced) await syncSosDoc(listed, user.uid);

    for (const chunk of await listPendingChunks(listed.sosId)) await uploadChunk(chunk);

    // État à jour : le GPS ou la fin du direct ont pu arriver pendant l'envoi.
    const sos = await getPendingSos(listed.sosId);
    if (!sos) continue;
    const sosRef = doc(db, "sos_alerts", sos.sosId);

    if (sos.position && !sos.positionSynced) {
      await updateDoc(sosRef, {
        position: new GeoPoint(sos.position.lat, sos.position.lng),
        positionAccuracy: sos.position.accuracy,
      });
      await patchSos(sos.sosId, { positionSynced: true });
    }

    if (sos.liveEnded) {
      if (!sos.liveEndSynced) {
        await updateDoc(sosRef, { liveEndedAt: serverTimestamp() });
        await patchSos(sos.sosId, { liveEndSynced: true });
      }
      const left = await listPendingChunks(sos.sosId);
      if (left.length === 0) await removeSos(sos.sosId);
    }
  }
}

/** Envoie tout ce qui attend. Sans danger à appeler souvent : une seule exécution à la fois. */
export function processQueue(): Promise<void> {
  if (running) return running;
  running = runOnce()
    .then(() => {
      retryDelay = 5_000;
    })
    .catch((err) => {
      reportError(err, "upload queue");
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => void processQueue(), retryDelay);
      retryDelay = Math.min(retryDelay * 2, 60_000);
    })
    .finally(() => {
      running = null;
    });
  return running;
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
