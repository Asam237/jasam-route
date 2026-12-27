/**
 * Firestore en mémoire pour les tests des services : transactions optimistes (rejouées si un document
 * lu a changé), lots atomiques, requêtes d'égalité. Ce fichier n'est importé par aucune fonction.
 */
import { FieldValue, Timestamp } from "firebase-admin/firestore";

type Data = Record<string, unknown>;
type Write = { op: "set" | "create" | "update" | "delete"; path: string; data?: Data; merge?: boolean };

export class FakeFirestore {
  private docs = new Map<string, Data>();
  private versions = new Map<string, number>();
  private updateTimes = new Map<string, Timestamp>();
  private autoId = 0;
  /** Horloge des écritures. */
  now = 1_000_000;
  /** Appelé entre les lectures d'une transaction et sa validation : sert à croiser deux exécutions. */
  beforeCommit?: () => Promise<void> | void;
  /** Fait échouer une écriture (simulation d'une interruption). */
  failWrite?: (path: string, op: Write["op"]) => boolean;

  seed(path: string, data: Data, updatedAtMs = this.now): void {
    this.docs.set(path, { ...data });
    this.updateTimes.set(path, Timestamp.fromMillis(updatedAtMs));
    this.bump(path);
  }

  data(path: string): Data | undefined {
    const d = this.docs.get(path);
    return d && { ...d };
  }

  paths(collectionPath: string): string[] {
    const depth = collectionPath.split("/").length + 1;
    return [...this.docs.keys()].filter((p) => p.startsWith(`${collectionPath}/`) && p.split("/").length === depth).sort();
  }

  doc(path: string): FakeRef {
    return new FakeRef(this, path);
  }

  collection(path: string): FakeQuery {
    return new FakeQuery(this, path);
  }

  nextId(): string {
    return `auto${++this.autoId}`;
  }

  version(path: string): number {
    return this.versions.get(path) ?? 0;
  }

  snapshot(ref: FakeRef) {
    const stored = this.data(ref.path);
    return {
      id: ref.id,
      ref,
      exists: stored !== undefined,
      updateTime: this.updateTimes.get(ref.path),
      data: () => stored,
      get: (field: string) => stored?.[field],
    };
  }

  batch() {
    const writes: Write[] = [];
    return { ...writer(writes), commit: async () => this.apply(writes) };
  }

  async runTransaction<T>(run: (tx: unknown) => Promise<T>): Promise<T> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const reads = new Map<string, number>();
      const writes: Write[] = [];
      const note = (path: string) => reads.set(path, this.version(path));
      const tx = {
        ...writer(writes),
        get: async (target: FakeRef | FakeQuery) => {
          if (writes.length) throw new Error("Firestore : lecture après écriture dans une transaction");
          if (target instanceof FakeRef) {
            note(target.path);
            return this.snapshot(target);
          }
          const result = await target.get();
          result.docs.forEach((d) => note(d.ref.path));
          return result;
        },
      };
      const value = await run(tx);
      const hook = this.beforeCommit;
      this.beforeCommit = undefined;
      await hook?.();
      if ([...reads].some(([path, version]) => this.version(path) !== version)) continue;
      this.apply(writes);
      return value;
    }
    throw new Error("Trop de conflits");
  }

  apply(writes: Write[]): void {
    for (const w of writes) {
      if (this.failWrite?.(w.path, w.op)) throw Object.assign(new Error("unavailable"), { code: 14 });
      if (w.op === "create" && this.docs.has(w.path)) throw Object.assign(new Error("already exists"), { code: 6 });
      if (w.op === "update" && !this.docs.has(w.path)) throw Object.assign(new Error("not found"), { code: 5 });
    }
    for (const w of writes) {
      this.bump(w.path);
      if (w.op === "delete") {
        this.docs.delete(w.path);
        continue;
      }
      const next: Data = w.op === "update" || w.merge ? { ...this.docs.get(w.path) } : {};
      for (const [key, value] of Object.entries(w.data ?? {})) {
        if (value instanceof FieldValue && value.isEqual(FieldValue.delete())) delete next[key];
        else if (value instanceof FieldValue) next[key] = Timestamp.fromMillis(this.now);
        else next[key] = value;
      }
      this.docs.set(w.path, next);
      this.updateTimes.set(w.path, Timestamp.fromMillis(this.now));
    }
  }

  private bump(path: string): void {
    this.versions.set(path, this.version(path) + 1);
  }
}

function writer(writes: Write[]) {
  return {
    set: (ref: FakeRef, data: Data, options?: { merge?: boolean }) => void writes.push({ op: "set", path: ref.path, data, merge: options?.merge }),
    create: (ref: FakeRef, data: Data) => void writes.push({ op: "create", path: ref.path, data }),
    update: (ref: FakeRef, data: Data) => void writes.push({ op: "update", path: ref.path, data }),
    delete: (ref: FakeRef) => void writes.push({ op: "delete", path: ref.path }),
  };
}

/** Comme Firestore : un champ absent ne répond à aucun filtre ; les dates se comparent par leur instant. */
function matches(actual: unknown, op: string, expected: unknown): boolean {
  if (op === "==") return actual === expected;
  if (!(actual instanceof Timestamp) || !(expected instanceof Timestamp)) return false;
  return op === ">" ? actual.toMillis() > expected.toMillis() : actual.toMillis() <= expected.toMillis();
}

export class FakeRef {
  constructor(
    private db: FakeFirestore,
    readonly path: string,
  ) {}
  get id() {
    return this.path.split("/").at(-1)!;
  }
  collection(name: string) {
    return new FakeQuery(this.db, `${this.path}/${name}`);
  }
  async get() {
    return this.db.snapshot(this);
  }
  async set(data: Data, options?: { merge?: boolean }) {
    this.db.apply([{ op: "set", path: this.path, data, merge: options?.merge }]);
  }
  async create(data: Data) {
    this.db.apply([{ op: "create", path: this.path, data }]);
  }
  async update(data: Data) {
    this.db.apply([{ op: "update", path: this.path, data }]);
  }
  async delete() {
    this.db.apply([{ op: "delete", path: this.path }]);
  }
}

export class FakeQuery {
  constructor(
    private db: FakeFirestore,
    private path: string,
    private filters: [string, string, unknown][] = [],
    private max = Infinity,
    private after?: string,
  ) {}
  doc(id?: string) {
    return new FakeRef(this.db, `${this.path}/${id ?? this.db.nextId()}`);
  }
  where(field: string, op: string, value: unknown) {
    if (op !== "==" && op !== "<=" && op !== ">") throw new Error("opérateur non simulé");
    return new FakeQuery(this.db, this.path, [...this.filters, [field, op, value]], this.max, this.after);
  }
  /** Seul l'ordre par identifiant est simulé. */
  orderBy(_field: unknown) {
    return this;
  }
  select(..._fields: string[]) {
    return this;
  }
  limit(n: number) {
    return new FakeQuery(this.db, this.path, this.filters, n, this.after);
  }
  startAfter(snap: { id: string }) {
    return new FakeQuery(this.db, this.path, this.filters, this.max, snap.id);
  }
  count() {
    return {
      get: async () => {
        const { size } = await this.get();
        return { data: () => ({ count: size }) };
      },
    };
  }
  async get() {
    const docs = this.db
      .paths(this.path)
      .map((p) => this.db.snapshot(new FakeRef(this.db, p)))
      .filter((s) => this.filters.every(([f, op, v]) => matches(s.get(f), op, v)) && (this.after === undefined || s.id > this.after))
      .slice(0, this.max);
    return { docs, size: docs.length, empty: docs.length === 0 };
  }
}
