import { describe, expect, it } from "vitest";
import { sha256Hex, verifyChain, type ChainLink } from "./hash";

const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;

async function buildChain(parts: string[]): Promise<ChainLink[]> {
  const out: ChainLink[] = [];
  let prev: string | null = null;
  for (const [seq, p] of parts.entries()) {
    const sha256 = await sha256Hex(enc(p));
    out.push({ seq, sha256, prevSha256: prev });
    prev = sha256;
  }
  return out;
}

describe("sha256Hex", () => {
  it("calcule un hash connu", async () => {
    expect(await sha256Hex(enc("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});

describe("verifyChain", () => {
  it("valide une chaîne intacte, même dans le désordre", async () => {
    const chain = await buildChain(["a", "b", "c"]);
    expect(verifyChain([chain[2], chain[0], chain[1]])).toEqual([]);
  });

  it("détecte un segment manquant", async () => {
    const chain = await buildChain(["a", "b", "c"]);
    expect(verifyChain([chain[0], chain[2]])).toEqual([{ kind: "gap", seq: 1 }]);
  });

  it("détecte un premier segment manquant", async () => {
    const chain = await buildChain(["a", "b"]);
    expect(verifyChain([chain[1]])).toEqual([{ kind: "gap", seq: 0 }]);
  });

  it("détecte un lien rompu", async () => {
    const chain = await buildChain(["a", "b", "c"]);
    chain[2] = { ...chain[2], prevSha256: "0".repeat(64) };
    expect(verifyChain(chain)).toEqual([{ kind: "broken-link", seq: 2 }]);
  });

  it("détecte un contenu modifié", async () => {
    const chain = await buildChain(["a", "b"]);
    const recomputed = new Map([
      [0, chain[0].sha256],
      [1, await sha256Hex(enc("b modifié"))],
    ]);
    expect(verifyChain(chain, recomputed)).toEqual([{ kind: "bad-hash", seq: 1 }]);
  });
});
