import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sha256Hex, verifyChain } from "@/audio/hash";
import type { Segment } from "@/audio/recorder";
import { freshPhone, reloadApp } from "@/test/app";
import { stubBrowser } from "@/test/browser";
import { advance, gate, settle, START, until, useFakeClock } from "@/test/clock";
import { firebaseError, resetBackend, type Backend, type Op } from "@/test/firebase";

vi.mock("firebase/firestore", async () => (await import("@/test/firebase")).firestoreModule);
vi.mock("firebase/storage", async () => (await import("@/test/firebase")).storageModule);
vi.mock("@/lib/firebase", async () => (await import("@/test/firebase")).firebaseLibModule);
vi.mock("@/lib/session", async () => (await import("@/test/firebase")).sessionModule);

type Queue = typeof import("@/audio/queue");
type Uploader = typeof import("./uploader");

let browser: ReturnType<typeof stubBrowser>;
let server: Backend;
let queue: Queue;
let uploader: Uploader;

async function load() {
  queue = await import("@/audio/queue");
  uploader = await import("./uploader");
}

beforeEach(async () => {
  freshPhone();
  useFakeClock();
  browser = stubBrowser();
  server = resetBackend();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  await load();
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const segment = (text: string, i = 0): Segment => ({
  blob: new Blob([text], { type: "audio/webm" }),
  startedAt: START + i * 30_000,
  durationMs: 30_000,
  mimeType: "audio/webm",
});

async function queueSos(sosId: string, texts: string[] = []) {
  await queue.createPendingSos({ sosId, createdAtClient: START, ville: "Douala", authority: null, position: null });
  await queue.enqueueSegments(sosId, texts.map((t, i) => segment(t, i)));
}

async function expectIntactOnServer(sosId: string, texts: string[]) {
  const chunks = server.chunks(sosId);
  expect(chunks.map((c) => c.seq)).toEqual(texts.map((_, i) => i));
  const files = chunks.map((c) => server.files.get(c.storagePath)!);
  expect(await Promise.all(files.map((f) => f.blob.text()))).toEqual(texts);
  const recomputed = new Map(await Promise.all(files.map(async (f, i) => [i, await sha256Hex(f.blob)] as const)));
  expect(verifyChain(chunks, recomputed)).toEqual([]);
}

/** Bloque les opérations visées jusqu'à l'ouverture de la barrière. */
function block(match: (op: Op, path: string) => boolean) {
  const barrier = gate();
  let reached = false;
  server.before = async (op, path) => {
    if (!match(op, path)) return;
    reached = true;
    await barrier.wait;
  };
  return { open: barrier.open, reached: () => until(() => reached, "opération bloquée atteinte") };
}

describe("envoi", () => {
  it("envoie un SOS sans profil avec sa chaîne, puis vide la file audio", async () => {
    await queueSos("s1", ["a", "b"]);
    await uploader.processQueue();
    expect(server.sos("s1")).toMatchObject({
      driverId: "driver-1",
      driverNom: "",
      driverTelephone: "",
      plaque: "",
      status: "open",
      position: null,
    });
    await expectIntactOnServer("s1", ["a", "b"]);
    expect(await queue.listPendingChunks()).toEqual([]);
    expect(await queue.getPendingSos("s1")).toMatchObject({ synced: true });
  });

  it("n'envoie rien hors ligne, puis tout au retour du réseau", async () => {
    browser.goOffline();
    uploader.installQueueTriggers();
    await queueSos("s1", ["a"]);
    await uploader.processQueue();
    expect(server.log).toEqual([]);
    browser.goOnline();
    await until(() => server.chunks("s1").length === 1, "segment envoyé");
    await expectIntactOnServer("s1", ["a"]);
  });

  it("reprend seul 5 s après une coupure en cours d'envoi, sans doublon", async () => {
    await queueSos("s1", ["a", "b", "c"]);
    server.before = (op, path) => {
      if (op === "uploadBytes" && path.endsWith("00001.webm")) throw firebaseError("storage/retry-limit-exceeded");
    };
    await uploader.processQueue();
    expect(server.chunks("s1")).toHaveLength(1);
    expect(await queue.listPendingChunks("s1")).toHaveLength(2);
    server.before = () => undefined;
    await advance(5_000);
    await until(() => server.chunks("s1").length === 3, "reprise");
    await expectIntactOnServer("s1", ["a", "b", "c"]);
    expect(server.count("uploadBytes audio/s1/00000")).toBe(1);
  });

  it.each<[Op, string]>([
    ["setDoc", "sos_alerts/s1"],
    ["uploadBytes", "audio/s1/00000.webm"],
    ["setDoc", "sos_alerts/s1/chunks/00000"],
  ])("réponse perdue après %s %s : la reprise ne crée pas de doublon", async (lostOp, lostPath) => {
    await queueSos("s1", ["a"]);
    let lost = false;
    server.after = (op, path) => {
      if (op === lostOp && path === lostPath) {
        lost = true;
        server.after = () => undefined;
        throw firebaseError("unavailable");
      }
    };
    await uploader.processQueue();
    expect(lost).toBe(true);
    await uploader.processQueue();
    await expectIntactOnServer("s1", ["a"]);
    expect(server.files.size).toBe(1);
    expect(await queue.listPendingChunks()).toEqual([]);
  });

  it("reprend après un rechargement au milieu d'un envoi", async () => {
    await queueSos("s1", ["a", "b"]);
    const stuck = block((op, path) => op === "uploadBytes" && path.endsWith("00001.webm"));
    void uploader.processQueue();
    await stuck.reached();
    server.before = () => undefined;
    reloadApp();
    await load();
    await uploader.processQueue();
    await expectIntactOnServer("s1", ["a", "b"]);
    expect(server.count("uploadBytes audio/s1/00000")).toBe(1);
  });

  it("joint la position, signale la fin du direct puis retire le SOS de la file", async () => {
    await queueSos("s1", ["a"]);
    await queue.setPendingPosition("s1", { lat: 4.05, lng: 9.7, accuracy: 12 });
    await queue.markLiveEnded("s1");
    await uploader.processQueue();
    expect(server.sos("s1")).toMatchObject({
      position: { latitude: 4.05, longitude: 9.7 },
      positionAccuracy: 12,
      liveEndedAt: "SERVER_TIMESTAMP",
    });
    expect(await queue.listPendingSos()).toEqual([]);
  });

  it("abandonne la création du SOS après 20 s sans réponse, puis réessaie", async () => {
    await queueSos("s1");
    const stuck = block((op) => op === "setDoc");
    void uploader.processQueue();
    await stuck.reached();
    await advance(20_000);
    server.before = () => undefined;
    await advance(5_000);
    await until(() => !!server.sos("s1"), "nouvel essai");
  });
});

describe("X2 : ce qui est ajouté pendant un envoi doit partir sans autre déclencheur", () => {
  async function addedDuringUpload(add: () => Promise<void>) {
    await queueSos("A", ["a"]);
    const stuck = block((op, path) => op === "uploadBytes" && path.startsWith("audio/A/00000"));
    const first = uploader.processQueue();
    await stuck.reached();
    await add();
    const second = uploader.processQueue();
    stuck.open();
    await Promise.all([first, second]);
    // Contrôle du montage : l'envoi bloqué s'est bien terminé.
    expect(server.chunks("A").length).toBeGreaterThanOrEqual(1);
  }

  it("X2 : un nouveau SOS", async () => {
    await addedDuringUpload(() => queueSos("B"));
    expect(server.sos("B")).toBeDefined();
  });

  it("X2 : un nouveau segment", async () => {
    await addedDuringUpload(() => queue.enqueueSegments("A", [segment("b", 1)]));
    expect(server.chunks("A")).toHaveLength(2);
  });
});

describe("X3 : un SOS refusé ne doit pas bloquer les autres", () => {
  it("X3 : ancien SOS d'un autre compte, le nouveau part quand même", async () => {
    await queueSos("A-ancien", ["a"]);
    server.before = (op) => {
      if (op === "uploadBytes") throw firebaseError("unavailable");
    };
    await uploader.processQueue();
    server.before = () => undefined;
    vi.clearAllTimers();
    server.uid = "driver-2"; // connexion à un autre compte : l'ancien segment sera toujours refusé
    await queueSos("B-nouveau");
    await uploader.processQueue();
    // Contrôle du montage : l'ancien segment a bien été retenté et refusé.
    expect(server.count("getMetadata audio/A-ancien/")).toBeGreaterThanOrEqual(1);
    expect(server.sos("B-nouveau")).toBeDefined();
  });
});

describe("X4 : la position ne doit pas attendre l'audio", () => {
  it("X4 : position écrite alors que l'envoi d'un segment traîne", async () => {
    await queueSos("s1", ["a"]);
    const stuck = block((op) => op === "uploadBytes");
    const run = uploader.processQueue();
    await stuck.reached();
    await queue.setPendingPosition("s1", { lat: 4.05, lng: 9.7, accuracy: 12 });
    void uploader.processQueue();
    await settle();
    const whileAudioBlocked = server.sos("s1")?.position;
    stuck.open();
    await run;
    expect(whileAudioBlocked).toMatchObject({ latitude: 4.05 });
  });
});

describe("X5 : une entrée vide ne doit pas bloquer les envois", () => {
  it("X5 : après une position tardive, un nouveau SOS part", async () => {
    await queueSos("A-clos");
    await queue.removeSos("A-clos");
    await queue.setPendingPosition("A-clos", { lat: 4.05, lng: 9.7, accuracy: 12 });
    await queueSos("B-nouveau");
    await uploader.processQueue();
    expect(server.sos("B-nouveau")).toBeDefined();
  });
});

describe("hors liste X : écritures sans limite de durée", () => {
  it("A1 : une mise à jour de position sans réponse ne doit pas bloquer un nouveau SOS", async () => {
    await queueSos("A");
    await uploader.processQueue();
    await queue.setPendingPosition("A", { lat: 4.05, lng: 9.7, accuracy: 12 }); // GPS arrivé après la création
    // Firestore ne résout une écriture qu'à l'acquittement du serveur : réseau « connecté » mais muet.
    const stuck = block((op) => op === "updateDoc");
    void uploader.processQueue();
    await stuck.reached();
    await queueSos("B");
    void uploader.processQueue();
    // Par petits pas : une correction peut enchaîner plusieurs délais d'attente avec des accès à la base.
    for (let i = 0; i < 120 && !server.sos("B"); i++) await advance(5_000);
    expect(server.sos("B")).toBeDefined();
  });
});

describe("écriture abandonnée après délai qui aboutit plus tard", () => {
  it.each<[Op, string, number]>([
    ["setDoc", "sos_alerts/s1", 20_000],
    ["uploadBytes", "audio/s1/00000.webm", 60_000],
    ["setDoc", "sos_alerts/s1/chunks/00000", 20_000],
  ])("%s %s : ni doublon, ni perte", async (op, path, delay) => {
    await queueSos("s1", ["a"]);
    const stuck = block((o, p) => o === op && p === path);
    void uploader.processQueue();
    await stuck.reached();
    server.before = () => undefined;
    await advance(delay);
    // Rien n'est marqué envoyé ni supprimé sans acquittement.
    expect(await queue.listPendingChunks("s1")).toHaveLength(1);
    stuck.open();
    await settle();
    await advance(5_000);
    await until(async () => (await queue.listPendingChunks("s1")).length === 0, "reprise");
    await expectIntactOnServer("s1", ["a"]);
    expect(server.files.size).toBe(1);
    expect(await queue.getPendingSos("s1")).toMatchObject({ synced: true });
  });

  it("la position arrivée après la tentative abandonnée n'est pas marquée envoyée à tort", async () => {
    await queueSos("s1");
    const stuck = block((o) => o === "setDoc");
    void uploader.processQueue();
    await stuck.reached();
    server.before = () => undefined;
    await advance(20_000);
    stuck.open(); // le premier document, sans position, arrive sur le serveur
    await settle();
    await queue.setPendingPosition("s1", { lat: 4.05, lng: 9.7, accuracy: 12 });
    await advance(5_000);
    await until(() => !!server.sos("s1")?.position, "position envoyée");
    expect((await queue.queueStatus("s1")).positionSynced).toBe(true);
  });

  it("mise à jour de position abandonnée : réécrite sans effet de bord", async () => {
    await queueSos("s1");
    await uploader.processQueue();
    await queue.setPendingPosition("s1", { lat: 4.05, lng: 9.7, accuracy: 12 });
    const stuck = block((o) => o === "updateDoc");
    void uploader.processQueue();
    await stuck.reached();
    server.before = () => undefined;
    await advance(20_000);
    expect((await queue.queueStatus("s1")).positionSynced).toBe(false);
    stuck.open();
    await advance(5_000);
    await until(async () => !!(await queue.queueStatus("s1")).positionSynced, "position confirmée");
  });
});

describe("priorité et limites", () => {
  it("un fichier qui n'aboutit jamais ne bloque pas le SOS suivant", async () => {
    await queueSos("A", ["a"]);
    const stuck = block((o, p) => o === "uploadBytes" && p.startsWith("audio/A/"));
    void uploader.processQueue();
    await stuck.reached();
    await queueSos("B", ["b"]);
    void uploader.processQueue();
    await until(() => !!server.sos("B"), "document du nouveau SOS, sans attendre l'audio");
    for (let i = 0; i < 24 && server.chunks("B").length === 0; i++) await advance(5_000);
    await expectIntactOnServer("B", ["b"]);
    expect(await queue.listPendingChunks("A")).toHaveLength(1);
  });

  it("envoie le SOS le plus récent d'abord", async () => {
    for (const [id, at] of [["ancien", START], ["recent", START + 60_000]] as const) {
      await queue.createPendingSos({ sosId: id, createdAtClient: at, ville: "", authority: null, position: null });
      await queue.enqueueSegments(id, [segment(id)]);
    }
    // Les deux documents sont d'abord confirmés, audio refusé : la priorité porte sur les SOS confirmés.
    server.before = (op) => {
      if (op === "uploadBytes") throw firebaseError("unavailable");
    };
    await uploader.processQueue();
    expect([server.sos("ancien"), server.sos("recent")].every(Boolean)).toBe(true);
    server.before = () => undefined;
    server.log.length = 0;
    await uploader.processQueue();
    const order = server.log.filter((l) => l.startsWith("uploadBytes"));
    expect(order).toEqual(["uploadBytes audio/recent/00000.webm", "uploadBytes audio/ancien/00000.webm"]);
  });

  it("X10 : coupe les champs aux longueurs des règles", async () => {
    await queue.createPendingSos({
      sosId: "s1",
      createdAtClient: START,
      ville: "v".repeat(60),
      authority: null,
      driverNom: "n".repeat(100),
      driverTelephone: "1".repeat(30),
      plaque: "p".repeat(30),
      position: null,
    });
    await uploader.processQueue();
    expect(server.sos("s1")).toMatchObject({
      ville: "v".repeat(40),
      driverNom: "n".repeat(80),
      driverTelephone: "1".repeat(20),
      plaque: "p".repeat(16),
    });
  });

  it("envoie une file écrite par l'ancienne version, malgré une entrée vide", async () => {
    const { createStore, set } = await import("idb-keyval");
    const sosStore = createStore("jasam-queue-sos", "sos");
    const chunkStore = createStore("jasam-queue-chunks", "chunks");
    const blob = new Blob(["a"], { type: "audio/webm" });
    await set("A-vide", undefined, sosStore);
    await set(
      "s1",
      {
        sosId: "s1", createdAtClient: START, ville: "Douala", authority: null, position: null,
        synced: false, positionSynced: false, liveEnded: true, liveEndSynced: false, nextSeq: 1, lastHash: await sha256Hex(blob),
      },
      sosStore,
    );
    await set(
      "s1:00000",
      {
        sosId: "s1", seq: 0, blob, sha256: await sha256Hex(blob), prevSha256: null,
        recordedAt: START, durationMs: 30_000, mimeType: "audio/webm", uploaded: false,
      },
      chunkStore,
    );
    reloadApp();
    await load();
    await uploader.processQueue();
    await expectIntactOnServer("s1", ["a"]);
    expect(server.sos("s1")).toHaveProperty("liveEndedAt");
    expect(await queue.listPendingSos()).toEqual([]);
  });
});
