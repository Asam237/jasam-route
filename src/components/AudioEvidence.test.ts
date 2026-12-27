import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { AudioChunkDoc } from "@/lib/types";

vi.mock("@/lib/db", () => ({ fetchChunkBlob: vi.fn() }));

const { AudioEvidence } = await import("./AudioEvidence");

const chunk = (seq: number, at: number, extra: Partial<AudioChunkDoc> = {}) =>
  ({
    id: String(seq),
    seq,
    recordedAt: { toMillis: () => at, toDate: () => new Date(at) },
    durationMs: 30_000,
    sha256: "a".repeat(64),
    storagePath: `audio/s/${seq}.webm`,
    ...extra,
  }) as AudioChunkDoc;

const render = (chunks: AudioChunkDoc[]) => renderToStaticMarkup(createElement(AudioEvidence, { chunks, sosId: "s" }));

describe("coupures de l'audio", () => {
  it("aucune coupure : aucun bloc", () => {
    expect(render([chunk(0, 0), chunk(1, 30_000)])).not.toContain("Coupures");
  });

  it("coupure après rechargement, puis enregistrement non repris", () => {
    const html = render([chunk(0, 0, { interruptedAfter: "reload" }), chunk(1, 150_000, { interruptedAfter: "reload" })]);
    expect(html).toContain("Interrompu de ");
    expect(html).toContain("(rechargement)");
    expect(html).toContain("non repris");
  });

  it("segment sans heure, empreinte ni chemin : l'écran s'affiche", () => {
    const broken = { id: "0", seq: 0 } as AudioChunkDoc;
    expect(() => render([broken])).not.toThrow();
  });
});
