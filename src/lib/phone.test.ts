import { describe, expect, it } from "vitest";
import { formatPhone, isValidPhone, telHref, toIntl, waHref } from "./phone";

describe("numéros camerounais", () => {
  it("ajoute l'indicatif +237 à un numéro local", () => {
    expect(toIntl("6 99 00 00 00")).toBe("+237699000000");
  });
  it("accepte 00237 et 237", () => {
    expect(toIntl("00237699000000")).toBe("+237699000000");
    expect(toIntl("237699000000")).toBe("+237699000000");
  });
  it("garde un numéro international", () => {
    expect(toIntl("+33612345678")).toBe("+33612345678");
  });
  it("rejette un numéro trop court", () => {
    expect(toIntl("123")).toBeNull();
    expect(isValidPhone("123")).toBe(false);
    expect(isValidPhone("")).toBe(true);
  });
  it("construit les liens d'appel", () => {
    expect(telHref("699000000")).toBe("tel:+237699000000");
    expect(waHref("699000000")).toBe("https://wa.me/237699000000");
  });
  it("formate pour l'affichage", () => {
    expect(formatPhone("699000000")).toBe("+237 6 99 00 00 00");
  });
});
