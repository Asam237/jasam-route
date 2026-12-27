import { Timestamp, type Firestore } from "firebase-admin/firestore";
import { describe, expect, it, vi } from "vitest";
import { SOS_PER_HOUR_ALERT, UNANSWERED_AFTER_MS } from "./limits.js";
import { FakeFirestore } from "./testing/fakeFirestore.js";
import { checkSosFlood, checkUnanswered, runWatch, syncUnopened, type WatchDeps } from "./watch.js";

const NOW = 10_000_000;
const HOUR = 60 * 60 * 1000;

function setup() {
  const fake = new FakeFirestore();
  const db = fake as unknown as Firestore;
  const deps = { alertTeam: vi.fn<NonNullable<WatchDeps["alertTeam"]>>(async () => {}), logError: vi.fn() };
  const take = async (id: string, takenAtMs: number, patch: Record<string, unknown> = {}) => {
    fake.seed(`sos_alerts/${id}`, { status: "taken", lawyerId: "law", takenAt: Timestamp.fromMillis(takenAtMs), ...patch });
    await syncUnopened(db, id);
  };
  const sos = (n: number, at: number, prefix = "s") => {
    for (let i = 0; i < n; i++) fake.seed(`sos_alerts/${prefix}${i}`, { createdAt: Timestamp.fromMillis(at) });
  };
  return { fake, db, deps, take, sos };
}

const late = NOW - UNANSWERED_AFTER_MS;

describe("dossiers sans réponse", () => {
  it("compte seulement après 10 minutes, sans attendre une nouvelle prise", async () => {
    const t = setup();
    for (const id of ["a", "b", "c"]) await t.take(id, late + 1);
    await checkUnanswered(t.db, t.deps, NOW);
    expect(t.deps.alertTeam).not.toHaveBeenCalled();
    await checkUnanswered(t.db, t.deps, NOW + 1);
    expect(t.deps.alertTeam).toHaveBeenCalledTimes(1);
    expect(t.deps.alertTeam.mock.calls[0][0]).toContain("3 dossiers");
  });

  it("ne répète l'alerte que si un dossier s'ajoute", async () => {
    const t = setup();
    for (const id of ["a", "b", "c"]) await t.take(id, late);
    await checkUnanswered(t.db, t.deps, NOW);
    await syncUnopened(t.db, "a"); // nouvelle écriture sans changement : la marque reste
    await checkUnanswered(t.db, t.deps, NOW);
    expect(t.deps.alertTeam).toHaveBeenCalledTimes(1);
    await t.take("d", late);
    await checkUnanswered(t.db, t.deps, NOW);
    expect(t.deps.alertTeam).toHaveBeenCalledTimes(2);
    expect(t.deps.alertTeam).toHaveBeenLastCalledWith(expect.stringContaining("4 dossiers"), "d");
  });

  it.each([{ openedAt: 1 }, { status: "closed" }, { status: "open", lawyerId: null }])("oublie un dossier : %o", async (patch) => {
    const t = setup();
    await t.take("a", late);
    expect(t.fake.data("unopened_takes/a")).toBeDefined();
    await t.take("a", late, patch);
    expect(t.fake.data("unopened_takes/a")).toBeUndefined();
  });

  it("retente après un envoi en échec", async () => {
    const t = setup();
    for (const id of ["a", "b", "c"]) await t.take(id, late);
    t.deps.alertTeam.mockRejectedValueOnce(new Error("down"));
    await checkUnanswered(t.db, t.deps, NOW);
    await checkUnanswered(t.db, t.deps, NOW);
    expect(t.deps.alertTeam).toHaveBeenCalledTimes(2);
  });
});

describe("afflux de SOS", () => {
  it("prévient à partir de 20 par heure, une fois par épisode", async () => {
    const t = setup();
    t.sos(SOS_PER_HOUR_ALERT - 1, NOW);
    await checkSosFlood(t.db, t.deps, NOW);
    expect(t.deps.alertTeam).not.toHaveBeenCalled();
    t.sos(1, NOW, "x");
    await checkSosFlood(t.db, t.deps, NOW);
    await checkSosFlood(t.db, t.deps, NOW + 1);
    expect(t.deps.alertTeam).toHaveBeenCalledTimes(1);
    await checkSosFlood(t.db, t.deps, NOW + HOUR); // fin de l'épisode
    t.sos(SOS_PER_HOUR_ALERT, NOW + 2 * HOUR, "y");
    await checkSosFlood(t.db, t.deps, NOW + 2 * HOUR);
    expect(t.deps.alertTeam).toHaveBeenCalledTimes(2);
  });

  it("un envoi en échec est retenté et n'empêche pas l'autre contrôle", async () => {
    const t = setup();
    t.sos(SOS_PER_HOUR_ALERT, NOW);
    for (const id of ["a", "b", "c"]) await t.take(id, late);
    t.deps.alertTeam.mockImplementation(async (message) => {
      if (message.includes("Afflux")) throw new Error("down");
    });
    await runWatch(t.db, t.deps, NOW);
    await runWatch(t.db, t.deps, NOW);
    expect(t.deps.alertTeam.mock.calls.filter(([m]) => m.includes("Afflux"))).toHaveLength(2);
    expect(t.deps.alertTeam.mock.calls.filter(([m]) => m.includes("non ouverts"))).toHaveLength(1);
  });
});
