import "fake-indexeddb/auto";
import { IDBFactory, IDBObjectStore } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BufferedSegment } from "./controlBuffer";

type Buffer = typeof import("./controlBuffer");

const T0 = new Date("2026-01-15T10:00:00Z").getTime();
const MIN = 60_000;
const HOUR = 60 * MIN;

let buffer: Buffer;

/** Recharge le module : la base reste, la mémoire de la page est perdue. */
async function reload() {
  vi.resetModules();
  buffer = await import("./controlBuffer");
}

const at = (ms: number) => vi.setSystemTime(ms);

const segment = (idx: number, extra: Partial<BufferedSegment> = {}): BufferedSegment => ({
  idx,
  blob: new Blob([`audio-${idx}`], { type: "audio/webm" }),
  startedAt: T0 + idx * 30_000,
  durationMs: 30_000,
  mimeType: "audio/webm",
  complete: true,
  ...extra,
});

/** Contenu brut de la base, sans le filtrage du module. */
function rawKeys(): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("jasam-control");
    open.onsuccess = () => {
      const db = open.result;
      const req = db.transaction("buffer").objectStore("buffer").getAllKeys();
      req.onsuccess = () => {
        db.close();
        resolve(req.result.map(String).sort());
      };
      req.onerror = () => reject(req.error);
    };
    open.onerror = () => reject(open.error);
  });
}

async function record(id = "c1", count = 1) {
  await buffer.openControl(id, { startedAt: T0, authority: null });
  for (let i = 0; i < count; i++) {
    at(T0 + (i + 1) * 30_000);
    await buffer.writeSegment(id, segment(i));
  }
}

const idxs = async (id = "c1") => (await buffer.readControl(id))?.segments.map((s) => s.idx) ?? [];

/** Quota plein tel que le navigateur le signale : la transaction est annulée. */
function fullDisk() {
  const put = IDBObjectStore.prototype.put;
  return vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, value, key) {
    const request = put.call(this, value, key);
    this.transaction.abort();
    return request;
  });
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  at(T0);
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  await reload();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("écriture et lecture", () => {
  it("rend après rechargement un Blob intact", async () => {
    await record("c1", 2);
    await reload();
    const [control] = await buffer.recoverControls();
    expect(control).toMatchObject({ controlId: "c1", sosId: null, durationMs: 60_000, lastSoundAt: T0 + 60_000 });
    const { blob } = control.segments[1];
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe("audio/webm");
    expect(await blob.text()).toBe("audio-1");
  });

  it("remplace le segment en cours, sans qu'un fragment en retard écrase la version finale", async () => {
    await record("c1", 0);
    await buffer.writeSegment("c1", segment(0, { durationMs: 5_000, complete: false }));
    await buffer.writeSegment("c1", segment(0, { durationMs: 10_000, complete: false, interruptedAfter: "reload" }));
    await buffer.writeSegment("c1", segment(0));
    await buffer.writeSegment("c1", segment(0, { durationMs: 15_000, complete: false }));
    const control = await buffer.readControl("c1");
    expect(control?.segments).toHaveLength(1);
    expect(control?.segments[0]).toMatchObject({ durationMs: 30_000, complete: true, interruptedAfter: "reload" });
  });

  it("garde les 10 derniers segments et refuse un segment plus ancien", async () => {
    await record("c1", 13);
    expect(await idxs()).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(await buffer.writeSegment("c1", segment(1))).toBe(false);
    expect(await rawKeys()).toHaveLength(11);
  });

  it("retire les segments passés dans la file d'envoi", async () => {
    await record("c1", 3);
    expect(await buffer.removeSegments("c1", [0, 1])).toBe(true);
    expect(await idxs()).toEqual([2]);
  });
});

describe("fin de contrôle sans SOS", () => {
  it("efface tout, y compris avec des écritures en cours", async () => {
    await record("c1", 2);
    await record("c2", 1);
    const pending = buffer.writeSegment("c1", segment(2));
    const cleared = buffer.clearControl("c1");
    const late = buffer.writeSegment("c1", segment(3));
    expect(await cleared).toBe(true);
    await pending;
    expect(await late).toBe(false);
    expect(await rawKeys()).toEqual(["a:c2:0", "s:c2"]);
  });

  it("ignore une écriture ou une réouverture tardive", async () => {
    await record();
    await buffer.clearControl("c1");
    expect(await buffer.openControl("c1", { startedAt: T0, authority: null })).toBe(false);
    await reload();
    expect(await buffer.writeSegment("c1", segment(1))).toBe(false);
    expect(await rawKeys()).toEqual([]);
    expect(buffer.getProtection()).toBe("on");
  });

  it("signale l'échec et termine l'effacement à l'ouverture suivante", async () => {
    await record("c1", 2);
    const broken = vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementation(() => {
      throw new Error("disque");
    });
    expect(await buffer.clearControl("c1")).toBe(false);
    broken.mockRestore();
    await reload();
    expect(await buffer.readControl("c1")).toBeNull();
    expect(await buffer.writeSegment("c1", segment(2))).toBe(false);
    expect(await buffer.recoverControls()).toEqual([]);
    expect(await rawKeys()).toEqual([]);
  });
});

describe("limite de 24 heures", () => {
  it("compte depuis la fin de chaque segment", async () => {
    await record("c1", 1);
    at(T0 + 2 * HOUR);
    await buffer.writeSegment("c1", segment(1, { startedAt: T0 + 2 * HOUR - 30_000 }));
    at(T0 + 30_000 + 24 * HOUR - 1);
    expect(await idxs()).toEqual([0, 1]);
    at(T0 + 30_000 + 24 * HOUR);
    expect(await idxs()).toEqual([1]);
  });

  it("efface à l'ouverture suivante, session comprise", async () => {
    await record("c1", 2);
    at(T0 + 25 * HOUR);
    await reload();
    expect(await buffer.recoverControls()).toEqual([]);
    expect(await rawKeys()).toEqual([]);
  });

  it("ne rend pas un audio expiré même si la suppression échoue", async () => {
    await record();
    at(T0 + 25 * HOUR);
    vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementation(() => {
      throw new Error("disque");
    });
    expect(await buffer.recoverControls()).toEqual([]);
  });

  it("efface même quand le disque est plein", async () => {
    await record();
    at(T0 + 25 * HOUR);
    fullDisk();
    expect(await buffer.purgeExpired()).toBe(true);
    expect(await rawKeys()).toEqual([]);
  });

  it.each([
    ["marqué dans le tampon", true],
    ["connu seulement de la file d'envoi", false],
  ])("n'expire pas un contrôle avec SOS %s", async (_label, marked) => {
    await record("c1", 2);
    if (marked) expect(await buffer.markSos("c1", "sos-1")).toBe(true);
    at(T0 + 72 * HOUR);
    await reload();
    const options = marked ? {} : { sosControlIds: ["c1"] };
    const [control] = await buffer.recoverControls(options);
    expect(control.segments).toHaveLength(2);
    expect(control.sosId).toBe(marked ? "sos-1" : null);
  });
});

describe("horloge modifiée", () => {
  it("efface si l'horloge est antérieure à l'enregistrement", async () => {
    await record("c1", 1);
    at(T0 - HOUR);
    expect(await buffer.readControl("c1")).toBeNull();
    await buffer.purgeExpired();
    expect(await rawKeys()).toEqual(["s:c1"]);
  });

  it("tolère une petite resynchronisation", async () => {
    await record("c1", 1);
    at(T0 - MIN);
    expect(await idxs()).toEqual([0]);
  });

  it("ne rajeunit pas un segment quand l'horloge recule", async () => {
    await record("c1", 1);
    at(T0 + 20 * HOUR);
    await buffer.purgeExpired();
    at(T0 + HOUR);
    await buffer.purgeExpired();
    expect(await idxs()).toEqual([0]);
    at(T0 + HOUR + 4 * HOUR + MIN);
    expect(await idxs()).toEqual([]);
  });

  it("ne vieillit pas d'avance un segment écrit après un recul", async () => {
    await record("c1", 1);
    at(T0 + 20 * HOUR);
    await buffer.purgeExpired();
    at(T0 + HOUR);
    await buffer.writeSegment("c1", segment(1, { startedAt: T0 + HOUR - 30_000 }));
    at(T0 + 10 * HOUR);
    expect(await idxs()).toEqual([1]);
  });
});

describe("stockage défaillant", () => {
  it("quota plein : rend false, signale la protection, puis se rétablit", async () => {
    await record("c1", 1);
    const states: string[] = [];
    buffer.onProtectionChange((p) => states.push(p));
    const full = fullDisk();
    expect(await buffer.writeSegment("c1", segment(1))).toBe(false);
    expect(await buffer.openControl("c2", { startedAt: T0, authority: null })).toBe(false);
    expect(await buffer.markSos("c1", "sos-1")).toBe(false);
    expect(await buffer.clearControl("c3")).toBe(true);
    full.mockRestore();
    expect(await buffer.writeSegment("c1", segment(1))).toBe(true);
    expect(states).toEqual(["off", "on"]);
  });

  it("quota plein : l'effacement reste possible", async () => {
    await record("c1", 2);
    fullDisk();
    expect(await buffer.clearControl("c1")).toBe(true);
    expect(await rawKeys()).toEqual([]);
  });

  it.each([
    ["absent", undefined],
    ["inouvrable", { open: () => { throw new Error("SecurityError"); } }],
  ])("IndexedDB %s : aucune fonction ne rejette", async (label, fake) => {
    vi.stubGlobal("indexedDB", fake);
    await reload();
    expect(await buffer.openControl("c1", { startedAt: T0, authority: null })).toBe(false);
    expect(await buffer.writeSegment("c1", segment(0))).toBe(false);
    expect(buffer.getProtection()).toBe("off");
    expect(await buffer.markSos("c1", "s")).toBe(false);
    expect(await buffer.removeSegments("c1", [0])).toBe(false);
    expect(await buffer.readControl("c1")).toBeNull();
    expect(await buffer.recoverControls()).toEqual([]);
    expect(await buffer.purgeExpired()).toBe(false);
    expect(await buffer.clearControl("c1")).toBe(label === "absent");
  });
});

describe("surveillance", () => {
  it("purge chaque minute, et rien si la liste des SOS est illisible", async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    at(T0);
    await record();
    at(T0 + 25 * HOUR);
    const failing = buffer.watchControlExpiry(() => Promise.reject(new Error("file illisible")));
    await vi.advanceTimersByTimeAsync(MIN);
    failing();
    expect(await rawKeys()).toHaveLength(2);
    const stop = buffer.watchControlExpiry();
    await vi.advanceTimersByTimeAsync(MIN);
    await vi.waitFor(async () => expect(await rawKeys()).toEqual([]));
    stop();
  });
});
