import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { freshPhone, reloadApp } from "@/test/app";
import { stubBrowser } from "@/test/browser";
import { advance, gate, settle, START, until, useFakeClock } from "@/test/clock";
import { firebaseError, resetBackend, type Backend } from "@/test/firebase";

vi.mock("firebase/firestore", async () => (await import("@/test/firebase")).firestoreModule);
vi.mock("firebase/storage", async () => (await import("@/test/firebase")).storageModule);
vi.mock("@/lib/firebase", async () => (await import("@/test/firebase")).firebaseLibModule);
vi.mock("@/lib/session", async () => (await import("@/test/firebase")).sessionModule);

let browser: ReturnType<typeof stubBrowser>;
let server: Backend;
let queue: typeof import("@/audio/queue");
let uploader: typeof import("./uploader");
let outbox: typeof import("./phoneOutbox");

async function load() {
  queue = await import("@/audio/queue");
  outbox = await import("./phoneOutbox");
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

const queueSos = (sosId: string) =>
  queue.createPendingSos({ sosId, createdAtClient: START, ville: "", authority: null, position: null });
/** SOS envoyé, direct terminé : il n'est plus dans la file. */
async function sentSos(sosId: string) {
  await queueSos(sosId);
  await queue.markLiveEnded(sosId);
  await uploader.processQueue();
  server.log.length = 0; // la fin du direct est aussi un updateDoc
}
const phoneOnServer = (id: string) => server.sos(id)?.driverTelephone;
const phoneWrites = () => server.count("updateDoc sos_alerts/s1");

describe("numéro ajouté après le SOS", () => {
  it("hors ligne avant l'envoi du SOS : part après le SOS, au retour du réseau", async () => {
    browser.goOffline();
    uploader.installQueueTriggers();
    await queueSos("s1");
    expect(await outbox.queuePhone("s1", "6 99 00 00 00", "driver-1")).toBe("queued");
    await settle();
    expect(server.log).toEqual([]);
    reloadApp();
    await load();
    uploader.installQueueTriggers();
    browser.goOnline();
    await until(() => phoneOnServer("s1") === "+237699000000", "numéro envoyé");
    expect(server.log[0]).toBe("setDoc sos_alerts/s1");
    await until(async () => (await outbox.readPhone("s1")) === null, "entrée retirée");
  });

  it("SOS déjà sorti de la file : le numéro est envoyé, puis corrigé", async () => {
    await sentSos("s1");
    expect(await queue.getPendingSos("s1")).toBeUndefined();
    await outbox.queuePhone("s1", "699000000", "driver-1");
    await until(() => phoneOnServer("s1") === "+237699000000", "numéro envoyé");
    await outbox.queuePhone("s1", "677000000", "driver-1");
    await until(() => phoneOnServer("s1") === "+237677000000", "numéro corrigé");
  });

  it("refuse une saisie que la règle refuserait, sans rien mettre en attente", async () => {
    await sentSos("s1");
    expect(await outbox.queuePhone("s1", "+1234567", "driver-1")).toBe("invalid");
    expect(await outbox.listPhones()).toEqual([]);
  });

  it("dossier clos : échec définitif, aucun nouvel essai ; une nouvelle saisie réessaie", async () => {
    await sentSos("s1");
    server.docs.set("sos_alerts/s1", { ...server.sos("s1")!, status: "closed" });
    await outbox.queuePhone("s1", "699000000", "driver-1");
    await until(async () => (await outbox.readPhone("s1"))?.state === "failed", "échec");
    expect((await outbox.readPhone("s1"))?.reason).toBe("closed");
    const writes = phoneWrites();
    await advance(300_000);
    await uploader.processQueue();
    expect(phoneWrites()).toBe(writes);
    await outbox.queuePhone("s1", "677000000", "driver-1");
    await until(() => phoneWrites() === writes + 1, "nouvel essai");
  });

  it("panne réseau : reste en attente et réessaie seul", async () => {
    await sentSos("s1");
    server.before = (op) => {
      if (op === "updateDoc") throw firebaseError("unavailable");
    };
    await outbox.queuePhone("s1", "699000000", "driver-1");
    await until(() => phoneWrites() === 1, "premier essai");
    await settle();
    expect((await outbox.readPhone("s1"))?.state).toBe("pending");
    server.before = () => undefined;
    await advance(5_000);
    await until(() => phoneOnServer("s1") === "+237699000000", "reprise");
  });

  it("une correction faite pendant l'envoi n'est pas perdue", async () => {
    await sentSos("s1");
    const barrier = gate();
    server.before = (op) => (op === "updateDoc" ? barrier.wait : undefined);
    await outbox.queuePhone("s1", "699000000", "driver-1");
    await until(() => phoneWrites() === 1, "envoi en cours");
    await outbox.queuePhone("s1", "677000000", "driver-1");
    server.before = () => undefined;
    barrier.open();
    await until(() => phoneOnServer("s1") === "+237677000000", "correction envoyée");
  });

  it("autre compte connecté : attend, sans échec, le retour du compte du SOS", async () => {
    await sentSos("s1");
    server.uid = "autre";
    await outbox.queuePhone("s1", "699000000", "driver-1");
    await uploader.processQueue();
    expect(phoneWrites()).toBe(0);
    expect((await outbox.readPhone("s1"))?.state).toBe("pending");
    server.uid = "driver-1";
    await uploader.processQueue();
    expect(phoneOnServer("s1")).toBe("+237699000000");
  });

  it("un numéro refusé n'empêche ni le SOS suivant ni la position", async () => {
    await sentSos("s1");
    server.docs.set("sos_alerts/s1", { ...server.sos("s1")!, status: "closed" });
    await outbox.queuePhone("s1", "699000000", "driver-1");
    await queueSos("s2");
    await queue.setPendingPosition("s2", { lat: 4, lng: 9, accuracy: 10 });
    await uploader.processQueue();
    expect(server.sos("s2")).toHaveProperty("position.latitude", 4);
  });
});

describe("changement de compte avec un SOS en file (S7)", () => {
  const segment = (text: string) => ({
    blob: new Blob([text], { type: "audio/webm" }),
    startedAt: START,
    durationMs: 30_000,
    mimeType: "audio/webm",
  });

  it("session d'un avocat révoquée : rien n'est perdu, le SOS non parti part, le reste part à la reconnexion", async () => {
    server.uid = "avocat";
    await queueSos("envoye");
    await queue.enqueueSegments("envoye", [segment("a"), segment("b")]);
    server.before = (op) => {
      if (op === "uploadBytes") throw firebaseError("unavailable");
    };
    await uploader.processQueue();
    expect(await queue.getPendingSos("envoye")).toMatchObject({ synced: true, uid: "avocat" });

    // Session fermée : ensureUser crée un compte anonyme.
    server.before = () => undefined;
    server.uid = "anonyme";
    await queueSos("nouveau");
    await uploader.processQueue();
    await advance(600_000);
    expect(server.sos("nouveau")).toMatchObject({ driverId: "anonyme" });
    expect(await queue.listPendingChunks("envoye")).toHaveLength(2);
    expect(await queue.getPendingSos("envoye")).toMatchObject({ uid: "avocat" });

    server.uid = "avocat";
    await uploader.processQueue();
    expect(server.chunks("envoye")).toHaveLength(2);
    expect(await queue.listPendingChunks()).toEqual([]);
  });

  it("SOS arrivé au serveur sans accusé reçu : garde le compte d'origine, envoyé à la reconnexion", async () => {
    server.uid = "avocat";
    await queueSos("s1");
    await queue.enqueueSegments("s1", [segment("a")]);
    server.after = () => {
      server.after = () => undefined;
      throw firebaseError("unavailable");
    };
    await uploader.processQueue();
    server.uid = "anonyme";
    await uploader.processQueue();
    expect(await queue.getPendingSos("s1")).toMatchObject({ synced: false, uid: "avocat" });
    server.uid = "avocat";
    await uploader.processQueue();
    expect(server.chunks("s1")).toHaveLength(1);
  });
});
