import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { verifyChain } from "@/audio/hash";
import { freshPhone, reloadApp } from "@/test/app";
import { fakeLocks, stubBrowser } from "@/test/browser";
import { advance, gate, settle, START, until, useFakeClock } from "@/test/clock";
import { resetBackend, type Backend } from "@/test/server";

vi.mock("@/lib/api", async () => (await import("@/test/server")).apiModule);
vi.mock("@/lib/session", async () => (await import("@/test/server")).sessionModule);
vi.mock("@/lib/config", () => ({ serverConfigured: true }));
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
  Promise.all(server.chunks(sosId).map((c) => c.blob.text()));

describe("contrôle sans SOS", () => {
  it("démarre sans profil", async () => {
    await vigilance.startVigilance();
    expect(state()).toMatchObject({ phase: "recording", recorderState: "recording", startedAt: START });
  });

  it("à la fin : rien n'est envoyé ni mis en file, le micro est coupé", async () => {
    await vigilance.startVigilance();
    await record(3);
    await expect(vigilance.endVigilance()).resolves.toEqual({ sosId: null, erased: true });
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
    await settle(); // l'horloge simulée ne doit pas avancer pendant une écriture IndexedDB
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
    await expect(end).resolves.toEqual({ sosId, erased: true });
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

// ---------- Récupération après un rechargement ----------
describe("contrôle interrompu", () => {
  type Buffer = typeof import("@/audio/controlBuffer");
  let buffer: Buffer;
  let locks: ReturnType<typeof fakeLocks>;

  async function load() {
    vigilance = await import("./vigilance");
    await import("./uploader");
    queue = await import("@/audio/queue");
    buffer = await import("@/audio/controlBuffer");
  }

  beforeEach(async () => {
    locks = fakeLocks();
    Object.assign(browser.navigator, { locks });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await load();
  });

  /** La page disparaît : mémoire, minuteries et verrous sont perdus, IndexedDB reste. */
  async function reload() {
    await settle();
    // `clearAllTimers` remet aussi l'horloge simulée à la date réelle.
    const now = Date.now();
    reloadApp();
    vi.setSystemTime(now);
    locks.held.clear();
    vi.restoreAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await load();
  }

  async function reopen() {
    await reload();
    await vigilance.recoverControlOnBoot();
    await settle();
  }

  async function fragment(text: string) {
    await advance(5_000);
    browser.media.recorders.at(-1)!.emit(text);
    await settle();
  }

  /** Deux segments terminés et 5 s du troisième, puis la page disparaît. */
  async function interrupted() {
    await vigilance.startVigilance("POLICE");
    await record(2);
    await fragment("frag");
    return state().controlId!;
  }
  const AUDIO = ["segment-1", "segment-2", "frag"];

  /** Bloque le hachage à partir du n-ième segment : la page sera perdue à cet endroit. */
  function blockHashing(from = 1) {
    const barrier = gate();
    const read = Blob.prototype.arrayBuffer;
    let calls = 0;
    vi.spyOn(Blob.prototype, "arrayBuffer").mockImplementation(async function (this: Blob) {
      if (++calls >= from) await barrier.wait;
      return read.call(this);
    });
    return { reached: () => until(() => calls >= from, "hachage bloqué") };
  }

  const marks = (sosId: string) =>
    server.chunks(sosId).map((c) => (c as { interruptedAfter?: string }).interruptedAfter ?? null);

  async function expectAudio(sosId: string, audio: string[]) {
    await sent(sosId, audio.length);
    await settle();
    expect(await serverAudio(sosId)).toEqual(audio);
    expect(verifyChain(server.chunks(sosId))).toEqual([]);
  }

  it("est proposé à l'ouverture avec sa durée et l'heure du dernier son, sans rien faire d'autre", async () => {
    const controlId = await interrupted();
    await reopen();
    expect(state()).toMatchObject({
      phase: "recovered",
      controlId,
      sosId: null,
      recovered: { controlId, sosId: null, durationMs: 65_000, lastSoundAt: START + 65_000, authority: "POLICE" },
    });
    await advance(10 * 60_000);
    expect(state().phase).toBe("recovered");
    expect(browser.media.streams).toHaveLength(1); // jamais de reprise automatique
    expect(server.log).toEqual([]);
  });

  it("« Reprendre » : la numérotation continue et la coupure est marquée", async () => {
    await interrupted();
    await reopen();
    await vigilance.resumeVigilance();
    expect(state()).toMatchObject({ phase: "recording", startedAt: START, recovered: null });
    expect(browser.media.streams).toHaveLength(2);
    await record(1);
    const sosId = await vigilance.triggerSos(null);
    await expectAudio(sosId, [...AUDIO, "segment-3", "segment-4"]);
    expect(marks(sosId)).toEqual([null, null, "reload", null, null]);
  });

  it("la mention de coupure survit à un second rechargement", async () => {
    await interrupted();
    await reopen();
    await vigilance.resumeVigilance();
    await record(1);
    await reopen();
    const sosId = await vigilance.triggerSos(null);
    await expectAudio(sosId, [...AUDIO, "segment-3"]);
    expect(marks(sosId)).toEqual([null, null, "reload", "reload"]);
  });

  it("micro refusé à la reprise : toujours proposé, et le SOS reste possible", async () => {
    await interrupted();
    await reopen();
    browser.media.userMediaError = "NotAllowedError";
    await expect(vigilance.resumeVigilance()).rejects.toMatchObject({ name: "NotAllowedError" });
    expect(state()).toMatchObject({ phase: "recovered", error: { name: "NotAllowedError" } });
    const sosId = await vigilance.triggerSos(null);
    await expectAudio(sosId, AUDIO);
  });

  it("SOS sans reprendre : envoi sans micro, puis reprise sans doublon", async () => {
    await interrupted();
    await reopen();
    const sosId = await vigilance.triggerSos(null);
    await expect(vigilance.triggerSos(null)).resolves.toBe(sosId);
    expect(state()).toMatchObject({ phase: "recovered", sosId: null, recovered: { sosId } });
    expect(browser.media.streams).toHaveLength(1);
    await expectAudio(sosId, AUDIO);
    expect(marks(sosId)).toEqual([null, null, "reload"]);

    await vigilance.resumeVigilance();
    expect(state()).toMatchObject({ phase: "live", sosId });
    await record(1);
    await expectAudio(sosId, [...AUDIO, "segment-3"]);
    await vigilance.endVigilance();
    await until(() => !!server.sos(sosId)?.liveEndedAt, "fin du direct", 3000);
    await expectAudio(sosId, [...AUDIO, "segment-3", "segment-4"]);
  });

  it("SOS appuyé pendant la demande du micro de la reprise : ni refusé ni doublé", async () => {
    await interrupted();
    await reopen();
    const barrier = gate();
    const ask = browser.media.getUserMedia;
    browser.navigator.mediaDevices.getUserMedia = async () => {
      await barrier.wait;
      return ask();
    };
    const resumed = vigilance.resumeVigilance();
    await settle();
    const sosId = await vigilance.triggerSos(null);
    await until(() => !!server.sos(sosId), "SOS envoyé");
    barrier.open();
    await resumed;
    expect(state()).toMatchObject({ phase: "live", sosId });
    await record(1);
    await expectAudio(sosId, [...AUDIO, "segment-3"]);
  });

  it("audio illisible : le SOS part quand même", async () => {
    await interrupted();
    await reopen();
    vi.spyOn(Blob.prototype, "arrayBuffer").mockRejectedValue(new Error("illisible"));
    const sosId = await vigilance.triggerSos(null);
    await until(() => !!server.sos(sosId), "SOS envoyé");
  });

  it("relecture impossible : l'audio gardé en mémoire est joint", async () => {
    await interrupted();
    await reopen();
    const broken = vi.spyOn(IDBObjectStore.prototype, "getAllKeys").mockImplementationOnce(() => {
      throw new Error("disque");
    });
    const sosId = await vigilance.triggerSos(null);
    await expectAudio(sosId, AUDIO);
    broken.mockRestore();
  });

  describe("rechargement après un SOS", () => {
    /** Vérifie que tout part seul, sans micro, puis que « Terminer » clôt sans doublon. */
    async function expectResumedAlone(sosId: string, audio: string[]) {
      await reopen();
      await expectAudio(sosId, audio);
      expect(state()).toMatchObject({ phase: "recovered", recovered: { sosId } });
      expect(browser.media.streams).toHaveLength(1);
      await reopen();
      await expectAudio(sosId, audio);
      await expect(vigilance.endVigilance()).resolves.toEqual({ sosId, erased: true });
      await until(() => !!server.sos(sosId)?.liveEndedAt, "fin du direct", 3000);
      await expectAudio(sosId, audio);
      expect(state().phase).toBe("idle");
    }

    async function preparing() {
      await vigilance.startVigilance();
      await record(2);
      await fragment("frag");
    }

    it("pendant la coupe du segment en cours", async () => {
      await preparing();
      browser.media.stopBehaviour = "silent";
      void vigilance.triggerSos(null);
      await until(async () => (await queue.listPendingSos()).length === 1, "SOS en file");
      const [{ sosId }] = await queue.listPendingSos();
      await expectResumedAlone(sosId, AUDIO);
      expect(marks(sosId)).toEqual([null, null, "reload"]);
    });

    it.each([1, 2, 3])("pendant la mise en file du segment %i", async (n) => {
      await preparing();
      const block = blockHashing(n);
      void vigilance.triggerSos(null);
      await block.reached();
      await settle();
      const [{ sosId }] = await queue.listPendingSos();
      await expectResumedAlone(sosId, ["segment-1", "segment-2", "fragsegment-3"].map((a) => a));
    });

    it("après la mise en file, hors ligne, plus de 24 heures plus tard", async () => {
      browser.goOffline();
      await preparing();
      const sosId = await vigilance.triggerSos(null);
      await settle();
      await fragment("suite");
      await reload();
      vi.setSystemTime(START + 30 * 3_600_000);
      await vigilance.recoverControlOnBoot();
      await settle();
      expect(state()).toMatchObject({ phase: "recovered", recovered: { sosId } });
      browser.goOnline();
      await vigilance.resumeVigilance();
      await record(1);
      await expectAudio(sosId, ["segment-1", "segment-2", "fragsegment-3", "suite", "segment-4"]);
      expect(marks(sosId)[3]).toBe("reload");
    });

    it("pendant « Terminer », avant la fin de la mise en file : tout part, rien n'est proposé", async () => {
      await preparing();
      const block = blockHashing();
      void vigilance.triggerSos(null);
      await block.reached();
      await vigilance.endVigilance();
      const [{ sosId }] = await queue.listPendingSos();
      await reopen();
      await until(() => !!server.sos(sosId)?.liveEndedAt, "fin du direct", 3000);
      expect((await serverAudio(sosId)).slice(0, 3)).toEqual(["segment-1", "segment-2", "fragsegment-3"]);
      expect(verifyChain(server.chunks(sosId))).toEqual([]);
      expect(state().phase).toBe("idle");
      expect(await buffer.recoverControls()).toEqual([]);
    });
  });

  describe("effacement", () => {
    const nothingLeft = async () => {
      await reopen();
      expect(state().phase).toBe("idle");
      expect(await buffer.recoverControls()).toEqual([]);
    };

    it("fin sans SOS avec une écriture en cours", async () => {
      await vigilance.startVigilance();
      await record(2);
      await advance(5_000);
      browser.media.recorders.at(-1)!.emit("frag");
      await expect(vigilance.endVigilance()).resolves.toEqual({ sosId: null, erased: true });
      await nothingLeft();
    });

    it("« Terminer » sur un contrôle interrompu", async () => {
      await interrupted();
      await reopen();
      await expect(vigilance.endVigilance()).resolves.toEqual({ sosId: null, erased: true });
      expect(state().phase).toBe("idle");
      await nothingLeft();
    });

    it("échec : signalé, puis terminé à l'ouverture suivante", async () => {
      await vigilance.startVigilance();
      await record(1);
      vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementation(() => {
        throw new Error("disque");
      });
      await expect(vigilance.endVigilance()).resolves.toEqual({ sosId: null, erased: false });
      await nothingLeft();
    });

    it("sans SOS, l'audio n'est plus proposé après 24 heures, application ouverte", async () => {
      await interrupted();
      await reopen();
      vi.setSystemTime(START + 25 * 3_600_000);
      await advance(60_000);
      await until(() => state().phase === "idle", "audio expiré");
    });

    it("un nouveau contrôle n'efface pas l'ancien, proposé de nouveau ensuite", async () => {
      const first = await interrupted();
      await reopen();
      await vigilance.startVigilance();
      expect(state()).toMatchObject({ phase: "recording", recovered: null });
      await record(1);
      await vigilance.endVigilance();
      await until(() => state().phase === "recovered", "ancien proposé");
      expect(state().recovered).toMatchObject({ controlId: first, durationMs: 65_000 });
    });
  });

  describe("plusieurs onglets", () => {
    /** Second onglet : modules neufs, même base et mêmes verrous. */
    async function secondTab() {
      vi.resetModules();
      const tab = await import("./vigilance");
      await tab.recoverControlOnBoot();
      await settle();
      return tab;
    }

    it("un contrôle actif ailleurs n'est pas proposé, même après le nouvel essai", async () => {
      await interrupted();
      const tab = await secondTab();
      await advance(2_000);
      expect(tab.useVigilance().phase).toBe("idle");
      expect(state().phase).toBe("recording");
      expect(await buffer.readControl(state().controlId!)).not.toBeNull();
    });

    it("verrou encore tenu juste après un rechargement : nouvel essai après 1 s", async () => {
      const controlId = await interrupted();
      await reload();
      locks.held.add(`jasam-control:${controlId}`);
      await vigilance.recoverControlOnBoot();
      expect(state().phase).toBe("idle");
      locks.held.clear();
      await advance(1_000);
      await until(() => state().phase === "recovered", "proposé");
    });

    it("repris dans un onglet : l'autre ne reprend pas et n'efface rien", async () => {
      await interrupted();
      await reopen();
      const tab = await secondTab();
      expect(tab.useVigilance().phase).toBe("recovered");
      await vigilance.resumeVigilance();
      await expect(tab.endVigilance()).resolves.toEqual({ sosId: null, erased: false });
      expect(await buffer.readControl(state().controlId!)).not.toBeNull();
      await tab.resumeVigilance();
      await settle();
      expect(tab.useVigilance().phase).toBe("idle");
      expect(browser.media.streams).toHaveLength(2);
    });

    it("sans Web Locks : supposé actif pendant 20 s", async () => {
      await interrupted();
      Object.assign(browser.navigator, { locks: undefined });
      await reopen();
      expect(state().phase).toBe("idle");
      await advance(20_000);
      await until(() => state().phase === "recovered", "proposé");
    });
  });

  describe("stockage en panne", () => {
    it("quota plein : signalé, l'enregistrement et le SOS continuent", async () => {
      vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
        throw new DOMException("plein", "QuotaExceededError");
      });
      await vigilance.startVigilance();
      await record(1);
      expect(state()).toMatchObject({ phase: "recording", protection: "off" });
      const sosId = await vigilance.triggerSos(null);
      await expectAudio(sosId, ["segment-1", "segment-2"]);
      expect(state().protection).toBe("off");
    });

    it.each(["tuée pendant le contrôle", "tuée après « Terminer »"])("I1 : file impossible à écrire, hors ligne, application %s : aucun audio perdu", async (when) => {
      vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const put = IDBObjectStore.prototype.put;
      const broken = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, ...args) {
        if (this.transaction.db.name === "jasam-queue-chunks") throw new DOMException("plein", "QuotaExceededError");
        return put.apply(this, args);
      });
      browser.goOffline();
      await vigilance.startVigilance();
      await record(2);
      const sosId = await vigilance.triggerSos(null);
      await settle();
      if (when.includes("Terminer")) await vigilance.endVigilance();
      await advance(20_000);
      expect(server.log).toEqual([]);
      await reload(); // tuée hors ligne : ce qui n'était qu'en mémoire est perdu
      broken.mockRestore();
      browser.navigator.onLine = true; // sans événement : l'ancienne page ne doit rien envoyer
      await vigilance.recoverControlOnBoot();
      await until(() => server.chunks(sosId).length >= 3, "audio récupéré", 3000);
      expect((await serverAudio(sosId)).slice(0, 3)).toEqual(["segment-1", "segment-2", "segment-3"]);
      expect(verifyChain(server.chunks(sosId))).toEqual([]);
    });

    it("IndexedDB absent : démarrage, SOS et fin fonctionnent", async () => {
      vi.stubGlobal("indexedDB", undefined);
      vi.resetModules();
      await load();
      await vigilance.recoverControlOnBoot();
      await vigilance.startVigilance();
      await record(1);
      expect(state()).toMatchObject({ phase: "recording", protection: "off" });
      const sosId = await vigilance.triggerSos(null);
      await expectAudio(sosId, ["segment-1", "segment-2"]);
      await expect(vigilance.endVigilance()).resolves.toEqual({ sosId, erased: true });
    });
  });

  it("avertit avant fermeture seulement quand un enregistrement tourne", async () => {
    const warns = () => {
      const e = new Event("beforeunload", { cancelable: true });
      // Dans Node, `returnValue` n'est pas inscriptible comme sur BeforeUnloadEvent.
      Object.defineProperty(e, "returnValue", { writable: true, value: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };
    expect(warns()).toBe(false);
    await vigilance.startVigilance();
    expect(warns()).toBe(true);
    await vigilance.endVigilance();
    expect(warns()).toBe(false);
  });
});
