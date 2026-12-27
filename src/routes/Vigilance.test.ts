import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("@/sos/vigilance", () => ({
  useVigilance: () => state.current,
  endVigilance: vi.fn(),
  resumeVigilance: vi.fn(),
  startVigilance: vi.fn(),
  triggerSos: vi.fn(),
}));
vi.mock("@/sos/useSosProgress", () => ({ useSosProgress: () => ({ view: null, local: undefined }) }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ profile: null }) }));
vi.mock("@/components/toast", () => ({ useToast: () => ({}) }));
vi.mock("@/audio/recorder", () => ({ isRecordingSupported: () => true }));

const { default: Vigilance, endMessage } = await import("./Vigilance");

const recovered = {
  controlId: "c1",
  startedAt: 0,
  durationMs: 192_000,
  lastSoundAt: new Date(2026, 0, 1, 14, 7).getTime(),
  authority: null,
  sosId: null as string | null,
};

const render = (patch: Record<string, unknown> = {}) => {
  state.current = {
    phase: "recovered",
    recorderState: "idle",
    startedAt: null,
    sosId: null,
    error: null,
    protection: "on",
    recovered,
    ...patch,
  };
  return renderToStaticMarkup(createElement(MemoryRouter, null, createElement(Vigilance))).replace(/&#x27;/g, "'");
};

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined); // useLayoutEffect en rendu serveur
});

describe("écran « audio récupéré »", () => {
  it("durée, heure du dernier son, Reprendre, SOS et Terminer", () => {
    const html = render();
    expect(html).toContain("Audio récupéré : 03:12, jusqu'à 14:07");
    expect(html).toContain("Rien n'est capté depuis.");
    expect(html).toContain("Reprendre");
    expect(html).toContain("Terminer efface l'audio récupéré.");
    expect(html).toContain("SOS : maintenir appuyé 3 secondes");
    expect(html).not.toContain("REC");
    expect(html).not.toContain("Ne fermez pas");
  });

  it("micro refusé : message persistant, audio conservé", () => {
    const html = render({ error: { name: "NotAllowedError" } });
    expect(html).toContain("Micro refusé");
    expect(html).toContain("L'audio récupéré est conservé.");
    expect(html).toContain("Réessayer");
  });

  it("SOS en cours d'envoi sans micro : pas d'écran d'enregistrement", () => {
    const html = render({ phase: "sending" });
    expect(html).toContain("INTERROMPU");
    expect(html).toContain("Enregistrement du SOS…");
    expect(html).not.toContain("REC");
  });

  it("SOS déjà déclenché : micro arrêté, état du SOS, pas de second SOS", () => {
    const html = render({ recovered: { ...recovered, sosId: "s1" } });
    expect(html).toContain("le micro est arrêté");
    expect(html).toContain("sera envoyé");
    expect(html).toContain('href="/sos/s1"');
    expect(html).not.toContain("maintenir appuyé");
    expect(html).not.toContain("Terminer efface");
  });

  it("durée nulle : ni « 00:00 » ni audio promis", () => {
    const empty = { ...recovered, durationMs: 0, lastSoundAt: null };
    expect(render({ recovered: empty })).toContain("Aucun son n'a été retrouvé.");
    const sent = render({ recovered: { ...empty, sosId: "s1" } });
    expect(sent).not.toContain("00:00");
    expect(sent).not.toContain("L'audio capté avant");
  });

  it("sauvegarde indisponible : ne pas fermer l'application", () => {
    expect(render({ protection: "off" })).toContain("Ne fermez pas l'application");
  });

  it("« effacé » seulement si c'est vrai", () => {
    expect(endMessage(true, true)).toContain("a été effacé");
    expect(endMessage(false, true)).toBe("L'audio n'a pas pu être effacé de votre téléphone.");
    expect(endMessage(false, false)).not.toContain("a été effacé");
  });
});
