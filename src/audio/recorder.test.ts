import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubBrowser } from "@/test/browser";
import { advance, START, useFakeClock } from "@/test/clock";
import { extensionFor, isRecordingSupported, LoopRecorder, pickMimeType, type RecordedSegment, type RecorderState } from "./recorder";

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

describe("LoopRecorder : fragments", () => {
  const listen = (r: LoopRecorder) => {
    const seen: RecordedSegment[] = [];
    r.onProgress((s) => seen.push(s));
    return seen;
  };

  it("demande un fragment toutes les 5 s et expose le segment en cours, même idx qu'à la fin", async () => {
    const recorder = await started();
    const progress = listen(recorder);
    const [rec] = browser.media.recorders;
    expect(rec.timeslice).toBe(5_000);
    await advance(5_000);
    rec.emit("a");
    await advance(5_000);
    rec.emit("b");
    expect(progress.map((s) => [s.idx, s.durationMs])).toEqual([[0, 5_000], [0, 10_000]]);
    expect(await progress[1].blob.text()).toBe("ab");
    expect(recorder.snapshot()).toHaveLength(0);
    await advance(20_000);
    expect(progress).toHaveLength(2); // le fragment final ne passe pas par la progression
    expect(recorder.snapshot()[0]).toMatchObject({ idx: 0, durationMs: 30_000 });
    expect(await texts(recorder)).toEqual(["absegment-1"]);
  });

  it("vide l'enregistreur au passage en arrière-plan", async () => {
    const recorder = await started();
    const progress = listen(recorder);
    await advance(2_000);
    browser.setVisibility("hidden");
    await advance(0);
    expect(progress).toHaveLength(1);
    expect(progress[0]).toMatchObject({ idx: 0, durationMs: 2_000 });
  });

  it("ne signale plus rien après stop()", async () => {
    const recorder = await started();
    const progress = listen(recorder);
    recorder.stop();
    browser.media.recorders[0].emit("tard");
    expect(progress).toEqual([]);
  });
});

describe("LoopRecorder : reprise avec des segments existants", () => {
  const old = (idx: number): RecordedSegment => ({
    idx,
    blob: new Blob([`ancien-${idx}`]),
    startedAt: START - 60_000 + idx,
    durationMs: 30_000,
    mimeType: "audio/webm",
  });

  it("continue la numérotation et garde les 10 derniers", async () => {
    const recorder = new LoopRecorder();
    await recorder.start({ segments: [8, 9, 0, 1, 2, 3, 4, 5, 6, 7].map(old) });
    await record(2);
    expect(recorder.snapshot().map((s) => s.idx)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });

  it("respecte nextIdx quand les segments récents ne sont plus en mémoire", async () => {
    const recorder = new LoopRecorder();
    await recorder.start({ nextIdx: 42 });
    await record(1);
    expect(recorder.snapshot().map((s) => s.idx)).toEqual([42]);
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
