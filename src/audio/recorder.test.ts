import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubBrowser } from "@/test/browser";
import { advance, START, useFakeClock } from "@/test/clock";
import { extensionFor, isRecordingSupported, LoopRecorder, pickMimeType, type RecorderState } from "./recorder";

let browser: ReturnType<typeof stubBrowser>;

beforeEach(() => {
  useFakeClock();
  browser = stubBrowser();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const texts = (r: LoopRecorder) => Promise.all(r.snapshot().map((s) => s.blob.text()));

async function started() {
  const recorder = new LoopRecorder();
  await recorder.start();
  return recorder;
}

async function record(segments: number) {
  for (let i = 0; i < segments; i++) await advance(30_000);
}

describe("LoopRecorder : boucle de segments", () => {
  it("produit un segment toutes les 30 s et relance un enregistreur", async () => {
    const recorder = await started();
    await advance(29_999);
    expect(recorder.snapshot()).toHaveLength(0);
    await advance(1);
    const [segment] = recorder.snapshot();
    expect(segment).toMatchObject({ startedAt: START, durationMs: 30_000, mimeType: "audio/webm;codecs=opus" });
    expect(browser.media.recorders).toHaveLength(2);
    expect(browser.media.recorders[1].state).toBe("recording");
  });

  it("garde les 10 derniers segments, dans l'ordre", async () => {
    const recorder = await started();
    await record(12);
    expect(await texts(recorder)).toEqual(Array.from({ length: 10 }, (_, i) => `segment-${i + 3}`));
    expect(recorder.snapshot().map((s) => s.startedAt)).toEqual(
      Array.from({ length: 10 }, (_, i) => START + (i + 2) * 30_000),
    );
  });

  it("cut() rend tout de suite le segment en cours et continue d'enregistrer", async () => {
    const recorder = await started();
    await advance(7_000);
    const segment = await recorder.cut();
    expect(segment?.durationMs).toBe(7_000);
    expect(recorder.snapshot()).toHaveLength(1);
    await record(1);
    expect(await texts(recorder)).toEqual(["segment-1", "segment-2"]);
  });

  it("cut() abandonne après 3 s si l'enregistreur ne répond pas", async () => {
    const recorder = await started();
    browser.media.stopBehaviour = "silent";
    let result: unknown = "en attente";
    void recorder.cut().then((s) => (result = s));
    await advance(2_999);
    expect(result).toBe("en attente");
    await advance(1);
    expect(result).toBeNull();
  });

  it("cut() renvoie null quand rien n'enregistre", async () => {
    expect(await new LoopRecorder().cut()).toBeNull();
  });
});

describe("LoopRecorder : arrêt", () => {
  it("efface la boucle, coupe le micro, libère l'écran et ne relance rien", async () => {
    const recorder = await started();
    await record(2);
    const heard = vi.fn();
    recorder.onSegment(heard);
    recorder.stop();
    await advance(120_000);
    expect(recorder.snapshot()).toEqual([]);
    expect(recorder.state).toBe("idle");
    expect(browser.media.streams[0].track.readyState).toBe("ended");
    expect(browser.wakeLocks[0].released).toBe(true);
    expect(browser.media.recorders).toHaveLength(3);
    expect(heard).not.toHaveBeenCalled();
  });
});

describe("LoopRecorder : erreurs", () => {
  it.each(["NotAllowedError", "NotFoundError", "NotReadableError"])("remonte %s et passe en erreur", async (name) => {
    browser.media.userMediaError = name;
    const recorder = new LoopRecorder();
    await expect(recorder.start()).rejects.toMatchObject({ name });
    expect(recorder.state).toBe("error");
    expect(browser.media.recorders).toHaveLength(0);
  });

  it("refuse un navigateur sans MediaRecorder", async () => {
    vi.stubGlobal("MediaRecorder", undefined);
    expect(isRecordingSupported()).toBe(false);
    await expect(new LoopRecorder().start()).rejects.toMatchObject({ name: "NotSupportedError" });
  });

  it("reprend avec un nouveau micro après une coupure, écran visible", async () => {
    const recorder = await started();
    const states: RecorderState[] = [];
    recorder.onState((s) => states.push(s));
    browser.media.streams[0].track.interrupt();
    await advance(0);
    expect(states).toEqual(["interrupted", "recording"]);
    expect(browser.media.streams).toHaveLength(2);
  });

  it("reste « interrompu » écran masqué, puis reprend au retour", async () => {
    const recorder = await started();
    browser.setVisibility("hidden");
    browser.media.streams[0].track.interrupt();
    await advance(0);
    expect(recorder.state).toBe("interrupted");
    browser.setVisibility("visible");
    await advance(0);
    expect(recorder.state).toBe("recording");
  });
});

describe("formats", () => {
  it("se replie sur mp4 (iPhone) puis choisit l'extension", () => {
    browser.media.supportedTypes = ["audio/mp4"];
    expect(pickMimeType()).toBe("audio/mp4");
    expect(extensionFor("audio/mp4")).toBe("m4a");
    expect(extensionFor("audio/ogg;codecs=opus")).toBe("ogg");
    expect(extensionFor("audio/webm;codecs=opus")).toBe("webm");
  });
});
