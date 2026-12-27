import type { Firestore } from "firebase-admin/firestore";
import { describe, expect, it } from "vitest";
import { lostApproval, releaseDossiers } from "./retirement.js";
import { FakeFirestore } from "./testing/fakeFirestore.js";

function setup(verifie = false) {
  const fake = new FakeFirestore();
  fake.seed("lawyers/law", { verifie, verifiedAt: 1 });
  for (const id of ["a", "b"]) fake.seed(`sos_alerts/${id}`, { status: "taken", lawyerId: "law", driverId: "drv" });
  fake.seed("sos_alerts/c", { status: "closed", lawyerId: "law" });
  return { fake, db: fake as unknown as Firestore };
}

describe("retrait d'un avocat (D1)", () => {
  it("se déclenche au retrait, pas au refus d'une demande", () => {
    expect(lostApproval({ verifie: true }, { verifie: false })).toBe(true);
    expect(lostApproval({ verifie: true }, undefined)).toBe(true);
    expect(lostApproval({ verifie: false, verifiedAt: 1 }, undefined)).toBe(true);
    expect(lostApproval({ verifie: false }, undefined)).toBe(false);
    expect(lostApproval({ verifie: true }, { verifie: true })).toBe(false);
    expect(lostApproval(undefined, { verifie: false })).toBe(false);
  });

  it("rend les dossiers en cours, pas les clos, et écarte l'avocat", async () => {
    const t = setup();
    expect(await releaseDossiers(t.db, "law", "retirement")).toBe(2);
    expect(t.fake.data("sos_alerts/a")).toMatchObject({ status: "open", lawyerId: null, excludedLawyerIds: ["law"] });
    expect(t.fake.data("sos_alerts/c")).toMatchObject({ status: "closed", lawyerId: "law" });
    expect(t.fake.paths("sos_audit").map((p) => t.fake.data(p)!.by)).toEqual(["retirement", "retirement"]);
  });

  it("reprend après une interruption", async () => {
    const t = setup();
    t.fake.failWrite = (path) => path === "sos_alerts/a";
    await expect(releaseDossiers(t.db, "law", "retirement")).rejects.toThrow();
    expect(t.fake.data("sos_alerts/b")?.status).toBe("open");
    t.fake.failWrite = undefined;
    expect(await releaseDossiers(t.db, "law", "retirement")).toBe(1);
    expect(await releaseDossiers(t.db, "law", "retirement")).toBe(0);
  });

  it("laisse ses dossiers à un avocat revalidé entre-temps", async () => {
    const t = setup(true);
    expect(await releaseDossiers(t.db, "law", "retirement")).toBe(0);
  });
});
