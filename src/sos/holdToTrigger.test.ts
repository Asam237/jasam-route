import { describe, expect, it } from "vitest";
import { cancel, HOLD_MS, IDLE_HOLD, isHoldKey, press, progressOf, release, START_BUZZ_MS, STEP_BUZZ_MS, tick } from "./holdToTrigger";

const held = () => press(IDLE_HOLD, "pointer", 0).state;

describe("holdToTrigger", () => {
  it("vibre au départ puis à 1 s et 2 s, une fois chacune", () => {
    expect(press(IDLE_HOLD, "pointer", 0).vibrate).toBe(START_BUZZ_MS);
    let state = held();
    const buzzes = [500, 1000, 1500, 2000, 2999].map((t) => {
      const r = tick(state, t);
      state = r.state;
      return r.vibrate;
    });
    expect(buzzes).toEqual([undefined, STEP_BUZZ_MS, undefined, STEP_BUZZ_MS, undefined]);
  });

  it("déclenche à 3 s, une seule fois", () => {
    expect(tick(held(), HOLD_MS - 1).fire).toBe(false);
    const fired = tick(held(), HOLD_MS);
    expect(fired.fire).toBe(true);
    expect(tick(fired.state, HOLD_MS + 16).fire).toBe(false);
    expect(release(fired.state, "pointer", HOLD_MS + 100)).toMatchObject({ fire: false, aborted: false });
  });

  it("relâché avant 3 s : annulé, avec aide", () => {
    const r = release(held(), "pointer", 2999);
    expect(r).toMatchObject({ fire: false, aborted: true });
    expect(tick(r.state, 10_000).fire).toBe(false);
  });

  it("relâché après 3 s sans image calculée : déclenche", () => {
    expect(release(held(), "pointer", HOLD_MS + 50).fire).toBe(true);
  });

  it("interruption : ne déclenche jamais, même après 3 s", () => {
    const r = cancel(held());
    expect(r).toMatchObject({ fire: false, aborted: true });
    expect(tick(r.state, 10_000).fire).toBe(false);
    expect(cancel(IDLE_HOLD).aborted).toBe(false);
  });

  it("clavier : la répétition ne relance ni ne redémarre l'appui", () => {
    const start = press(IDLE_HOLD, "key", 0).state;
    expect(press(start, "key", 1500, true).state).toBe(start);
    const fired = tick(start, HOLD_MS);
    expect(press(fired.state, "key", HOLD_MS + 30, true).state).toBe(IDLE_HOLD);
    expect(isHoldKey(" ") && isHoldKey("Enter") && !isHoldKey("Tab")).toBe(true);
  });

  it("un second doigt ou une autre source ne change rien à l'appui en cours", () => {
    const start = held();
    expect(press(start, "pointer", 1000).state).toBe(start);
    expect(release(start, "key", 1000).state).toBe(start);
  });

  it("un nouvel appui reste possible après un déclenchement ou un abandon", () => {
    const after = tick(held(), HOLD_MS).state;
    expect(press(after, "pointer", 9000).state.startedAt).toBe(9000);
  });

  it("progression bornée de 0 à 1", () => {
    expect(progressOf(IDLE_HOLD, 100)).toBe(0);
    expect(progressOf(held(), 1500)).toBe(0.5);
    expect(progressOf(held(), 9000)).toBe(1);
  });
});
