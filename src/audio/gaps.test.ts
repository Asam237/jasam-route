import { describe, expect, it } from "vitest";
import { findGaps, GAP_TOLERANCE_MS, type TimedSegment } from "./hash";

const seg = (seq: number, recordedAt: number, extra: Partial<TimedSegment> = {}): TimedSegment => ({
  seq,
  recordedAt,
  durationMs: 30_000,
  ...extra,
});

describe("findGaps", () => {
  it("ne signale rien sur un enregistrement continu ou vide", () => {
    expect(findGaps([])).toEqual([]);
    expect(findGaps([seg(0, 0), seg(1, 30_200), seg(2, 60_400)])).toEqual([]);
  });

  it("déduit une coupure des heures, sans marque (anciens dossiers), même dans le désordre", () => {
    expect(findGaps([seg(1, 150_000), seg(0, 0)])).toEqual([
      { afterSeq: 0, beforeSeq: 1, fromMs: 30_000, toMs: 150_000, cause: null },
    ]);
  });

  it("n'en signale pas à la limite de tolérance", () => {
    expect(findGaps([seg(0, 0), seg(1, 30_000 + GAP_TOLERANCE_MS)])).toEqual([]);
  });

  it("signale une coupure marquée avant, même courte", () => {
    expect(findGaps([seg(0, 0, { interruptedAfter: "reload" }), seg(1, 31_000)])).toEqual([
      { afterSeq: 0, beforeSeq: 1, fromMs: 30_000, toMs: 31_000, cause: "reload" },
    ]);
  });

  it("signale une coupure marquée sur le segment de reprise, une seule fois", () => {
    const gaps = findGaps([seg(0, 0, { interruptedAfter: "reload" }), seg(1, 90_000, { interruptedBefore: "reload" })]);
    expect(gaps).toEqual([{ afterSeq: 0, beforeSeq: 1, fromMs: 30_000, toMs: 90_000, cause: "reload" }]);
  });

  it("reste visible sans reprise, ou sans segment antérieur", () => {
    expect(findGaps([seg(0, 0, { interruptedAfter: "reload" })])).toEqual([
      { afterSeq: 0, beforeSeq: null, fromMs: 30_000, toMs: null, cause: "reload" },
    ]);
    expect(findGaps([seg(0, 5_000, { interruptedBefore: "reload" })])).toEqual([
      { afterSeq: null, beforeSeq: 0, fromMs: null, toMs: 5_000, cause: "reload" },
    ]);
  });

  it("ne prend pas un segment absent pour une interruption", () => {
    expect(findGaps([seg(0, 0), seg(2, 60_000)])).toEqual([]);
  });

  it("ne rend pas de durée négative si l'horloge a reculé", () => {
    const [gap] = findGaps([seg(0, 100_000, { interruptedAfter: "reload" }), seg(1, 0)]);
    expect(gap.toMs).toBe(gap.fromMs);
  });
});
