import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/sos/vigilance", () => ({ useVigilance: () => ({ phase: "idle" }), hasControlLock: async () => false }));
vi.mock("virtual:pwa-register/react", () => ({
  useRegisterSW: () => ({ needRefresh: [true, vi.fn()], updateServiceWorker: vi.fn() }),
}));

const { UpdatePrompt, canOfferUpdate } = await import("./UpdatePrompt");

describe("UpdatePrompt", () => {
  it("ne propose rien avant d'avoir vérifié les autres onglets", () => {
    expect(renderToStaticMarkup(createElement(UpdatePrompt))).toBe("");
  });

  it.each(["idle", "recovered"])("propose la mise à jour en phase %s", (phase) => {
    expect(canOfferUpdate({ phase, protection: "on" }, false)).toBe(true);
  });

  it.each(["starting", "recording", "sending", "live"])("ne propose rien en phase %s", (phase) => {
    expect(canOfferUpdate({ phase, protection: "on" }, false)).toBe(false);
  });

  it.each(["idle", "recovered"])("ne propose rien en phase %s si la sauvegarde manque ou si un autre onglet enregistre", (phase) => {
    expect(canOfferUpdate({ phase, protection: "off" }, false)).toBe(false);
    expect(canOfferUpdate({ phase, protection: "on" }, true)).toBe(false);
  });
});
