import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { freshPhone } from "@/test/app";
import { stubBrowser } from "@/test/browser";
import { START, until } from "@/test/clock";

const auth = vi.hoisted(() => ({ calls: [] as string[], request: vi.fn() }));
const flush = vi.hoisted(() => vi.fn());

vi.mock("./api", () => ({ request: auth.request }));
vi.mock("./live", () => ({ watch: vi.fn(), clearLiveCache: async () => void auth.calls.push("clearCache") }));
vi.mock("./errors", () => ({ reportError: vi.fn() }));
vi.mock("@/sos/uploader", () => ({ flushUploads: flush }));

let browser: ReturnType<typeof stubBrowser>;
let account: typeof import("./account");
let session: typeof import("./session");
let queue: typeof import("@/audio/queue");
let outbox: typeof import("@/sos/phoneOutbox");
let controls: typeof import("@/audio/controlBuffer");
let info: typeof import("./driverInfo");
let history: typeof import("./history");
const storage = new Map<string, string>();
const replace = vi.fn();
const deleteCache = vi.fn(async () => true);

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
  auth.request.mockReset().mockImplementation(async (_method: string, path: string) => void auth.calls.push(path));
  flush.mockReset().mockResolvedValue(undefined);
  replace.mockClear();
  deleteCache.mockClear();
  queue = await import("@/audio/queue");
  outbox = await import("@/sos/phoneOutbox");
  controls = await import("@/audio/controlBuffer");
  info = await import("./driverInfo");
  history = await import("./history");
  account = await import("./account");
  session = await import("./session");
  await account.setAccount({ token: "tok1", uid: "u1", anonymous: false, name: "Awa", role: "driver" });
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
    flush.mockImplementation(async () => void auth.calls.push("flush"));
    await history.addControl({ id: "c1", startedAt: START });
    await session.signOut();
    expect(await history.listControls()).toEqual([]); // D10
    expect(auth.calls.slice(-2)).toEqual(["flush", "logout"]);
    expect(info.readDriverInfo()).toBeNull();
    expect(account.currentAccount()).toBeNull();
    expect(await outbox.listPhones()).toEqual([]);
    expect(await queue.listPendingSos()).toHaveLength(1);
    expect(await queue.listPendingChunks()).toHaveLength(1);
  });

  it("hors ligne : ne tente rien et déconnecte", async () => {
    browser.navigator.onLine = false;
    await session.signOut();
    expect(flush).not.toHaveBeenCalled();
    expect(auth.calls).toEqual([]);
    expect(account.currentAccount()).toBeNull();
  });
});

describe("connexion", () => {
  const me = { anonymous: false, name: "Me Ngo", role: "lawyer", profile: null };
  const answer = (login: { uid: string; token: string | null }) =>
    auth.request.mockImplementation(async (_m: string, path: string) => (auth.calls.push(path), path === "login" ? login : { ...me, uid: login.uid }));

  it("compte rattaché : même jeton, SOS en attente envoyés d'abord", async () => {
    await account.setAccount({ token: "anon", uid: "a1", anonymous: true, name: null, role: "driver" });
    flush.mockImplementation(async () => void auth.calls.push("flush"));
    answer({ uid: "a1", token: null });
    await session.completeLogin("ABCD-2345");
    await until(() => auth.calls.length === 4, "reprise des envois");
    expect(auth.calls).toEqual(["flush", "login", "me", "flush"]);
    expect(account.currentAccount()).toEqual({ token: "anon", uid: "a1", anonymous: false, name: "Me Ngo", role: "lawyer" });
  });

  it("compte existant : nouveau jeton ; code refusé : rien ne change", async () => {
    answer({ uid: "u9", token: "neuf" });
    await session.completeLogin("ABCD-2345");
    expect(account.currentAccount()).toMatchObject({ token: "neuf", uid: "u9" });
    auth.request.mockRejectedValue(Object.assign(new Error("non"), { code: "invalid-argument" }));
    await expect(session.completeLogin("x")).rejects.toThrow();
    expect(account.currentAccount()).toMatchObject({ token: "neuf" });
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
  }

  async function expectPurged() {
    expect(await controls.recoverControls()).toEqual([]);
    expect(await outbox.listPhones()).toEqual([]);
    expect(await history.listControls()).toEqual([]);
    expect(storage.size).toBe(0);
    expect(auth.calls).toEqual(["clearCache"]);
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
