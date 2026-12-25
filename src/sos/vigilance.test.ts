import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { verifyChain } from "@/audio/hash";
import { freshPhone } from "@/test/app";
import { stubBrowser } from "@/test/browser";
import { advance, gate, settle, START, until, useFakeClock } from "@/test/clock";
import { resetBackend, type Backend } from "@/test/firebase";

vi.mock("firebase/firestore", async () => (await import("@/test/firebase")).firestoreModule);
vi.mock("firebase/storage", async () => (await import("@/test/firebase")).storageModule);
vi.mock("@/lib/firebase", async () => (await import("@/test/firebase")).firebaseLibModule);
vi.mock("@/lib/session", async () => (await import("@/test/firebase")).sessionModule);
vi.mock("@/lib/config", () => ({ firebaseConfigured: true }));
// useVigilance() lit l'état courant sans rendu React.
vi.mock("react", () => ({ useSyncExternalStore: <T>(_subscribe: unknown, get: () => T) => get() }));

type Vigilance = typeof import("./vigilance");
type Queue = typeof import("@/audio/queue");

let browser: ReturnType<typeof stubBrowser>;
let server: Backend;
let vigilance: Vigilance;
let queue: Queue;

beforeEach(async () => {
  freshPhone();
  useFakeClock();
  browser = stubBrowser();
  server = resetBackend();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vigilance = await import("./vigilance");
  // Chargé d'avance : sinon l'import différé de vigilance.ts peut se terminer après la fin du test.
  await import("./uploader");
  queue = await import("@/audio/queue");
});

afterEach(async () => {
  await settle(); // laisse finir les envois lancés sans être attendus
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const state = () => vigilance.useVigilance();

async function record(segments: number) {
  for (let i = 0; i < segments; i++) await advance(30_000);
}

const sent = (sosId: string, chunks: number) =>
  until(() => server.chunks(sosId).length === chunks, `${chunks} segments envoyés`, 2000);

const serverAudio = (sosId: string) =>
  Promise.all(server.chunks(sosId).map((c) => server.files.get(c.storagePath)!.blob.text()));

describe("contrôle sans SOS", () => {
  it("démarre sans profil", async () => {
    await vigilance.startVigilance();
    expect(state()).toMatchObject({ phase: "recording", recorderState: "recording", startedAt: START });
  });

  it("à la fin : rien n'est envoyé ni mis en file, le micro est coupé", async () => {
    await vigilance.startVigilance();
    await record(3);
    await expect(vigilance.endVigilance()).resolves.toEqual({ sosId: null });
    await advance(60_000);
    expect(state().phase).toBe("idle");
    expect(server.log).toEqual([]);
    expect(await queue.listPendingSos()).toEqual([]);
    expect(await queue.listPendingChunks()).toEqual([]);
    expect(browser.media.streams[0].track.readyState).toBe("ended");
  });

  it("micro refusé : retour à l'état initial avec l'erreur, nouvel essai possible", async () => {
    browser.media.userMediaError = "NotAllowedError";
    await expect(vigilance.startVigilance()).rejects.toMatchObject({ name: "NotAllowedError" });
    expect(state()).toMatchObject({ phase: "idle", startedAt: null, error: { name: "NotAllowedError" } });
    browser.media.userMediaError = null;
    await vigilance.startVigilance();
    expect(state().phase).toBe("recording");
  });

  it("refuse un SOS sans contrôle en cours", async () => {
    await expect(vigilance.triggerSos(null)).rejects.toThrow("Aucun contrôle en cours");
  });
});

describe("SOS", () => {
  it("sans profil : envoie les 10 derniers segments, chaîne continue", async () => {
    await vigilance.startVigilance();
    await record(12);
    const sosId = await vigilance.triggerSos(null);
    // 9 segments terminés + celui coupé à l'instant du SOS.
    await sent(sosId, 10);
    expect(server.sos(sosId)).toMatchObject({
      ville: "",
      driverNom: "",
      driverTelephone: "",
      plaque: "",
      position: null,
    });
    expect(await serverAudio(sosId)).toEqual(Array.from({ length: 10 }, (_, i) => `segment-${i + 4}`));
    expect(verifyChain(server.chunks(sosId))).toEqual([]);
    expect(state()).toMatchObject({ phase: "live", sosId });
  });

  it("après le SOS, chaque segment rejoint la chaîne ; la fin envoie le dernier morceau", async () => {
    await vigilance.startVigilance();
    const sosId = await vigilance.triggerSos(null);
    await sent(sosId, 1);
    await record(1);
    await sent(sosId, 2);
    await advance(5_000);
    await vigilance.endVigilance();
    await sent(sosId, 3);
    await until(async () => (await queue.listPendingSos()).length === 0, "file vidée");
    expect(verifyChain(server.chunks(sosId))).toEqual([]);
    expect(server.sos(sosId)).toHaveProperty("liveEndedAt");
    expect(state().phase).toBe("idle");
  });

  it("un second appui renvoie le même SOS", async () => {
    await vigilance.startVigilance();
    const first = await vigilance.triggerSos(null);
    await expect(vigilance.triggerSos(null)).resolves.toBe(first);
    await sent(first, 1);
  });

  it("hors ligne : gardé sur le téléphone, puis envoyé au retour du réseau", async () => {
    browser.goOffline();
    await vigilance.startVigilance();
    const sosId = await vigilance.triggerSos(null);
    await settle();
    expect(server.log).toEqual([]);
    expect(await queue.queueStatus(sosId)).toStrictEqual({
      known: true,
      synced: false,
      total: 1,
      pending: 1,
      ville: "",
      positionStatus: "denied",
      positionSynced: false,
      confirmedAt: undefined,
    });
    browser.goOnline();
    await sent(sosId, 1);
  });

  it("GPS refusé : le SOS part sans position", async () => {
    browser.geo.behaviour = "denied";
    await vigilance.startVigilance();
    const sosId = await vigilance.triggerSos(null);
    await sent(sosId, 1);
    expect(server.sos(sosId)).toMatchObject({ position: null });
  });

  it("GPS accordé : la position est jointe au dossier", async () => {
    browser.geo.behaviour = { lat: 4.05, lng: 9.7, accuracy: 12.4 };
    await vigilance.startVigilance();
    const sosId = await vigilance.triggerSos(null);
    await until(() => !!server.sos(sosId)?.position, "position jointe");
    expect(server.sos(sosId)).toMatchObject({ position: { latitude: 4.05 }, positionAccuracy: 12 });
  });
});

describe("X6 : le SOS ne doit dépendre ni du délai ni de la réussite de l'audio", () => {
  it("X6 : créé sans attendre la coupure du segment (jusqu'à 3 s)", async () => {
    await vigilance.startVigilance();
    browser.media.stopBehaviour = "silent";
    const pending = vigilance.triggerSos(null);
    await settle();
    const createdBeforeTimeout = await queue.listPendingSos(); // temps simulé toujours à 0 s
    await advance(3_000);
    await pending; // contrôle du montage : le SOS finit par être créé
    expect(createdBeforeTimeout).toHaveLength(1);
  });

  it("X6 : part même si l'arrêt de l'enregistreur lève une erreur", async () => {
    await vigilance.startVigilance();
    browser.media.stopBehaviour = "throws";
    const sosId = await vigilance.triggerSos(null);
    await until(() => !!server.sos(sosId), "SOS envoyé");
  });

  it("X6 : part même si l'audio est illisible au moment de la mise en file", async () => {
    await vigilance.startVigilance();
    vi.spyOn(Blob.prototype, "arrayBuffer").mockRejectedValue(new Error("lecture impossible"));
    const sosId = await vigilance.triggerSos(null);
    await until(() => !!server.sos(sosId), "SOS envoyé");
  });
});

describe("hors liste X : fin du contrôle pendant la préparation du SOS", () => {
  it("A2 : l'état ne repasse pas à « live » alors que le micro est coupé", async () => {
    await vigilance.startVigilance();
    const barrier = gate();
    const read = Blob.prototype.arrayBuffer;
    let hashing = false;
    vi.spyOn(Blob.prototype, "arrayBuffer").mockImplementation(async function (this: Blob) {
      hashing = true;
      await barrier.wait;
      return read.call(this);
    });
    const pending = vigilance.triggerSos(null);
    await until(() => hashing, "hachage en cours");
    await vigilance.endVigilance();
    expect(state().phase).toBe("idle");
    barrier.open();
    await pending;
    expect(browser.media.streams[0].track.readyState).toBe("ended");
    expect(state().phase).toBe("idle");
  });
});

describe("arrêt du contrôle à chaque étape du déclenchement", () => {
  async function expectClosed(sosId: string) {
    await until(async () => (await queue.listPendingSos()).length === 0, "file vidée", 3000);
    expect(server.sos(sosId)).toHaveProperty("liveEndedAt");
    expect(verifyChain(server.chunks(sosId))).toEqual([]);
    expect(state()).toMatchObject({ phase: "idle", sosId: null });
    expect(browser.media.streams[0].track.readyState).toBe("ended");
  }

  it("pendant la création du SOS", async () => {
    await vigilance.startVigilance();
    await record(2);
    const trigger = vigilance.triggerSos(null);
    const end = vigilance.endVigilance();
    const sosId = await trigger;
    await expect(end).resolves.toEqual({ sosId });
    await until(() => !!server.sos(sosId)?.liveEndedAt, "fin du direct", 3000);
    await expectClosed(sosId);
    // Les deux segments terminés et celui en cours à l'appui.
    expect((await serverAudio(sosId)).slice(0, 3)).toEqual(["segment-1", "segment-2", "segment-3"]);
  });

  it("pendant la coupe de l'audio", async () => {
    await vigilance.startVigilance();
    await record(2);
    browser.media.stopBehaviour = "silent";
    const trigger = vigilance.triggerSos(null);
    await settle();
    const end = vigilance.endVigilance();
    await advance(3_000);
    await advance(3_000);
    const sosId = await trigger;
    await end;
    await until(() => !!server.sos(sosId)?.liveEndedAt, "fin du direct", 3000);
    await expectClosed(sosId);
    expect(await serverAudio(sosId)).toEqual(["segment-1", "segment-2"]);
  });

  it("pendant la mise en file (A2) : aucun segment perdu", async () => {
    await vigilance.startVigilance();
    await record(2);
    const barrier = gate();
    const read = Blob.prototype.arrayBuffer;
    let hashing = false;
    vi.spyOn(Blob.prototype, "arrayBuffer").mockImplementation(async function (this: Blob) {
      hashing = true;
      await barrier.wait;
      return read.call(this);
    });
    const trigger = vigilance.triggerSos(null);
    await until(() => hashing, "hachage en cours");
    await vigilance.endVigilance();
    barrier.open();
    const sosId = await trigger;
    await until(() => !!server.sos(sosId)?.liveEndedAt, "fin du direct", 3000);
    await expectClosed(sosId);
    expect(await serverAudio(sosId)).toEqual(["segment-1", "segment-2", "segment-3", "segment-4"]);
  });
});

describe("stockage en panne", () => {
  it("le SOS et l'audio partent depuis la mémoire", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
      throw new DOMException("plein", "QuotaExceededError");
    });
    await vigilance.startVigilance();
    await record(2);
    const sosId = await vigilance.triggerSos(null);
    await sent(sosId, 3);
    expect(verifyChain(server.chunks(sosId))).toEqual([]);
  });
});

describe("ville, numéro et position", () => {
  const trigger = async (profile: Parameters<Vigilance["triggerSos"]>[0]) => {
    await vigilance.startVigilance();
    const sosId = await vigilance.triggerSos(profile);
    await until(() => !!server.sos(sosId), "SOS envoyé");
    return sosId;
  };

  it("« Douala » non confirmé part sans ville", async () => {
    const sosId = await trigger({ ville: "Douala", telephone: "699000000" });
    expect(server.sos(sosId)).toMatchObject({ ville: "", driverTelephone: "699000000" });
  });

  it("ville confirmée conservée", async () => {
    const sosId = await trigger({ ville: "Douala", villeConfirmee: "Douala" });
    expect(server.sos(sosId)).toMatchObject({ ville: "Douala" });
  });

  it("saisie locale non synchronisée prioritaire", async () => {
    const info = await import("@/lib/driverInfo");
    info.saveDriverInfo({ telephone: "677111111", ville: "Kribi" });
    const sosId = await trigger({ ville: "Yaoundé", telephone: "699000000" });
    expect(server.sos(sosId)).toMatchObject({ ville: "Kribi", driverTelephone: "677111111" });
  });

  it("position en recherche, puis heure d'acquittement connue", async () => {
    browser.geo.behaviour = "pending";
    const sosId = await trigger(null);
    await until(async () => (await queue.queueStatus(sosId)).synced, "acquitté");
    expect(await queue.queueStatus(sosId)).toMatchObject({
      known: true,
      positionStatus: "pending",
      positionSynced: false,
      confirmedAt: START,
    });
  });
});
