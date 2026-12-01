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
