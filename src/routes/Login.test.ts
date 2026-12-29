import { expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ useAuth: () => ({}) }));
const { safeNext } = await import("./Login");

it("après connexion, seulement une page de l'application", () => {
  expect(safeNext("/avocat/dossier/x")).toBe("/avocat/dossier/x");
  for (const bad of [null, "", "avocat", "//evil.test", "/\\evil.test", "/a\\b", "https://evil.test", "/\t/evil.test", "javascript:alert(1)"]) {
    expect(safeNext(bad), String(bad)).toBe("/profil");
  }
});
