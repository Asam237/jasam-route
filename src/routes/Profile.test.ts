import { describe, expect, it } from "vitest";
import { settleWithin, villeToSave } from "./Profile";

describe("settleWithin", () => {
  it("écriture confirmée à temps", async () => {
    await expect(settleWithin(Promise.resolve(), 50)).resolves.toBe("done");
  });

  it("hors ligne, l'écriture ne répond pas : l'écran est libéré", async () => {
    await expect(settleWithin(new Promise(() => undefined), 10)).resolves.toBe("late");
  });

  it("un échec remonte", async () => {
    await expect(settleWithin(Promise.reject(new Error("offline")), 50)).rejects.toThrow("offline");
  });
});

describe("villeToSave", () => {
  const driver = (ville: string, villeConfirmee = "") => ({ telephone: "", ville, villeConfirmee });

  it("« Douala » non confirmée et non touchée : rien à enregistrer", () => {
    expect(villeToSave(undefined, driver("Douala"))).toBeUndefined();
  });

  it("aucune ville connue et liste non touchée : rien à écraser", () => {
    expect(villeToSave(undefined, driver(""))).toBeUndefined();
  });

  it("choix du conducteur, dont tout le Cameroun", () => {
    expect(villeToSave("Douala", driver("Douala"))).toBe("Douala");
    expect(villeToSave("", driver("Kribi", "Kribi"))).toBe("");
  });

  it("ville déjà connue : conservée", () => {
    expect(villeToSave(undefined, driver("Kribi"))).toBe("Kribi");
    expect(villeToSave(undefined, driver("Douala", "Douala"))).toBe("Douala");
  });
});
