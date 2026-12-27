import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ useAuth: () => ({}) }));
vi.mock("./toast", () => ({ useToast: () => ({}) }));
vi.mock("@/sos/vigilance", () => ({ useVigilance: () => ({ phase: "idle" }), hasControlLock: async () => false }));

const { phoneStep, SosPhoneView } = await import("./SosPhone");
const { DeletionText, UnsentChoice, logoutWarnings, needsChoice } = await import("./AccountActions");
const { TelegramView, localExpiry } = await import("./TelegramAlerts");

const html = (node: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(node).replace(/&#x27;/g, "'");
const entry = (state: "pending" | "failed", reason?: "closed" | "refused") => ({
  sosId: "s1",
  telephone: "+237699000000",
  uid: "u",
  createdAt: 1,
  state,
  reason,
});

describe("numéro après le SOS", () => {
  const sources = { entry: null, dossier: "", local: "", closed: false };

  it.each([
    [{ entry: undefined }, "hidden"],
    [{}, "missing"],
    [{ closed: true }, "hidden"],
    [{ entry: entry("pending") }, "waiting"],
    [{ entry: entry("failed", "closed"), closed: true }, "closed-failure"],
    [{ entry: entry("failed", "refused") }, "refused"],
    [{ dossier: "+237699000000" }, "saved"],
    [{ dossier: undefined, local: "699000000" }, "with-sos"],
  ])("%o", (patch, kind) => {
    expect(phoneStep({ ...sources, ...patch }).kind).toBe(kind);
  });

  const noop = () => undefined;
  const view = (step: ReturnType<typeof phoneStep>, patch: object = {}) =>
    html(
      createElement(SosPhoneView, {
        step,
        online: true,
        editing: false,
        dismissed: false,
        value: "",
        error: null,
        busy: false,
        onChange: noop,
        onSubmit: noop,
        onEdit: noop,
        onCancel: noop,
        ...patch,
      }),
    );

  it("textes des états", () => {
    expect(view({ kind: "missing" })).toContain("Ajoutez votre numéro");
    expect(view({ kind: "missing" }, { dismissed: true })).toContain("Ajouter mon numéro");
    expect(view({ kind: "waiting", telephone: "+237699000000" }, { online: false })).toContain("Il sera joint au retour du réseau.");
    expect(view({ kind: "saved", telephone: "+237699000000" }, { justAdded: true })).toContain("Numéro ajouté au dossier : +237 6 99");
    expect(view({ kind: "closed-failure", telephone: "+237699000000" })).toContain("n'a pas été ajouté");
    expect(view({ kind: "refused", telephone: "+237699000000" })).toContain("Le serveur a refusé");
  });
});

describe("déconnexion et suppression", () => {
  const none = { sos: 0, segments: 0, phones: 0, otherAccountSegments: 0 };

  it("rien en attente : aucun avertissement ni choix", () => {
    expect(logoutWarnings(none)).toEqual([]);
    expect(needsChoice(none)).toBe(false);
  });

  it("SOS gardé, numéro effacé", () => {
    const text = logoutWarnings({ sos: 1, segments: 3, phones: 1, otherAccountSegments: 1 }).join(" ");
    expect(text).toContain("1 SOS pas encore envoyé : gardé");
    expect(text).toContain("2 segments audio en attente");
    expect(text).toContain("1 segment d'un autre compte");
    expect(text).toContain("effacé");
  });

  it("SOS non envoyé : envoyer d'abord ou supprimer aussi, sans option « garder »", () => {
    const markup = html(
      createElement(UnsentChoice, { pending: { ...none, sos: 1 }, discard: false, sending: false, onDiscard: () => 0, onSend: () => 0 }),
    );
    expect(markup).toContain("Envoyer d'abord");
    expect(markup).toContain("Supprimer aussi");
    expect(markup).not.toContain("Garder");
    expect(markup).not.toContain('checked=""');
    expect(needsChoice(null)).toBe(true);
  });

  it("option B : ce qui est retiré et ce qui est conservé", () => {
    const markup = html(createElement(DeletionText, { lawyer: false }));
    for (const text of ["votre position", "l'audio de vos SOS", "la ville, la date", "les notes de l'avocat", "pas anonymes"]) {
      expect(markup).toContain(text);
    }
  });
});

describe("Telegram", () => {
  const view = (patch: object) =>
    html(
      createElement(TelegramView, {
        ville: "Kribi",
        linked: false,
        bot: "bot",
        pending: null,
        now: 1000,
        busy: false,
        error: null,
        onCreate: () => 0,
        onUnlink: () => 0,
        ...patch,
      }),
    );

  it("lien à ouvrir en conversation privée, puis expiré", () => {
    const pending = { code: "abc", expiresAt: 2000, linkedBefore: null };
    expect(view({ pending })).toContain('href="https://t.me/bot?start=abc"');
    expect(view({ pending })).toContain("conversation privée");
    expect(view({ pending, now: 2000 })).toContain("Ce lien a expiré");
    expect(view({ pending, now: 2000 })).not.toContain("t.me");
  });

  it("relié : changer ou délier", () => {
    expect(view({ linked: true })).toContain("Changer de Telegram");
    expect(view({ linked: true })).toContain("Délier Telegram");
    expect(view({})).toContain("Relier Telegram");
  });

  it("horloge déréglée : le lien n'est pas déclaré expiré d'emblée", () => {
    expect(localExpiry(5000, 1_000_000)).toBe(1_000_000 + 15 * 60_000);
    expect(localExpiry(1_060_000, 1_000_000)).toBe(1_060_000);
  });
});
