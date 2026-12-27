import type { Firestore } from "firebase-admin/firestore";
import { describe, expect, it, vi } from "vitest";
import { closeFalseSos, releaseSos, runRealert, wasReleased, type Actor } from "./release.js";
import type { AlertDeps } from "./sosAlert.js";
import { FakeFirestore } from "./testing/fakeFirestore.js";

const taken = {
  status: "taken",
  driverId: "drv",
  lawyerId: "law",
  lawyerNom: "Me A",
  lawyerTelephone: "+237600000000",
  takenAt: 1,
  openedAt: 2,
  notifiedAt: 3,
  notifiedCount: 1,
  alertScope: "city",
  ville: "Douala",
  notes: "privé",
};

const user = (uid: string, role?: string): Actor => ({ kind: "user", uid, role });

function setup(patch: Record<string, unknown> = {}) {
  const fake = new FakeFirestore();
  fake.seed("sos_alerts/a", { ...taken, ...patch });
  fake.seed("lawyers/law", { verifie: true });
  const audit = () => fake.paths("sos_audit").map((p) => fake.data(p)!);
  return { fake, db: fake as unknown as Firestore, audit };
}

describe("remise à disposition", () => {
  it.each([
    ["driver", user("drv")],
    ["lawyer", user("law", "lawyer")],
    ["admin", user("boss", "admin")],
  ])("à la demande de : %s", async (by, actor) => {
    const t = setup();
    expect(await releaseSos(t.db, "a", actor)).toEqual({ released: true });
    expect(t.fake.data("sos_alerts/a")).toMatchObject({ status: "open", lawyerId: null, excludedLawyerIds: ["law"] });
    expect(Object.keys(t.fake.data("sos_alerts/a")!).filter((k) => /lawyer[NT]|takenAt|openedAt|notified|notes/.test(k))).toEqual([]);
    expect(t.fake.data("sos_alerts/a/lawyer_notes/law")?.text).toBe("privé");
    expect(t.audit()).toMatchObject([{ type: "release", by, previousLawyerId: "law" }]);
    expect(t.audit()[0].byUid).toBe(by === "admin" ? "boss" : undefined);
  });

  it.each([
    ["un autre conducteur", user("x")],
    ["un autre avocat", user("x", "lawyer")],
    ["l'assigné sans rôle", user("law")],
  ])("est refusée à %s", async (_, actor) => {
    const t = setup();
    await expect(releaseSos(t.db, "a", actor)).rejects.toMatchObject({ code: "permission-denied" });
    expect(t.fake.data("sos_alerts/a")?.status).toBe("taken");
  });

  it("est refusée à l'avocat retiré", async () => {
    const t = setup();
    t.fake.seed("lawyers/law", { verifie: false });
    await expect(releaseSos(t.db, "a", user("law", "lawyer"))).rejects.toMatchObject({ code: "permission-denied" });
  });

  it("est sans effet la seconde fois, et refusée sur un dossier clos", async () => {
    const t = setup();
    await releaseSos(t.db, "a", user("drv"));
    expect(await releaseSos(t.db, "a", user("drv"))).toEqual({ released: false });
    expect(t.audit()).toHaveLength(1);
    const closed = setup({ status: "closed" });
    await expect(releaseSos(closed.db, "a", user("drv"))).rejects.toMatchObject({ code: "failed-precondition" });
    await expect(releaseSos(closed.db, "zz", user("drv"))).rejects.toMatchObject({ code: "not-found" });
  });

  it("n'écrase pas des notes déjà rangées", async () => {
    const t = setup();
    t.fake.seed("sos_alerts/a/lawyer_notes/law", { text: "neuf" });
    await releaseSos(t.db, "a", user("drv"));
    expect(t.fake.data("sos_alerts/a/lawyer_notes/law")?.text).toBe("neuf");
    expect(t.audit()[0].previousNotes).toBe("privé");
  });

  it("n'annule pas une clôture survenue pendant la demande", async () => {
    const t = setup();
    t.fake.beforeCommit = () => t.fake.seed("sos_alerts/a", { ...taken, status: "closed" });
    await expect(releaseSos(t.db, "a", user("drv"))).rejects.toMatchObject({ code: "failed-precondition" });
    expect(t.fake.data("sos_alerts/a")?.status).toBe("closed");
  });
});

describe("limite du conducteur (D3)", () => {
  const T = Date.UTC(2026, 11, 27, 9, 0, 30);
  const TEN = 10 * 60 * 1000;
  const retake = (t: ReturnType<typeof setup>) =>
    t.fake.seed("sos_alerts/a", { ...t.fake.data("sos_alerts/a"), status: "taken", lawyerId: "law2" });

  it("refuse avant 10 minutes avec l'heure du prochain essai, puis accepte", async () => {
    const t = setup();
    await releaseSos(t.db, "a", user("drv"), T);
    retake(t);
    await expect(releaseSos(t.db, "a", user("drv"), T + TEN - 1)).rejects.toMatchObject({
      code: "resource-exhausted",
      message: expect.stringContaining("10:11"), // heure du Cameroun, minute supérieure
      details: { retryAt: T + TEN },
    });
    expect(t.fake.data("sos_alerts/a")?.status).toBe("taken");
    expect(await releaseSos(t.db, "a", user("drv"), T + TEN)).toEqual({ released: true });
    expect(t.fake.data("sos_alerts/a")?.excludedLawyerIds).toEqual(["law", "law2"]);
  });

  it.each([user("boss", "admin"), user("law2", "lawyer")])("ne limite pas %o", async (actor) => {
    const t = setup();
    t.fake.seed("lawyers/law2", { verifie: true });
    await releaseSos(t.db, "a", user("drv"), T);
    retake(t);
    expect(await releaseSos(t.db, "a", actor, T + 1)).toEqual({ released: true });
  });
});

describe("faux SOS", () => {
  it.each(["open", "taken"])("clôt un SOS %s avec trace, une seule fois", async (status) => {
    const t = setup({ status });
    expect(await closeFalseSos(t.db, "a", "boss")).toEqual({ closed: true });
    expect(await closeFalseSos(t.db, "a", "boss")).toEqual({ closed: false });
    expect(t.fake.data("sos_alerts/a")?.status).toBe("closed");
    expect(t.audit()).toMatchObject([{ type: "close_false", byUid: "boss", previousStatus: status }]);
  });
});

describe("relance de l'alerte", () => {
  const open = { status: "open", lawyerId: null, ville: "Douala", alertScope: "city" };

  function deps(current: Record<string, unknown>): AlertDeps {
    return {
      readSos: async () => current,
      findLawyers: vi.fn(async (city) => [{ id: "law", telegramChatId: "1" }, ...(city ? [] : [{ id: "y", telegramChatId: "2" }])]),
      send: vi.fn(async () => {}),
      writeCountryScope: vi.fn(async () => {}),
      writeResult: vi.fn(async () => {}),
      logError: vi.fn(),
    };
  }

  it("ne réagit qu'au passage de pris à ouvert", () => {
    expect(wasReleased({ status: "taken" }, open)).toBe(true);
    expect(wasReleased(undefined, open)).toBe(false);
    expect(wasReleased(open, open)).toBe(false);
    expect(wasReleased({ status: "taken" }, { status: "closed" })).toBe(false);
  });

  it("exclut les avocats écartés et élargit s'il n'y en avait pas d'autre dans la ville", async () => {
    const d = deps(open);
    await runRealert({ ...open, excludedLawyerIds: ["law"] }, d);
    expect(d.send).toHaveBeenCalledTimes(1);
    expect(d.send).toHaveBeenCalledWith("2", expect.any(String));
    expect(d.writeResult).toHaveBeenCalledWith("country", 1);
  });

  it.each([{ status: "taken" }, { ...open, notifiedAt: 1 }])("est sans effet : %o", async (current) => {
    const d = deps(current);
    expect(await runRealert(open, d)).toBeNull();
    expect(d.send).not.toHaveBeenCalled();
  });
});
