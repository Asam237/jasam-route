import type { Firestore } from "firebase-admin/firestore";
import { describe, expect, it } from "vitest";
import { FakeAuth } from "./testing/fakeAuth.js";
import { FakeFirestore } from "./testing/fakeFirestore.js";
import { approveLawyer, rejectLawyer } from "./verification.js";

const fiche = { nom: "Me A", verifie: true, disponible: true, verifiedAt: 1, telegramChatId: "42", telegramLinkCode: "c" };

function setup(patch: Record<string, unknown> = {}, role: string | null = "lawyer") {
  const fake = new FakeFirestore();
  const auth = new FakeAuth();
  const db = fake as unknown as Firestore;
  auth.add("u", role ?? undefined);
  fake.seed("lawyers/u", { ...fiche, ...patch });
  return { fake, db, auth };
}

function expectRetired({ fake, auth }: ReturnType<typeof setup>) {
  expect(auth.role("u")).toBeUndefined();
  expect(auth.calls).toContain("revokeRefreshTokens:u");
  expect(fake.data("lawyers/u")).toEqual({ nom: "Me A", verifie: false, disponible: false, verifiedAt: 1 });
  expect(fake.data("users/u")).toMatchObject({ role: "driver" });
}

describe("retrait", () => {
  it("retire le rôle, révoque, puis délie Telegram", async () => {
    const t = setup();
    await rejectLawyer(t.db, t.auth, "u");
    expect(t.auth.calls).toEqual(["setCustomUserClaims:u", "revokeRefreshTokens:u"]);
    expectRetired(t);
  });

  it.each(["setCustomUserClaims", "revokeRefreshTokens"] as const)("interrompu à %s puis rejoué", async (step) => {
    const t = setup();
    t.auth.fail = step;
    await expect(rejectLawyer(t.db, t.auth, "u")).rejects.toThrow();
    expect(t.fake.data("lawyers/u")?.verifie).toBe(true); // reste visible et retirable
    t.auth.fail = undefined;
    await rejectLawyer(t.db, t.auth, "u");
    expectRetired(t);
  });

  it("interrompu à l'écriture de la fiche puis rejoué : la révocation est refaite", async () => {
    const t = setup();
    t.fake.failWrite = () => true;
    await expect(rejectLawyer(t.db, t.auth, "u")).rejects.toThrow();
    expect(t.auth.role("u")).toBeUndefined();
    t.fake.failWrite = undefined;
    t.auth.calls = [];
    await rejectLawyer(t.db, t.auth, "u");
    expectRetired(t);
  });

  it("garde le rôle d'un admin", async () => {
    const t = setup({}, "admin");
    await rejectLawyer(t.db, t.auth, "u");
    expect(t.auth.role("u")).toBe("admin");
    expect(t.auth.calls).toEqual([]);
    expect(t.fake.data("lawyers/u")?.verifie).toBe(false);
  });
});

describe("refus d'une demande", () => {
  it("supprime la fiche sans déconnecter la personne", async () => {
    const t = setup({ verifie: false, }, null);
    t.fake.seed("lawyers/u", { nom: "Me A", verifie: false });
    await rejectLawyer(t.db, t.auth, "u");
    expect(t.fake.data("lawyers/u")).toBeUndefined();
    expect(t.auth.calls).toEqual([]);
  });

  it("répare un rôle orphelin, fiche absente comprise", async () => {
    const t = setup();
    await t.db.doc("lawyers/u").delete();
    await rejectLawyer(t.db, t.auth, "u");
    expect(t.auth.role("u")).toBeUndefined();
    await expect(rejectLawyer(t.db, t.auth, "u")).resolves.toBeUndefined();
  });

  it("aboutit si le compte n'existe plus", async () => {
    const t = setup();
    t.auth.users.clear();
    await rejectLawyer(t.db, t.auth, "u");
    expect(t.fake.data("lawyers/u")?.verifie).toBe(false);
    expect(t.fake.data("users/u")).toBeUndefined();
  });
});

describe("validation", () => {
  it("interrompue à l'écriture de la fiche puis rejouée", async () => {
    const t = setup({ verifie: false }, null);
    t.fake.failWrite = () => true;
    await expect(approveLawyer(t.db, t.auth, "u")).rejects.toThrow();
    expect(t.fake.data("lawyers/u")?.verifie).toBe(false);
    t.fake.failWrite = undefined;
    await approveLawyer(t.db, t.auth, "u");
    expect(t.auth.role("u")).toBe("lawyer");
    expect(t.fake.data("lawyers/u")?.verifie).toBe(true);
    expect(t.fake.data("users/u")).toMatchObject({ role: "lawyer" });
  });

  it("refuse une demande introuvable sans poser de rôle", async () => {
    const t = setup({}, null);
    t.auth.add("x");
    await expect(approveLawyer(t.db, t.auth, "x")).rejects.toMatchObject({ code: "not-found" });
    expect(t.auth.role("x")).toBeUndefined();
  });
});
