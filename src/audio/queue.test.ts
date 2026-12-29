import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { freshPhone, reloadApp } from "@/test/app";
import { advance, START, until, useFakeClock } from "@/test/clock";
import { sha256Hex, verifyChain } from "./hash";
import type { Segment } from "./recorder";

type Queue = typeof import("./queue");

const load = (): Promise<Queue> => import("./queue");

const segment = (text: string, i = 0): Segment => ({
  blob: new Blob([text], { type: "audio/webm" }),
  startedAt: START + i * 30_000,
  durationMs: 30_000,
  mimeType: "audio/webm",
});

const newSos = (sosId: string) => ({
  sosId,
  createdAtClient: START,
  ville: "Douala",
  authority: null,
  position: null,
});

const position = { lat: 4.05, lng: 9.7, accuracy: 12 };

let queue: Queue;

beforeEach(async () => {
  freshPhone();
  queue = await load();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("file d'envoi : écriture et chaîne", () => {
  it("crée un SOS non synchronisé, sans profil", async () => {
    await queue.createPendingSos(newSos("s1"));
    const sos = await queue.getPendingSos("s1");
    expect(sos).toMatchObject({ synced: false, positionSynced: false, liveEnded: false, nextSeq: 0, lastHash: null });
    expect(sos).not.toHaveProperty("driverTelephone");
  });

  it("relit les Blob d'IndexedDB avec leur contenu et leur type", async () => {
    await queue.createPendingSos(newSos("s1"));
    await queue.enqueueSegments("s1", [segment("abc")]);
    const [chunk] = await queue.listPendingChunks("s1");
    expect(chunk.blob).toBeInstanceOf(Blob);
    expect(chunk.blob.type).toBe("audio/webm");
    expect(await chunk.blob.text()).toBe("abc");
    expect(chunk.sha256).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("chaîne les hash sur plusieurs ajouts, y compris simultanés", async () => {
    await queue.createPendingSos(newSos("s1"));
    await Promise.all([
      queue.enqueueSegments("s1", [segment("a"), segment("b", 1)]),
      queue.enqueueSegments("s1", [segment("c", 2)]),
      queue.enqueueSegments("s1", [segment("d", 3)]),
    ]);
    const chunks = await queue.listPendingChunks("s1");
    expect(chunks.map((c) => c.seq)).toEqual([0, 1, 2, 3]);
    expect(await Promise.all(chunks.map((c) => c.blob.text()))).toEqual(["a", "b", "c", "d"]);
    const recomputed = new Map(await Promise.all(chunks.map(async (c) => [c.seq, await sha256Hex(c.blob)] as const)));
    expect(verifyChain(chunks, recomputed)).toEqual([]);
    expect(await queue.getPendingSos("s1")).toMatchObject({ nextSeq: 4, lastHash: chunks[3].sha256 });
  });

  it("continue la chaîne après un rechargement", async () => {
    await queue.createPendingSos(newSos("s1"));
    await queue.enqueueSegments("s1", [segment("a")]);
    reloadApp();
    queue = await load();
    await queue.enqueueSegments("s1", [segment("b", 1)]);
    const chunks = await queue.listPendingChunks("s1");
    expect(chunks.map((c) => c.seq)).toEqual([0, 1]);
    expect(verifyChain(chunks)).toEqual([]);
  });

  it("refuse un segment pour un SOS inconnu, sans bloquer les écritures suivantes", async () => {
    await expect(queue.enqueueSegments("absent", [segment("a")])).rejects.toThrow("SOS inconnu");
    await queue.createPendingSos(newSos("s1"));
    expect(await queue.listPendingSos()).toHaveLength(1);
  });

  it("compte les segments restants puis retire le SOS", async () => {
    await queue.createPendingSos(newSos("s1"));
    await queue.enqueueSegments("s1", [segment("a"), segment("b", 1)]);
    const [first] = await queue.listPendingChunks("s1");
    await queue.removeChunk(first);
    expect(await queue.queueStatus("s1")).toStrictEqual({
      known: true,
      synced: false,
      total: 2,
      pending: 1,
      ville: "Douala",
      positionStatus: undefined,
      positionSynced: false,
      confirmedAt: undefined,
    });
    await queue.removeSos("s1");
    expect(await queue.listPendingSos()).toEqual([]);
  });
});

describe("X5 : une écriture tardive ne doit pas recréer un SOS supprimé", () => {
  const removed = async () => {
    await queue.createPendingSos(newSos("s1"));
    await queue.removeSos("s1");
    // Contrôle du montage : la file est bien vide avant l'écriture tardive.
    expect(await queue.listPendingSos()).toEqual([]);
  };

  it("X5 : position GPS reçue après la suppression", async () => {
    await removed();
    await queue.setPendingPosition("s1", position);
    expect(await queue.listPendingSos()).toEqual([]);
  });

  it("X5 : fin du direct après la suppression", async () => {
    await removed();
    await queue.markLiveEnded("s1");
    expect(await queue.listPendingSos()).toEqual([]);
  });

  it("X5 : patchSos après la suppression", async () => {
    await removed();
    await queue.patchSos("s1", { positionSynced: true });
    expect(await queue.listPendingSos()).toEqual([]);
  });
});

describe("X7 : arrêt de l'application au milieu d'une série de segments", () => {
  /** Le hachage du 3e segment ne se termine jamais : l'application est « tuée » à ce moment-là. */
  async function killedOnThirdSegment() {
    await queue.createPendingSos(newSos("s1"));
    const stuck = segment("c", 2);
    vi.spyOn(stuck.blob, "arrayBuffer").mockReturnValue(new Promise<ArrayBuffer>(() => undefined));
    void queue.enqueueSegments("s1", [segment("a"), segment("b", 1), stuck]);
    await until(async () => (await queue.listPendingChunks("s1")).length === 2, "2 segments écrits");
    reloadApp();
    queue = await load();
  }

  it("X7 : le segment suivant ne réutilise pas un numéro déjà pris", async () => {
    await killedOnThirdSegment();
    await queue.enqueueSegments("s1", [segment("d", 3)]);
    const chunks = await queue.listPendingChunks("s1");
    expect(await Promise.all(chunks.map((c) => c.blob.text()))).toEqual(["a", "b", "d"]);
    expect(chunks.map((c) => c.seq)).toEqual([0, 1, 2]);
    expect(verifyChain(chunks)).toEqual([]);
  });
});

describe("file écrite par l'ancienne version", () => {
  /** Écrit directement dans les bases, comme le faisait l'ancien code. */
  async function oldPhone() {
    const { createStore, set } = await import("idb-keyval");
    const sos = createStore("jasam-queue-sos", "sos");
    await set("vide", undefined, sos); // X5 : entrée laissée par l'ancienne version
    const state = { synced: false, positionSynced: false, liveEnded: false, liveEndSynced: false, nextSeq: 0, lastHash: null };
    await set("s1", { ...newSos("s1"), ...state }, sos);
    reloadApp();
    queue = await load();
  }

  it("ignore et supprime les entrées vides, garde les autres", async () => {
    await oldPhone();
    const { createStore, keys } = await import("idb-keyval");
    expect((await queue.listPendingSos()).map((s) => s.sosId)).toEqual(["s1"]);
    expect(await queue.queueStatus("vide")).toStrictEqual({ known: false, synced: false, total: 0, pending: 0 });
    expect(await keys(createStore("jasam-queue-sos", "sos"))).toEqual(["s1"]);
  });

  it("continue la chaîne d'un ancien SOS", async () => {
    await oldPhone();
    await queue.enqueueSegments("s1", [segment("a")]);
    expect(await queue.getPendingSos("s1")).toMatchObject({ nextSeq: 1 });
  });
});

describe("X9 : un SOS inconnu n'est jamais dit synchronisé", () => {
  it("known et synced sont faux", async () => {
    expect(await queue.queueStatus("absent")).toStrictEqual({ known: false, synced: false, total: 0, pending: 0 });
  });
});

describe("anti-doublon et champs ajoutés", () => {
  it("n'ajoute pas deux fois un segment de même numéro, même après rechargement", async () => {
    await queue.createPendingSos({ ...newSos("s1"), controlId: "c1" });
    await queue.enqueueSegments("s1", [{ ...segment("a"), idx: 0 }, { ...segment("b", 1), idx: 1 }]);
    reloadApp();
    queue = await load();
    await queue.enqueueSegments("s1", [{ ...segment("b", 1), idx: 1 }, { ...segment("c", 2), idx: 2 }]);
    const chunks = await queue.listPendingChunks("s1");
    expect(await Promise.all(chunks.map((c) => c.blob.text()))).toEqual(["a", "b", "c"]);
    expect(verifyChain(chunks)).toEqual([]);
    expect(await queue.getPendingSos("s1")).toMatchObject({ controlId: "c1", lastSrcIdx: 2 });
  });

  it("une position demandée avant un rechargement devient indisponible", async () => {
    await queue.createPendingSos({ ...newSos("s1"), positionStatus: "pending" });
    expect((await queue.queueStatus("s1")).positionStatus).toBe("pending");
    reloadApp();
    queue = await load();
    expect((await queue.queueStatus("s1")).positionStatus).toBe("unavailable");
  });

  it("un segment illisible n'empêche pas les suivants", async () => {
    await queue.createPendingSos(newSos("s1"));
    const bad = segment("x", 1);
    vi.spyOn(bad.blob, "arrayBuffer").mockRejectedValue(new Error("illisible"));
    await expect(queue.enqueueSegments("s1", [segment("a"), bad, segment("c", 2)])).rejects.toThrow("illisible");
    const chunks = await queue.listPendingChunks("s1");
    expect(await Promise.all(chunks.map((c) => c.blob.text()))).toEqual(["a", "c"]);
    expect(verifyChain(chunks)).toEqual([]);
  });
});

describe("stockage absent ou en panne : la file reste en mémoire", () => {
  async function fill() {
    await queue.createPendingSos(newSos("s1"));
    await queue.enqueueSegments("s1", [segment("a"), segment("b", 1)]);
    await queue.setPendingPosition("s1", position);
  }
  async function expectComplete() {
    const chunks = await queue.listPendingChunks("s1");
    expect(await Promise.all(chunks.map((c) => c.blob.text()))).toEqual(["a", "b"]);
    expect(verifyChain(chunks)).toEqual([]);
    expect(await queue.getPendingSos("s1")).toMatchObject({ nextSeq: 2, position });
  }

  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  it("IndexedDB absent", async () => {
    const real = globalThis.indexedDB;
    reloadApp();
    Reflect.deleteProperty(globalThis, "indexedDB");
    try {
      queue = await load();
      await fill();
      await expectComplete();
      for (const c of await queue.listPendingChunks("s1")) await queue.removeChunk(c);
      expect(await queue.listPendingChunks()).toEqual([]);
    } finally {
      globalThis.indexedDB = real;
    }
  });

  it("écritures refusées (quota)", async () => {
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
      throw new DOMException("plein", "QuotaExceededError");
    });
    await fill();
    await expectComplete();
  });

  it("I1 : un segment resté en mémoire reprend sa place dans la chaîne après un arrêt brutal", async () => {
    await queue.createPendingSos(newSos("s1"));
    const put = IDBObjectStore.prototype.put;
    const [a, b, c] = ["a", "b", "c"].map((t, idx) => ({ ...segment(t, idx), idx }));
    await queue.enqueueSegments("s1", [a]);
    const broken = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, ...args) {
      if (this.transaction.db.name === "jasam-queue-chunks") throw new DOMException("plein", "QuotaExceededError");
      return put.apply(this, args);
    });
    await queue.enqueueSegments("s1", [b]);
    broken.mockRestore();
    await queue.enqueueSegments("s1", [c]);
    const before = (await queue.listPendingChunks("s1")).map((x) => x.sha256);
    reloadApp();
    queue = await load();
    expect((await queue.listPendingChunks("s1")).map((x) => x.seq)).toEqual([0, 2]);
    await queue.enqueueSegments("s1", [a, b, c]);
    await queue.enqueueSegments("s1", [b]);
    const chunks = await queue.listPendingChunks("s1");
    expect(chunks.map((x) => x.sha256)).toEqual(before);
    expect(verifyChain(chunks)).toEqual([]);

    // Le SOS n'est retiré qu'une fois ce segment envoyé.
    await queue.patchSos("s1", { synced: true, liveEnded: true, liveEndSynced: true });
    await queue.removeChunk(chunks[0]);
    await queue.removeChunk(chunks[2]);
    await queue.removeSosIfDone("s1");
    expect(await queue.getPendingSos("s1")).toMatchObject({ unsaved: [{ seq: 1 }] });
    await queue.removeChunk(chunks[1]);
    await queue.removeSosIfDone("s1");
    expect(await queue.getPendingSos("s1")).toBeUndefined();
  });

  it("lectures impossibles après la création", async () => {
    await queue.createPendingSos(newSos("s1"));
    vi.spyOn(IDBDatabase.prototype, "transaction").mockImplementation(() => {
      throw new DOMException("fermée", "InvalidStateError");
    });
    await queue.enqueueSegments("s1", [segment("a"), segment("b", 1)]);
    await queue.setPendingPosition("s1", position);
    await expectComplete();
  });
});

describe("IndexedDB qui ne répond jamais", () => {
  it("la création et les segments aboutissent en mémoire après le délai", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const real = globalThis.indexedDB;
    reloadApp();
    globalThis.indexedDB = { open: () => ({}) } as unknown as IDBFactory;
    useFakeClock();
    try {
      queue = await load();
      let done = false;
      void queue
        .createPendingSos(newSos("s1"))
        .then(() => queue.enqueueSegments("s1", [segment("a"), segment("b", 1)]))
        .then(() => (done = true));
      for (let i = 0; i < 100 && !done; i++) await advance(100);
      expect(done).toBe(true);
      expect(Date.now() - START).toBeLessThanOrEqual(10_000);
      const chunks = queue.listPendingChunks("s1");
      await advance(1_000);
      expect(verifyChain(await chunks)).toEqual([]);
      expect(await chunks).toHaveLength(2);
    } finally {
      vi.useRealTimers();
      globalThis.indexedDB = real;
    }
  });
});
