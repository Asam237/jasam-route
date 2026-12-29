import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { freshPhone, reloadApp } from "@/test/app";
import { createHash } from "node:crypto";

const uidOf = (token: string) => createHash("sha256").update(`uid:${token}`).digest("hex").slice(0, 28);

type Module = typeof import("./account");
const openTab = async (): Promise<Module> => (reloadApp(), import("./account"));

beforeEach(() => {
  freshPhone();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("A2 : deux onglets et des appels simultanés donnent un seul compte", async () => {
  const [a, b] = [await openTab(), await openTab()];
  const all = await Promise.all([a.ensureAccount(), b.ensureAccount(), a.ensureAccount(), b.ensureAccount()]);
  expect(new Set(all.map((x) => x.token)).size).toBe(1);
  expect(all[0]).toMatchObject({ anonymous: true, role: "driver", token: expect.stringMatching(/^a[0-9a-f]{64}$/) });
});

it("survit au rechargement ; identifiant calculé comme sur le serveur", async () => {
  const first = await (await openTab()).ensureAccount();
  expect(first.uid).toBe(uidOf(first.token));
  expect(await (await openTab()).readAccount()).toEqual(first);
});

it("une session refusée n'efface pas le compte qui l'a remplacée", async () => {
  const tab = await openTab();
  const old = await tab.ensureAccount();
  await tab.setAccount({ ...old, token: "neuf" });
  await tab.setAccount(null, old.token);
  expect((await (await openTab()).readAccount())?.token).toBe("neuf");
  await tab.setAccount(null, "neuf");
  expect(await (await openTab()).readAccount()).toBeNull();
});

it("stockage indisponible : un compte existe quand même, stable pendant la session", async () => {
  vi.stubGlobal("indexedDB", undefined);
  const tab = await openTab();
  const first = await tab.ensureAccount();
  expect(await tab.ensureAccount()).toEqual(first);
});
