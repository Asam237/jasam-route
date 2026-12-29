import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({ request: vi.fn(), watch: vi.fn() }));
vi.mock("./api", () => ({ request: fake.request, send: vi.fn(), untilReachable: (_key: string, op: () => Promise<unknown>) => op() }));
vi.mock("./account", () => ({ currentAccount: () => null }));
vi.mock("./live", () => ({ watch: fake.watch }));
vi.mock("./session", () => ({ ensureUser: vi.fn() }));
vi.mock("./errors", () => ({ reportError: vi.fn() }));

const { importInfractions, saveNotes, takeSos, watchLawyer, watchOpenSos, watchSos } = await import("./db");

beforeEach(() => {
  fake.request.mockReset().mockResolvedValue({ ok: true });
  fake.watch.mockReset();
});

describe("données de l'avocat", () => {
  it("tableau : fiches publiques de la ville demandée, dates converties", () => {
    const cb = vi.fn();
    watchOpenSos("Yaoundé", 30, cb);
    const [path, topics, answer] = fake.watch.mock.calls[0];
    expect([path, topics]).toEqual(["board?ville=Yaound%C3%A9&size=30", ["board"]]);
    answer({ list: [{ id: "s1", ville: "", authority: null, alertScope: null, createdAt: 5 }], hasMore: true });
    const [[sos], hasMore] = cb.mock.calls[0];
    expect(sos.createdAt.toMillis()).toBe(5);
    expect(sos).toMatchObject({ id: "s1", authority: null });
    expect("alertScope" in sos).toBe(false);
    expect(hasMore).toBe(true);
  });

  it("dossier : absent se distingue de nul seulement là où cela compte", () => {
    const cb = vi.fn();
    watchSos("s1", cb);
    fake.watch.mock.calls[0][2]({ id: "s1", lawyerId: null, lawyerNom: null, position: null, takenAt: null, createdAt: 1 });
    expect(cb.mock.calls[0][0]).toEqual({ id: "s1", lawyerId: null, position: null, createdAt: expect.anything() });
  });

  it("fiche absente : null", () => {
    const cb = vi.fn();
    watchLawyer("l1", cb);
    fake.watch.mock.calls[0][2](null);
    expect(cb).toHaveBeenCalledWith(null);
  });

  it("« Je prends » : une seule demande, l'erreur remonte telle quelle", async () => {
    await takeSos("s1");
    expect(fake.request).toHaveBeenCalledWith("POST", "sos/s1/take", { json: undefined });
    fake.request.mockRejectedValue({ code: "already-taken" });
    await expect(takeSos("s1")).rejects.toEqual({ code: "already-taken" });
  });

  it("notes bornées à 4000 caractères ; import par lots de 100", async () => {
    await saveNotes("s1", "x".repeat(4100));
    expect(fake.request).toHaveBeenCalledWith("PUT", "sos/s1/note", { json: { text: "x".repeat(4000) } });
    fake.request.mockClear();
    await importInfractions(Array.from({ length: 250 }, () => ({})) as never);
    expect(fake.request.mock.calls.map((c) => c[2].json.list.length)).toEqual([100, 100, 50]);
  });
});
