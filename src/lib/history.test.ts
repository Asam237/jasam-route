import { beforeEach, describe, expect, it } from "vitest";
import { freshPhone } from "@/test/app";

beforeEach(() => freshPhone());

describe("historique local", () => {
  it("modifier une entrée effacée entre-temps ne laisse pas d'entrée vide", async () => {
    const history = await import("./history");
    await history.addControl({ id: "c1", startedAt: 1 });
    await history.clearControls();
    await history.patchControl("c1", { endedAt: 2 });
    expect(await history.listControls()).toEqual([]);
  });

  it("modifie une entrée présente", async () => {
    const history = await import("./history");
    await history.addControl({ id: "c1", startedAt: 1 });
    await history.patchControl("c1", { sosId: "s1" });
    expect(await history.listControls()).toEqual([{ id: "c1", startedAt: 1, sosId: "s1" }]);
  });
});
