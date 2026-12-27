import { describe, expect, it } from "vitest";
import { controlBarStatus, isControlRunning } from "./ControlBar";

const v = (phase: string, recorderState = "recording", sosId: string | null = null) => ({ phase, recorderState, sosId });

describe("barre de contrôle", () => {
  it.each(["idle", "starting"])("phase %s : pas de barre", (phase) => {
    expect(isControlRunning(phase)).toBe(false);
    expect(controlBarStatus(v(phase), null)).toBeNull();
  });

  it.each(["recovered", "sending", "starting"])("contrôle interrompu, phase %s : rien n'enregistre", (phase) => {
    expect(isControlRunning(phase, { controlId: "c1" })).toBe(false);
    expect(controlBarStatus({ ...v(phase), recovered: { controlId: "c1" } }, null)).toBe("recovered");
  });

  it("contrôle puis SOS", () => {
    expect(controlBarStatus(v("recording"), null)).toBe("recording");
    expect(controlBarStatus(v("sending"), null)).toBe("recording");
    expect(controlBarStatus(v("live", "recording", "s1"), "sending")).toBe("sos");
    expect(controlBarStatus(v("live", "recording", "s1"), null)).toBe("sos");
  });

  it("SOS non confirmé et hors ligne, même sans son", () => {
    expect(controlBarStatus(v("live", "recording", "s1"), "local")).toBe("sos-offline");
    expect(controlBarStatus(v("live", "error", "s1"), "local")).toBe("sos-offline");
  });

  it.each(["error", "interrupted"])("micro %s : aucun son capté", (state) => {
    expect(controlBarStatus(v("recording", state), null)).toBe("silent");
    expect(controlBarStatus(v("live", state, "s1"), "notified")).toBe("silent");
  });
});
