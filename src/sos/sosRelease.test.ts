import { describe, expect, it } from "vitest";
import { ALERT_CONFIRM_MS, DRIVER_RELEASE_COOLDOWN_MS, deriveSosState, releaseRetryAt } from "./sosState";

const at = (ms: number) => ({ toMillis: () => ms });
const NOW = 10_000_000;
const released = { status: "open" as const, createdAt: at(0), excludedLawyerIds: ["a1"] };
const state = (remote: object, releasedAt?: number) =>
  deriveSosState({ remote: { ...released, ...remote }, online: true, now: NOW, releasedAt })!;

describe("après une remise à disposition", () => {
  it("les 60 s ne sont pas comptées depuis la création", () => {
    expect(state({}, NOW - 1000).state).toBe("confirmed");
    expect(state({}, NOW - 1000).detail).toContain("de nouveau disponible");
    expect(state({ lastDriverReleaseAt: at(NOW - 1000) }).state).toBe("confirmed");
    expect(state({}).state).toBe("confirmed");
  });

  it("sans nouvelle alerte 60 s après la remise : non confirmée", () => {
    expect(state({}, NOW - ALERT_CONFIRM_MS - 1).state).toBe("unconfirmed-alert");
  });

  it("jamais remis à disposition : compté depuis la création", () => {
    expect(state({ excludedLawyerIds: [] }).state).toBe("unconfirmed-alert");
  });
});

describe("releaseRetryAt", () => {
  it("jamais demandé ou délai passé : possible", () => {
    expect(releaseRetryAt(undefined, undefined, NOW)).toBeNull();
    expect(releaseRetryAt(NOW - DRIVER_RELEASE_COOLDOWN_MS, undefined, NOW)).toBeNull();
  });

  it("grisé jusqu'à la fin du délai, l'heure du serveur comprise", () => {
    expect(releaseRetryAt(NOW - 60_000, undefined, NOW)).toBe(NOW - 60_000 + DRIVER_RELEASE_COOLDOWN_MS);
    expect(releaseRetryAt(undefined, NOW + 5000, NOW)).toBe(NOW + 5000);
  });

  it("horloge du téléphone en retard de plusieurs heures : on laisse le serveur décider", () => {
    expect(releaseRetryAt(NOW + 3_600_000, NOW + 3_600_000, NOW)).toBeNull();
  });
});
