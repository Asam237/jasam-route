import { beforeEach, describe, expect, it, vi } from "vitest";

interface Listener {
  target: string;
  next: (snap: unknown) => void;
  fail: (e: unknown) => void;
  stopped: boolean;
}

const fake = vi.hoisted(() => ({
  listeners: [] as Listener[],
  calls: [] as string[],
  writes: [] as { path: string; data: Record<string, unknown> }[],
  current: undefined as Record<string, unknown> | undefined,
  commitError: undefined as string | undefined,
}));

vi.mock("./firebase", () => ({ fb: () => ({ db: {}, storage: {}, functions: {} }) }));
vi.mock("./session", () => ({ ensureUser: vi.fn() }));
vi.mock("./errors", () => ({ reportError: vi.fn() }));
vi.mock("firebase/storage", () => ({ getBlob: vi.fn(), ref: vi.fn() }));
vi.mock("firebase/functions", () => ({ httpsCallable: (_f: unknown, name: string) => async (input: unknown) => ({ data: { name, input } }) }));
vi.mock("firebase/firestore", () => {
  const listen = (target: unknown, ...args: unknown[]) => {
    const [next, fail] = args.filter((a) => typeof a === "function") as [Listener["next"], Listener["fail"]];
    const listener: Listener = { target: JSON.stringify(target), next, fail, stopped: false };
    fake.listeners.push(listener);
    return () => {
      listener.stopped = true;
    };
  };
  return {
    collection: (_db: unknown, ...p: string[]) => p.join("/"),
    doc: (_db: unknown, ...p: string[]) => p.join("/"),
    query: (path: string, ...constraints: unknown[]) => ({ path, constraints }),
    where: (...w: unknown[]) => ["where", ...w],
    orderBy: (...o: unknown[]) => ["orderBy", ...o],
    limit: (n: number) => ["limit", n],
    onSnapshot: listen,
    serverTimestamp: () => "NOW",
    setDoc: async (path: string, data: Record<string, unknown>) => void fake.writes.push({ path, data }),
    updateDoc: vi.fn(),
    deleteDoc: vi.fn(),
    getDoc: vi.fn(),
    writeBatch: vi.fn(),
    async runTransaction(_db: unknown, run: (tx: unknown) => Promise<void>) {
      const pending: typeof fake.writes = [];
      await run({
        get: async (path: string) => {
          fake.calls.push(`get ${path}`);
          return { data: () => fake.current };
        },
        update: (path: string, data: Record<string, unknown>) => {
          fake.calls.push(`update ${path}`);
          pending.push({ path, data });
        },
      });
      if (fake.commitError) throw Object.assign(new Error(fake.commitError), { code: fake.commitError });
      fake.writes.push(...pending);
    },
  };
});

const { closeFalseSos, releaseSos, saveNotes, takeSos, watchLawyerNote, watchOpenSos } = await import("./db");

beforeEach(() => {
  fake.listeners.length = 0;
  fake.calls.length = 0;
  fake.writes.length = 0;
  fake.current = undefined;
  fake.commitError = undefined;
});

const docs = (...items: [string, number][]) => ({
  docs: items.map(([id, ms]) => ({ id, data: () => ({ ville: "Douala", createdAt: { toMillis: () => ms } }) })),
});

describe("tableau des SOS libres", () => {
  const watch = (size = 30) => {
    const cb = vi.fn();
    const onError = vi.fn();
    const stop = watchOpenSos("Douala", size, cb, onError);
    const last = () => {
      const [list, hasMore] = cb.mock.lastCall as [{ id: string }[], boolean];
      return { ids: list.map((s) => s.id), hasMore };
    };
    return { cb, onError, stop, last };
  };

  it("lit sos_board seulement : ville et ville vide, puis alertes nationales", () => {
    watch();
    const [city, country] = fake.listeners.map((l) => l.target);
    expect(city).toContain('"path":"sos_board"');
    expect(city).toContain('["where","ville","in",["Douala",""]]');
    expect(country).toContain('["where","alertScope","==","country"]');
    expect(fake.listeners.some((l) => l.target.includes("sos_alerts"))).toBe(false);
  });

  it("fusionne sans doublon, du plus récent au plus ancien, après les deux réponses", () => {
    const { cb, last } = watch();
    fake.listeners[0].next(docs(["a", 30], ["b", 10]));
    expect(cb).not.toHaveBeenCalled();
    fake.listeners[1].next(docs(["c", 20], ["a", 30]));
    expect(last()).toEqual({ ids: ["a", "c", "b"], hasMore: false });
  });

  it("signale qu'il en reste quand une écoute atteint la limite", () => {
    const { last } = watch(2);
    fake.listeners[0].next(docs(["a", 30], ["b", 10]));
    fake.listeners[1].next(docs());
    expect(last().hasMore).toBe(true);
  });

  it("une écoute en échec ne masque pas l'autre", () => {
    const { onError, last } = watch();
    fake.listeners[1].fail({ code: "failed-precondition" });
    fake.listeners[0].next(docs(["a", 1]));
    expect(onError).toHaveBeenCalledOnce();
    expect(last().ids).toEqual(["a"]);
  });

  it("deux échecs : aucune liste vide trompeuse ; l'arrêt coupe les deux écoutes", () => {
    const { cb, stop } = watch();
    fake.listeners.forEach((l) => l.fail({ code: "permission-denied" }));
    expect(cb).not.toHaveBeenCalled();
    stop();
    expect(fake.listeners.every((l) => l.stopped)).toBe(true);
  });
});

describe("Je prends", () => {
  const lawyer = { uid: "l1", nom: "Me Test", telephone: "+237600000000" };

  it("écrit sans lecture préalable, avec l'identité donnée", async () => {
    await takeSos("s1", lawyer);
    expect(fake.calls).toEqual(["update sos_alerts/s1"]);
    expect(fake.writes[0].data).toEqual({
      status: "taken",
      lawyerId: "l1",
      lawyerNom: "Me Test",
      lawyerTelephone: "+237600000000",
      takenAt: "NOW",
    });
  });

  it.each(["permission-denied", "not-found"])("%s : le SOS n'est plus libre", async (code) => {
    fake.commitError = code;
    await expect(takeSos("s1", lawyer)).rejects.toMatchObject({ code: "already-taken" });
  });

  it("hors ligne : l'erreur réseau remonte telle quelle", async () => {
    fake.commitError = "unavailable";
    await expect(takeSos("s1", lawyer)).rejects.toMatchObject({ code: "unavailable" });
  });

  it("admin : lit d'abord et n'écrase pas une prise", async () => {
    fake.current = { status: "taken", lawyerId: "autre" };
    await expect(takeSos("s1", lawyer, { readFirst: true })).rejects.toMatchObject({ code: "already-taken" });
    expect(fake.writes).toEqual([]);
    fake.current = { status: "open", lawyerId: null };
    await takeSos("s1", lawyer, { readFirst: true });
    expect(fake.writes).toHaveLength(1);
  });
});

describe("notes de l'avocat", () => {
  it("écrites dans lawyer_notes, bornées à 4000 caractères, jamais dans le SOS", async () => {
    await saveNotes("s1", "l1", "x".repeat(4100));
    expect(fake.writes).toEqual([{ path: "sos_alerts/s1/lawyer_notes/l1", data: { text: "x".repeat(4000), updatedAt: "NOW" } }]);
  });

  it("absence annoncée seulement si le serveur la confirme", () => {
    const cb = vi.fn();
    watchLawyerNote("s1", "l1", cb);
    const snap = (fromCache: boolean, text?: string) => ({
      exists: () => text !== undefined,
      data: () => ({ text }),
      metadata: { fromCache },
    });
    fake.listeners[0].next(snap(true));
    expect(cb).not.toHaveBeenCalled();
    fake.listeners[0].next(snap(false));
    expect(cb).toHaveBeenLastCalledWith(null);
    fake.listeners[0].next(snap(true, "ancienne"));
    expect(cb).toHaveBeenLastCalledWith("ancienne");
  });
});

describe("fonctions serveur", () => {
  it("appelle releaseSos et closeFalseSos avec l'identifiant", async () => {
    await expect(releaseSos({ sosId: "s1" })).resolves.toEqual({ name: "releaseSos", input: { sosId: "s1" } });
    await expect(closeFalseSos({ sosId: "s1" })).resolves.toEqual({ name: "closeFalseSos", input: { sosId: "s1" } });
  });
});
