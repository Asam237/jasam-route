/**
 * Faux Firestore / Storage en mémoire. Reproduit les refus utiles de firestore.rules et storage.rules
 * (création seule, propriétaire du SOS). Il ne remplace PAS les tests de règles sur émulateur.
 *
 * Usage dans un test :
 *   vi.mock("firebase/firestore", async () => (await import("@/test/firebase")).firestoreModule);
 */

export type Op = "setDoc" | "updateDoc" | "getDoc" | "uploadBytes" | "getMetadata";
type Data = Record<string, unknown>;

export interface StoredFile {
  blob: Blob;
  contentType: string;
  customMetadata: Record<string, string>;
}

export class Backend {
  uid = "driver-1";
  /** Clés que les règles déployées ne connaissent pas encore : la création est refusée. */
  refusedKeys: string[] = [];
  readonly docs = new Map<string, Data>();
  readonly files = new Map<string, StoredFile>();
  /** Opérations tentées, sous la forme « setDoc sos_alerts/x ». */
  readonly log: string[] = [];
  /** Appelé avant chaque opération : peut lever une erreur ou renvoyer une promesse bloquante. */
  before: (op: Op, path: string) => void | Promise<void> = () => undefined;
  /** Appelé après une écriture appliquée : lever une erreur simule une réponse perdue. */
  after: (op: Op, path: string) => void = () => undefined;

  async run(op: Op, path: string) {
    this.log.push(`${op} ${path}`);
    await this.before(op, path);
  }

  sos(id: string) {
    return this.docs.get(`sos_alerts/${id}`);
  }

  chunks(sosId: string) {
    return [...this.docs]
      .filter(([path]) => path.startsWith(`sos_alerts/${sosId}/chunks/`))
      .map(([, d]) => d as { seq: number; sha256: string; prevSha256: string | null; storagePath: string })
      .sort((a, b) => a.seq - b.seq);
  }

  owns(sosId: string) {
    return this.sos(sosId)?.driverId === this.uid;
  }

  count(prefix: string) {
    return this.log.filter((l) => l.startsWith(prefix)).length;
  }
}

// Sur globalThis : le même serveur doit survivre à vi.resetModules() (rechargement simulé).
const holder = globalThis as typeof globalThis & { __jasamBackend?: Backend };

export function resetBackend(): Backend {
  holder.__jasamBackend = new Backend();
  return holder.__jasamBackend;
}

export function backend(): Backend {
  return holder.__jasamBackend ?? resetBackend();
}

/** Erreur réseau ou serveur avec un code Firebase. */
export function firebaseError(code: string) {
  return Object.assign(new Error(code), { code });
}

const denied = () => firebaseError("permission-denied");
const unauthorized = () => firebaseError("storage/unauthorized");

interface Ref {
  path: string;
}

class GeoPoint {
  constructor(
    readonly latitude: number,
    readonly longitude: number,
  ) {}
}

export const firestoreModule = {
  GeoPoint,
  Timestamp: { fromMillis: (ms: number) => ({ toMillis: () => ms }) },
  serverTimestamp: () => "SERVER_TIMESTAMP",
  doc: (_db: unknown, ...segments: string[]): Ref => ({ path: segments.join("/") }),
  async setDoc({ path }: Ref, data: Data) {
    const b = backend();
    await b.run("setDoc", path);
    const [, sosId, sub] = path.split("/");
    if (b.docs.has(path) || b.refusedKeys.some((k) => k in data)) throw denied();
    if (sub ? !b.owns(sosId) : data.driverId !== b.uid) throw denied();
    b.docs.set(path, data);
    b.after("setDoc", path);
  },
  async updateDoc({ path }: Ref, patch: Data) {
    const b = backend();
    await b.run("updateDoc", path);
    const current = b.docs.get(path);
    if (!current) throw firebaseError("not-found");
    if (current.driverId !== b.uid) throw denied();
    if ("driverTelephone" in patch && current.status === "closed") throw denied();
    b.docs.set(path, { ...current, ...patch });
    b.after("updateDoc", path);
  },
  async getDoc({ path }: Ref) {
    const b = backend();
    await b.run("getDoc", path);
    if (!b.owns(path.split("/")[1])) throw denied();
    const data = b.docs.get(path);
    return { exists: () => !!data, data: () => data };
  },
};

export const storageModule = {
  ref: (_storage: unknown, path: string): Ref => ({ path }),
  async uploadBytes({ path }: Ref, blob: Blob, meta: { contentType: string; customMetadata: Record<string, string> }) {
    const b = backend();
    await b.run("uploadBytes", path);
    if (!b.owns(path.split("/")[1]) || b.files.has(path)) throw unauthorized();
    b.files.set(path, { blob, ...meta });
    b.after("uploadBytes", path);
  },
  async getMetadata({ path }: Ref) {
    const b = backend();
    await b.run("getMetadata", path);
    const file = b.files.get(path);
    if (!b.owns(path.split("/")[1])) throw unauthorized();
    if (!file) throw firebaseError("storage/object-not-found");
    return { customMetadata: file.customMetadata };
  },
};

export const firebaseLibModule = {
  fb: () => ({ db: {}, storage: {} }),
};

export const sessionModule = {
  ensureUser: async () => ({ uid: backend().uid }),
};
