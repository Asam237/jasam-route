import { describe, expect, it } from "vitest";
import { settleWithin } from "./Profile";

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
