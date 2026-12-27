import { describe, expect, it, vi } from "vitest";

vi.mock("@/sos/vigilance", () => ({ useVigilance: () => ({}) }));

const { controlStatus } = await import("./History");
const idle = { phase: "idle", controlId: null };

describe("contrôle sans fin dans l'historique", () => {
  it("en cours ici ou dans un autre onglet", () => {
    expect(controlStatus("c1", { phase: "live", controlId: "c1" }, undefined)).toBe("running");
    expect(controlStatus("c1", idle, new Set(["c1"]))).toBe("running");
  });

  it("interrompu : récupéré, ou que rien n'enregistre", () => {
    expect(controlStatus("c1", { phase: "recovered", controlId: "c1", recovered: { controlId: "c1" } }, new Set(["c1"]))).toBe("interrupted");
    expect(controlStatus("c1", idle, new Set())).toBe("interrupted");
  });

  it("autres onglets pas encore consultés : rien n'est affirmé", () => {
    expect(controlStatus("c1", idle, undefined)).toBeNull();
  });
});
