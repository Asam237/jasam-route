export function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(data: Blob | ArrayBuffer): Promise<string> {
  const bytes = data instanceof Blob ? await data.arrayBuffer() : data;
  return toHex(await crypto.subtle.digest("SHA-256", bytes));
}

export interface ChainLink {
  seq: number;
  sha256: string;
  prevSha256: string | null;
}

export type ChainProblem =
  | { kind: "gap"; seq: number }
  | { kind: "broken-link"; seq: number }
  | { kind: "bad-hash"; seq: number };

/**
 * Vérifie la chaîne : chaque segment référence le hash du précédent, et (si fourni) le contenu
 * recalculé correspond au hash déclaré.
 */
export function verifyChain(links: ChainLink[], recomputed?: Map<number, string>): ChainProblem[] {
  const sorted = [...links].sort((a, b) => a.seq - b.seq);
  const problems: ChainProblem[] = [];
  sorted.forEach((l, i) => {
    if (recomputed?.has(l.seq) && recomputed.get(l.seq) !== l.sha256) problems.push({ kind: "bad-hash", seq: l.seq });
    if (i === 0) {
      if (l.seq !== 0) problems.push({ kind: "gap", seq: 0 });
      return;
    }
    const prev = sorted[i - 1];
    if (l.seq !== prev.seq + 1) problems.push({ kind: "gap", seq: prev.seq + 1 });
    else if (l.prevSha256 !== prev.sha256) problems.push({ kind: "broken-link", seq: l.seq });
  });
  return problems;
}

/** Écart toléré entre deux segments : la boucle relance l'enregistreur entre deux fichiers. */
export const GAP_TOLERANCE_MS = 5_000;

export interface TimedSegment {
  seq: number;
  /** Heure du téléphone, en millisecondes. */
  recordedAt: number;
  durationMs: number;
  interruptedBefore?: "reload";
  interruptedAfter?: "reload";
}

export interface AudioGap {
  /** null : coupure avant le premier segment disponible. */
  afterSeq: number | null;
  /** null : l'enregistrement n'a pas repris. */
  beforeSeq: number | null;
  fromMs: number | null;
  toMs: number | null;
  cause: "reload" | null;
}

/**
 * Coupures de l'audio : marquées par le téléphone, ou déduites des heures entre deux segments
 * consécutifs. Un segment absent relève de `verifyChain` et n'est pas compté ici.
 * Les heures et les marques sont déclaratives : le hash ne les couvre pas.
 */
export function findGaps(segments: TimedSegment[], toleranceMs = GAP_TOLERANCE_MS): AudioGap[] {
  const sorted = [...segments].sort((a, b) => a.seq - b.seq);
  const gaps: AudioGap[] = [];
  const end = (s: TimedSegment) => s.recordedAt + s.durationMs;

  const first = sorted[0];
  if (first?.interruptedBefore) {
    gaps.push({ afterSeq: null, beforeSeq: first.seq, fromMs: null, toMs: first.recordedAt, cause: first.interruptedBefore });
  }
  sorted.forEach((prev, i) => {
    const next = sorted[i + 1];
    if (!next) {
      if (prev.interruptedAfter) {
        gaps.push({ afterSeq: prev.seq, beforeSeq: null, fromMs: end(prev), toMs: null, cause: prev.interruptedAfter });
      }
      return;
    }
    const cause = prev.interruptedAfter ?? next.interruptedBefore ?? null;
    const late = next.seq === prev.seq + 1 && next.recordedAt - end(prev) > toleranceMs;
    if (!cause && !late) return;
    gaps.push({
      afterSeq: prev.seq,
      beforeSeq: next.seq,
      fromMs: end(prev),
      toMs: Math.max(end(prev), next.recordedAt),
      cause,
    });
  });
  return gaps;
}
