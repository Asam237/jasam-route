import type { Firestore } from "firebase-admin/firestore";
import { describe, expect, it, vi } from "vitest";
import { deleteAccount, type DeletionDeps } from "./account.js";
import { FakeAuth } from "./testing/fakeAuth.js";
import { FakeFirestore } from "./testing/fakeFirestore.js";

const sos = {
  driverId: "drv",
  driverNom: "Jean Test",
  driverTelephone: "+237600000000",
  plaque: "LT123AB",
  position: { latitude: 4, longitude: 9 },
  positionAccuracy: 5,
  ville: "Douala",
  lawyerId: null,
};

function setup() {
  const fake = new FakeFirestore();
  const auth = new FakeAuth();
  auth.add("drv");
  fake.seed("users/drv", { nom: "Jean Test" });
  fake.seed("sos_alerts/a", { ...sos, status: "open" });
  fake.seed("sos_alerts/b", { ...sos, status: "taken", lawyerId: "law" });
  fake.seed("sos_alerts/c", { ...sos, status: "closed" });
  fake.seed("sos_alerts/a/chunks/00000", { seq: 0, sha256: "x" });
  fake.seed("sos_alerts/other", { ...sos, driverId: "x", status: "open" });
  const deps: DeletionDeps = { notifyLawyer: vi.fn(async () => {}), logError: vi.fn() };
  const run = (uid = "drv") => deleteAccount(fake as unknown as Firestore, auth, uid, deps, 2);
  return { fake, auth, deps, run };
}

function expectDetached({ fake, auth }: ReturnType<typeof setup>) {
  for (const id of ["a", "b", "c"]) {
    expect(fake.data(`sos_alerts/${id}`)).toMatchObject({
      driverId: "",
      driverNom: "",
      driverTelephone: "",
      plaque: "",
      position: null,
      positionAccuracy: null,
      ville: "Douala",
    });
  }
  expect(fake.data("sos_alerts/a")?.status).toBe("closed");
  expect(fake.data("sos_alerts/b")).toMatchObject({ status: "taken", lawyerId: "law" });
  expect(fake.data("sos_alerts/a/chunks/00000")).toBeDefined();
  expect(fake.data("sos_alerts/other")?.driverId).toBe("x");
  expect(fake.data("users/drv")).toBeUndefined();
  expect(auth.users.has("drv")).toBe(false);
}

describe("conducteur", () => {
  it("détache ses SOS, clôt les ouverts, garde l'audio et prévient l'avocat", async () => {
    const t = setup();
    expect(await t.run()).toEqual({ detached: 3, closed: 1, released: 0 });
    expectDetached(t);
    expect(t.deps.notifyLawyer).toHaveBeenCalledWith("law", "b");
    expect(t.auth.calls).toEqual(["revokeRefreshTokens:drv", "deleteUser:drv"]);
    // Réponse perdue puis nouvel essai avec l'ancien jeton : succès.
    await expect(t.run()).resolves.toEqual({ detached: 0, closed: 0, released: 0 });
  });

  it.each(["users/drv", "sos_alerts/c"])("reprend après une interruption sur %s", async (path) => {
    const t = setup();
    t.fake.failWrite = (p) => p === path;
    await expect(t.run()).rejects.toThrow();
    expect(t.auth.users.has("drv")).toBe(true); // le compte reste, l'appel peut être relancé
    t.fake.failWrite = undefined;
    await t.run();
    expectDetached(t);
  });

  it.each(["revokeRefreshTokens", "deleteUser"] as const)("reprend après une interruption à %s", async (step) => {
    const t = setup();
    t.auth.fail = step;
    await expect(t.run()).rejects.toThrow();
    t.auth.fail = undefined;
    await t.run();
    expectDetached(t);
  });

  it("aboutit même si l'avocat ne peut pas être prévenu", async () => {
    const t = setup();
    t.deps.notifyLawyer = async () => Promise.reject(new Error("down"));
    await t.run();
    expectDetached(t);
  });
});

it("D6 : le dossier pris reste ouvert au suivi, détaché, et l'avocat est prévenu", async () => {
  const t = setup();
  await t.run();
  expect(t.fake.data("sos_alerts/b")).toMatchObject({ status: "taken", lawyerId: "law", driverId: "", driverNom: "", position: null });
  expect(t.fake.data("sos_alerts/b")).not.toHaveProperty("closedAt");
  expect(vi.mocked(t.deps.notifyLawyer).mock.calls).toEqual([["law", "b"]]);
});

describe("avocat", () => {
  it("rend ses dossiers en cours et supprime sa fiche", async () => {
    const t = setup();
    t.auth.add("law", "lawyer");
    t.fake.seed("lawyers/law", { verifie: true, disponible: true });
    t.fake.seed("telegram_link_codes/k", { lawyerId: "law" });
    expect(await t.run("law")).toEqual({ detached: 0, closed: 0, released: 1 });
    expect(t.fake.data("sos_alerts/b")).toMatchObject({ status: "open", lawyerId: null, driverNom: "Jean Test" });
    expect(t.fake.data("lawyers/law")).toBeUndefined();
    expect(t.fake.data("telegram_link_codes/k")).toBeUndefined();
    expect(t.fake.paths("sos_audit").map((p) => t.fake.data(p)!.by)).toEqual(["account_deletion"]);
    expect(t.auth.users.has("law")).toBe(false);
  });
});
