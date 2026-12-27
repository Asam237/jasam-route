/** Contrôles d'accès des fonctions appelables, telles qu'exportées par `index.ts`. */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "./testing/fakeFirestore.js";

const state = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock("firebase-admin/app", () => ({ initializeApp: () => ({}) }));
vi.mock("firebase-admin/firestore", async (original) => ({
  ...(await original<typeof import("firebase-admin/firestore")>()),
  getFirestore: () => state.db,
}));

type Callable = { run(request: unknown): Promise<unknown> };
let fns: Record<string, Callable>;
const fake = new FakeFirestore();

beforeAll(async () => {
  state.db = fake;
  fake.seed("sos_alerts/a", { status: "taken", driverId: "drv", lawyerId: "law" });
  fns = (await import("./index.js")) as unknown as Record<string, Callable>;
}, 30_000);

const call = (name: string, data: unknown, auth?: { uid: string; role?: string }) =>
  fns[name].run({ data, auth: auth && { uid: auth.uid, token: { role: auth.role } }, rawRequest: {} });

const ADMIN_ONLY = ["publishInfractions", "rebuildSosBoard", "closeFalseSos", "verifyLawyer"];
const ALL = [...ADMIN_ONLY, "releaseSos", "createTelegramLink", "unlinkTelegram", "claimAdmin", "deleteMyAccount"];

it.each(ALL)("%s refuse un appel sans session", async (name) => {
  await expect(call(name, { sosId: "a", uid: "law", approve: false })).rejects.toMatchObject({ code: "unauthenticated" });
});

describe("mauvais rôle", () => {
  it.each(ADMIN_ONLY.flatMap((name) => [undefined, "lawyer"].map((role) => [name, role])))("%s refuse le rôle %s", async (name, role) => {
    await expect(call(name!, { sosId: "a", uid: "law", approve: false }, { uid: "x", role })).rejects.toMatchObject({
      code: "permission-denied",
    });
  });

  it.each([undefined, "lawyer"])("releaseSos refuse un tiers (%s)", async (role) => {
    await expect(call("releaseSos", { sosId: "a" }, { uid: "x", role })).rejects.toMatchObject({ code: "permission-denied" });
    expect(fake.data("sos_alerts/a")?.status).toBe("taken");
  });

  it("Telegram : réservé à la fiche de l'appelant", async () => {
    await expect(call("createTelegramLink", null, { uid: "drv" })).rejects.toMatchObject({ code: "failed-precondition" });
    await expect(call("unlinkTelegram", null, { uid: "drv" })).rejects.toMatchObject({ code: "not-found" });
  });

  it("claimAdmin refuse une adresse non déclarée", async () => {
    await expect(call("claimAdmin", null, { uid: "x" })).rejects.toMatchObject({ code: "permission-denied" });
  });
});

it.each([{}, { sosId: "a/b" }, { sosId: 3 }])("releaseSos refuse l'entrée %o", async (data) => {
  await expect(call("releaseSos", data, { uid: "drv" })).rejects.toMatchObject({ code: "invalid-argument" });
});
