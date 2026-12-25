import { describe, expect, it } from "vitest";
import { sosMessage } from "./telegram.js";

const at = new Date("2026-12-25T13:07:00Z"); // 14:07 au Cameroun
const last = "\n\nLe premier avocat qui clique sur « Je prends » est assigné.";

describe("sosMessage", () => {
  it("annonce la ville, l'heure et le type d'agent", () => {
    expect(sosMessage({ city: "Yaoundé", scope: "city", authority: "POLICE", at })).toBe(
      `🚨 *Nouveau SOS à Yaoundé* (14:07)\nContrôle : Police Nationale${last}`,
    );
  });

  it("annonce l'élargissement et l'absence de ville", () => {
    expect(sosMessage({ city: "Kribi", scope: "country", authority: null, at })).toBe(
      `🚨 *Nouveau SOS à Kribi, aucun avocat joint sur place (alerte nationale)* (14:07)${last}`,
    );
    expect(sosMessage({ city: null, scope: "country", authority: null, at })).toBe(
      `🚨 *Nouveau SOS, ville non précisée (alerte nationale)* (14:07)${last}`,
    );
  });

  it.each(["[clic](https://x.tld)", "https://x.tld", "constructor", "__proto__", {}, 12])("omet le type d'agent %j", (authority) => {
    expect(sosMessage({ city: null, scope: "country", authority, at })).not.toContain("Contrôle");
  });
});
