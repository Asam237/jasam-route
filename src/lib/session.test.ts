import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { freshPhone } from "@/test/app";
import { stubBrowser } from "@/test/browser";
import { settle, START, until } from "@/test/clock";

const auth = vi.hoisted(() => ({
  currentUser: null as { uid: string; isAnonymous: boolean; getIdToken: (force: boolean) => Promise<string> } | null,
  calls: [] as string[],
}));
const flush = vi.hoisted(() => vi.fn());

vi.mock("firebase/auth", () => ({
  signOut: async () => {
    auth.calls.push("signOut");
    auth.currentUser = null;
  },
  signInWithEmailLink: async () => void auth.calls.push("signIn"),
}));
vi.mock("firebase/firestore", () => ({
  terminate: async () => void auth.calls.push("terminate"),
  clearIndexedDbPersistence: async () => void auth.calls.push("clearPersistence"),
}));
vi.mock("./firebase", () => ({ fb: () => ({ auth: { ...auth, authStateReady: async () => undefined }, db: {} }) }));
vi.mock("./errors", () => ({ reportError: vi.fn() }));
vi.mock("@/sos/uploader", () => ({ flushUploads: flush }));

let browser: ReturnType<typeof stubBrowser>;
let session: typeof import("./session");
let queue: typeof import("@/audio/queue");
let outbox: typeof import("@/sos/phoneOutbox");
let controls: typeof import("@/audio/controlBuffer");
let info: typeof import("./driverInfo");
let history: typeof import("./history");
const storage = new Map<string, string>();
const replace = vi.fn();
const deleteCache = vi.fn(async () => true);
const refreshed = vi.fn(async () => "token");

beforeEach(async () => {
  freshPhone();
  browser = stubBrowser();
  storage.clear();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
    removeItem: (k: string) => void storage.delete(k),
  });
  vi.stubGlobal("caches", { delete: deleteCache });
  Object.assign(window, { location: { replace } });
  auth.calls = [];
  auth.currentUser = { uid: "u1", isAnonymous: false, getIdToken: refreshed };
  flush.mockReset().mockResolvedValue(undefined);
  replace.mockClear();
  deleteCache.mockClear();
  refreshed.mockClear();
  queue = await import("@/audio/queue");
  outbox = await import("@/sos/phoneOutbox");
  controls = await import("@/audio/controlBuffer");
  info = await import("./driverInfo");
  history = await import("./history");
  session = await import("./session");
});

afterEach(() => vi.unstubAllGlobals());

const segment = { blob: new Blob(["a"]), startedAt: START, durationMs: 30_000, mimeType: "audio/webm" };
async function sos(sosId: string, uid?: string) {
  await queue.createPendingSos({ sosId, createdAtClient: START, ville: "", authority: null, position: null });
  await queue.enqueueSegments(sosId, [segment]);
  if (uid) await queue.confirmSos(sosId, null, uid);
}
/** Saisie jamais envoyée : numéro du conducteur et numéro ajouté à un SOS. */
async function typeNumbers() {
  info.saveDriverInfo({ telephone: "699000000" }, "u1");
  await outbox.queuePhone("s1", "699000000", "u1");
}

describe("déconnexion", () => {
  it("avertit de ce qui n'est pas envoyé", async () => {
    await sos("s1");
    await sos("s2", "u1");
    await sos("s3", "autre");
    await typeNumbers();
    expect(await session.unsentData()).toEqual({ sos: 1, segments: 3, phones: 1, otherAccountSegments: 1 });
  });

  it("tente l'envoi, efface le numéro jamais envoyé et garde le SOS non envoyé", async () => {
    await sos("s1");
    await typeNumbers();
    storage.set("jasam.loginEmail", "a@b.cm");
    flush.mockImplementation(async () => void auth.calls.push("flush"));
    await session.signOut();
    expect(auth.calls.slice(-2)).toEqual(["flush", "signOut"]);
    expect(info.readDriverInfo()).toBeNull();
    expect(storage.has("jasam.loginEmail")).toBe(false);
    expect(await outbox.listPhones()).toEqual([]);
    expect(await queue.listPendingSos()).toHaveLength(1);
    expect(await queue.listPendingChunks()).toHaveLength(1);
  });

  it("hors ligne : ne tente rien et déconnecte", async () => {
    browser.navigator.onLine = false;
    await session.signOut();
    expect(flush).not.toHaveBeenCalled();
    expect(auth.calls).toEqual(["signOut"]);
  });
});

describe("retrait d'un avocat", () => {
  it("ne rafraîchit le jeton qu'une fois ses envois partis", async () => {
    await sos("s1", "u1");
    session.refreshClaimsWhenSent("u1");
    await settle();
    expect(refreshed).not.toHaveBeenCalled();
    for (const c of await queue.listPendingChunks("s1")) await queue.removeChunk(c);
    await settle();
    expect(refreshed).not.toHaveBeenCalled(); // direct encore ouvert : d'autres segments peuvent venir
    await queue.removeSos("s1");
    await until(() => refreshed.mock.calls.length === 1, "jeton rafraîchi");
  });

  it("rafraîchit aussitôt quand rien n'attend pour ce compte", async () => {
    await sos("s1", "autre");
    session.refreshClaimsWhenSent("u1");
    await until(() => refreshed.mock.calls.length === 1, "jeton rafraîchi");
  });
});

describe("suppression du compte", () => {
  async function fill() {
    await sos("jamais-envoye");
    await sos("envoye", "u1");
    await typeNumbers();
    await history.addControl({ id: "c1", startedAt: START });
    await controls.openControl("c1", { startedAt: Date.now(), authority: null });
    await controls.writeSegment("c1", { idx: 0, ...segment, startedAt: Date.now() - 30_000, complete: true });
    storage.set("jasam.loginEmail", "a@b.cm");
  }

  async function expectPurged() {
    expect(await controls.recoverControls()).toEqual([]);
    expect(await outbox.listPhones()).toEqual([]);
    expect(await history.listControls()).toEqual([]);
    expect(storage.size).toBe(0);
    expect(auth.calls).toEqual(["signOut", "terminate", "clearPersistence"]);
    expect(deleteCache).toHaveBeenCalledWith("osm-tiles");
    expect(replace).toHaveBeenCalledWith("/");
  }

  it("discard : tout est effacé", async () => {
    await fill();
    await session.purgeLocalData({ unsent: "discard" });
    expect(await queue.listPendingSos()).toEqual([]);
    expect(await queue.listPendingChunks()).toEqual([]);
    await expectPurged();
  });

  it("keep : un SOS gardé qui part pendant la purge conserve son audio", async () => {
    await sos("jamais-envoye");
    const clear = vi.spyOn(controls, "clearAllControls").mockImplementation(async () => {
      await queue.confirmSos("jamais-envoye", null, "anonyme");
      return true;
    });
    await session.purgeLocalData({ unsent: "keep" });
    expect(clear).toHaveBeenCalled();
    expect(await queue.listPendingChunks("jamais-envoye")).toHaveLength(1);
  });

  it("keep : seul le SOS jamais envoyé reste, avec son audio", async () => {
    await fill();
    await session.purgeLocalData({ unsent: "keep" });
    expect((await queue.listPendingSos()).map((s) => s.sosId)).toEqual(["jamais-envoye"]);
    expect((await queue.listPendingChunks()).map((c) => c.sosId)).toEqual(["jamais-envoye"]);
    await expectPurged();
  });
});
