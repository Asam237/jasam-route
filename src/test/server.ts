/**
 * Faux serveur en mémoire pour les tests du téléphone : mêmes refus et mêmes reprises que worker/src/sos.ts.
 * Il ne remplace PAS les tests du vrai serveur (worker/test).
 *
 * Usage dans un test :
 *   vi.mock("@/lib/api", async () => (await import("@/test/server")).apiModule);
 */

export type Op = "create" | "patch" | "chunk";
type Data = Record<string, unknown>;

export interface StoredChunk {
  seq: number;
  sha256: string;
  prevSha256: string | null;
  interruptedAfter?: string;
  blob: Blob;
}

export class Backend {
  uid = "driver-1";
  readonly docs = new Map<string, Data>();
  readonly audio = new Map<string, StoredChunk[]>();
  /** Opérations tentées, sous la forme « create s1 » ou « chunk s1/0 ». */
  readonly log: string[] = [];
  /** Appelé avant chaque opération : peut lever une erreur ou renvoyer une promesse bloquante. */
  before: (op: Op, path: string) => void | Promise<void> = () => undefined;
  /** Appelé après une écriture appliquée : lever une erreur simule une réponse perdue. */
  after: (op: Op, path: string) => void = () => undefined;

  sos(id: string) {
    return this.docs.get(id);
  }

  close(id: string) {
    this.docs.set(id, { ...this.docs.get(id), status: "closed" });
  }

  chunks(sosId: string) {
    return [...(this.audio.get(sosId) ?? [])].sort((a, b) => a.seq - b.seq);
  }

  count(prefix: string) {
    return this.log.filter((l) => l.startsWith(prefix)).length;
  }

  async handle(op: Op, path: string, apply: () => unknown): Promise<unknown> {
    const uid = this.uid; // compte de la requête, même si elle aboutit plus tard
    this.log.push(`${op} ${path}`);
    await this.before(op, path);
    const now = this.uid;
    this.uid = uid;
    try {
      const result = apply();
      this.after(op, path);
      return result;
    } finally {
      this.uid = now;
    }
  }

  private owned(id: string): Data {
    const doc = this.docs.get(id);
    if (doc?.driverId !== this.uid) throw apiError("permission-denied");
    return doc;
  }

  create(id: string, data: Data) {
    if (!this.docs.has(id)) this.docs.set(id, { ...data, ...placed(data.position), driverId: this.uid, status: "open" });
    return this.owned(id);
  }

  patch(id: string, patch: Data) {
    const doc = this.owned(id);
    if ("driverTelephone" in patch && doc.status === "closed") throw apiError("failed-precondition");
    const { liveEnded, position, ...rest } = patch;
    this.docs.set(id, { ...doc, ...rest, ...(position ? placed(position) : {}), ...(liveEnded ? { liveEndedAt: 1 } : {}) });
    return this.docs.get(id);
  }

  chunk(id: string, chunk: StoredChunk) {
    this.owned(id);
    const list = this.audio.get(id) ?? [];
    const same = list.find((c) => c.seq === chunk.seq);
    if (same && same.sha256 !== chunk.sha256) throw apiError("conflict");
    if (!same) this.audio.set(id, [...list, chunk]);
    return { ok: true };
  }
}

function placed(position: unknown) {
  const p = position as { lat: number; lng: number; accuracy: number } | null | undefined;
  return { position: p ? { latitude: p.lat, longitude: p.lng } : null, positionAccuracy: p?.accuracy ?? null };
}

// Sur globalThis : le même serveur doit survivre à vi.resetModules() (rechargement simulé).
const holder = globalThis as typeof globalThis & { __jasamBackend?: Backend };

export function resetBackend(): Backend {
  holder.__jasamBackend = new Backend();
  return holder.__jasamBackend;
}

export const backend = (): Backend => holder.__jasamBackend ?? resetBackend();

/** Erreur réseau ou refus du serveur. */
export const apiError = (code: string) => Object.assign(new Error(code), { code });

interface Options {
  json?: Data;
  body?: Blob;
  headers?: Record<string, string>;
}

export const apiModule = {
  errorCode: (e: unknown) => (e as { code?: string } | null)?.code,
  request(method: string, path: string, { json = {}, body, headers }: Options = {}) {
    const b = backend();
    const [, id, , seq] = path.split("/");
    if (method === "PUT" && body) {
      const meta = JSON.parse(headers!["X-Segment"]) as Omit<StoredChunk, "seq" | "blob">;
      return b.handle("chunk", `${id}/${seq}`, () => b.chunk(id, { ...meta, seq: Number(seq), blob: body }));
    }
    if (method === "PUT") return b.handle("create", id, () => b.create(id, json));
    if (method === "PATCH") return b.handle("patch", id, () => b.patch(id, json));
    throw new Error(`Requête inattendue : ${method} ${path}`);
  },
};

export const sessionModule = {
  ensureUser: async () => ({ uid: backend().uid }),
};
