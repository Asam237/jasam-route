import { describe, expect, it } from "vitest";
import { planDriverSave, prepItems } from "./PrepCard";
import { micErrorMessage } from "./MicTest";

const driver = (over: Partial<{ telephone: string; ville: string; villeConfirmee: string }> = {}) => ({
  telephone: "",
  ville: "",
  villeConfirmee: "",
  ...over,
});
const inherited = driver({ telephone: "699000000", ville: "Douala" });
const state = { driver: driver(), micPermission: "prompt" as const, micTested: false, dismissed: [] };

describe("prepItems", () => {
  it("propose ce qui manque, dans l'ordre", () => {
    expect(prepItems(state)).toEqual(["telephone", "micro"]);
    expect(prepItems({ ...state, driver: driver({ ville: "Douala" }) })).toEqual(["telephone", "ville", "micro"]);
  });

  it("rien quand tout est prêt ou remis à plus tard", () => {
    expect(prepItems({ ...state, driver: driver({ telephone: "699000000" }), micPermission: "granted" })).toEqual([]);
    expect(prepItems({ ...state, dismissed: ["telephone", "micro"] })).toEqual([]);
  });

  it("micro : test déjà fait, refus, permission pas encore lue", () => {
    const d = driver({ telephone: "699000000" });
    expect(prepItems({ ...state, driver: d, micTested: true, micPermission: "unknown" })).toEqual([]);
    expect(prepItems({ ...state, driver: d, micTested: true, micPermission: "denied" })).toEqual(["micro"]);
    expect(prepItems({ ...state, driver: d, micPermission: undefined })).toEqual([]);
  });
});

describe("planDriverSave", () => {
  const plan = (telephone: string, ville: string | null, d = driver(), reason: "telephone" | "ville" = "telephone") =>
    planDriverSave({ telephone, ville, driver: d, reason });

  it("n'enregistre la ville que si elle a été choisie", () => {
    expect(plan("699000000", null).patch).toEqual({ telephone: "699000000" });
    expect(plan("699000000", "").patch).toEqual({ telephone: "699000000", ville: "" });
    expect(plan("677000000", null, inherited).patch).toEqual({ telephone: "677000000" });
  });

  it("refuse un numéro invalide ou vide", () => {
    expect(plan("12", null).errors?.telephone).toBeDefined();
    expect(plan("abc", "Kribi").errors?.telephone).toBeDefined();
    expect(plan("  ", null).errors?.telephone).toBeDefined();
  });

  it("confirmation : exige un choix, puis ne change que la ville", () => {
    expect(plan("699000000", null, inherited, "ville").errors?.ville).toBeDefined();
    expect(plan("699000000", "Douala", inherited, "ville").patch).toEqual({ ville: "Douala" });
    expect(plan("", "Kribi", driver({ ville: "Douala" }), "ville").patch).toEqual({ ville: "Kribi" });
  });
});

describe("micErrorMessage", () => {
  it.each([
    ["NotAllowedError", "Micro refusé"],
    ["NotFoundError", "Aucun micro détecté"],
    ["NotReadableError", "déjà utilisé"],
    ["NotSupportedError", "Ce navigateur ne permet pas d'enregistrer"],
  ])("%s", (name, text) => {
    expect(micErrorMessage({ name })).toContain(text);
  });
});
