import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { freshPhone, reloadApp } from "@/test/app";
import { stubBrowser } from "@/test/browser";
import { until } from "@/test/clock";

class FakeSocket {
  static OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  onopen?: () => void;
  onclose?: () => void;
  onmessage?: (e: { data: string }) => void;
  constructor(
    readonly url: string,
    readonly protocols: string[],
  ) {
    FakeSocket.all.push(this);
  }
  send(text: string) {
    this.sent.push(text);
  }
  close() {
    this.readyState = 3;
    this.onclose?.();
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
    this.onmessage?.({ data: '{"ready":true}' });
  }
  changed(...topics: string[]) {
    this.onmessage?.({ data: JSON.stringify({ changed: topics }) });
  }
}

let answers: Record<string, () => Response | Promise<Response>>;
let hits: string[];
let live: typeof import("./live");

async function load() {
  live = await import("./live");
}

beforeEach(async () => {
  freshPhone();
  stubBrowser();
  FakeSocket.all = [];
  hits = [];
  answers = {};
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("location", { origin: "https://jasam.test" });
  vi.stubGlobal("fetch", async (url: string) => {
    hits.push(url);
    return (answers[url] ?? (() => Promise.reject(new TypeError("network"))))();
  });
  await load();
});
afterEach(() => vi.unstubAllGlobals());

const json = (value: unknown, status = 200) => () => Response.json(value, { status });
const denied = json({ error: { code: "permission-denied", message: "Non." } }, 403);

describe("suivi en direct", () => {
  it("relit seulement les sujets changés, et ne rappelle l'écran que si la réponse change", async () => {
    let status = "open";
    answers["/api/sos/s1"] = () => Response.json({ status });
    answers["/api/board"] = json([]);
    const [cb, other] = [vi.fn(), vi.fn()];
    live.watch("sos/s1", ["sos:s1"], cb);
    live.watch("board", ["board"], other);
    await until(() => cb.mock.calls.length === 1 && FakeSocket.all.length === 1, "premières lectures");
    const [ws] = FakeSocket.all;
    expect(ws.url).toBe("wss://jasam.test/api/live");
    ws.open();
    expect(JSON.parse(ws.sent[0])).toEqual({ topics: ["sos:s1", "board"] });
    await until(() => hits.length === 4, "relecture à l'abonnement");
    status = "taken";
    ws.changed("sos:s1");
    await until(() => cb.mock.calls.length === 2, "changement affiché");
    expect(cb).toHaveBeenLastCalledWith({ status: "taken" });
    expect(hits.filter((h) => h === "/api/board")).toHaveLength(2);
    expect(other).toHaveBeenCalledTimes(1);
  });

  it("refus : signalé une fois, puis plus aucune lecture", async () => {
    answers["/api/sos/s1"] = denied;
    const onError = vi.fn();
    live.watch("sos/s1", ["sos:s1"], vi.fn(), onError);
    await until(() => onError.mock.calls.length === 1, "refus signalé");
    expect(onError.mock.calls[0][0]).toMatchObject({ code: "permission-denied", message: "Non." });
    FakeSocket.all[0]?.changed("sos:s1");
    window.dispatchEvent(new Event("online"));
    await new Promise((r) => setTimeout(r, 30));
    expect(hits).toHaveLength(1);
  });

  it("hors ligne : dernière réponse connue, même après rechargement ; sinon la panne est signalée", async () => {
    answers["/api/sos"] = json([{ id: "s1" }]);
    const cb = vi.fn();
    live.watch("sos", [], cb, undefined, { keep: true });
    await until(() => cb.mock.calls.length === 1, "lecture");
    await new Promise((r) => setTimeout(r, 30)); // écriture du cache
    answers = {};
    reloadApp();
    await load();
    const [again, onError] = [vi.fn(), vi.fn()];
    live.watch("sos", [], again, onError, { keep: true });
    await until(() => again.mock.calls.length === 1, "réponse gardée");
    expect(again).toHaveBeenCalledWith([{ id: "s1" }]);
    expect(onError).not.toHaveBeenCalled();
    live.watch("assigned", [], vi.fn(), onError, { keep: true });
    await until(() => onError.mock.calls.length === 1, "panne signalée");
    expect(onError.mock.calls[0][0]).toMatchObject({ code: "unavailable" });
  });

  it("dernier suivi arrêté : la connexion est fermée", async () => {
    answers["/api/sos/s1"] = json({});
    const stop = live.watch("sos/s1", ["sos:s1"], vi.fn());
    await until(() => FakeSocket.all.length === 1, "connexion");
    stop();
    expect(FakeSocket.all[0].readyState).toBe(3);
  });

  it("session fermée ailleurs : le téléphone oublie le compte", async () => {
    const account = await import("./account");
    const { token } = await account.ensureAccount();
    answers["/api/sos"] = json({ error: { code: "unauthenticated", message: "Fermée." } }, 401);
    const onError = vi.fn();
    live.watch("sos", [], vi.fn(), onError);
    await until(() => onError.mock.calls.length === 1, "refus");
    expect((await account.ensureAccount()).token).not.toBe(token);
  });
});
