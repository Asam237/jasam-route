import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ phase: "idle" }));
vi.mock("@/sos/vigilance", () => ({ useVigilance: () => state }));
vi.mock("@/lib/errors", () => ({ reportError: vi.fn() }));

const { ErrorFallback } = await import("./ErrorBoundary");

describe("écran d'erreur général", () => {
  const render = (phase: string) => {
    state.phase = phase;
    return renderToStaticMarkup(createElement(ErrorFallback, { error: new Error("x"), onResume: vi.fn() }));
  };

  it.each(["recording", "sending", "live"])("phase %s : prévient que recharger coupe l'enregistrement", (phase) => {
    const html = render(phase);
    expect(html).toContain("interrompra l&#x27;enregistrement");
    expect(html).toContain("Continuer sans recharger");
    expect(html).not.toContain("Rechargez l");
  });

  it.each(["idle", "starting", "recovered"])("phase %s : écran habituel", (phase) => {
    const html = render(phase);
    expect(html).toContain("Rechargez l");
    expect(html).not.toContain("Continuer sans recharger");
  });
});
