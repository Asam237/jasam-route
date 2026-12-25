/**
 * Logique pure de l'appui long du SOS. Chaque fonction reçoit l'état et l'heure, et renvoie le nouvel état
 * avec les effets à produire (vibration, déclenchement).
 */

export const HOLD_MS = 3000;
export const START_BUZZ_MS = 30;
export const STEP_BUZZ_MS = 40;

export type HoldSource = "pointer" | "key";

export interface HoldState {
  /** `null` : aucun appui en cours. */
  startedAt: number | null;
  source: HoldSource | null;
  /** Dernière seconde signalée par une vibration. */
  buzzed: number;
}

export interface HoldResult {
  state: HoldState;
  /** À passer à `navigator.vibrate`. */
  vibrate?: number;
  /** Vrai une seule fois par appui. */
  fire: boolean;
  /** Relâché avant la fin : afficher l'aide. */
  aborted: boolean;
}

export const IDLE_HOLD: HoldState = { startedAt: null, source: null, buzzed: 0 };

const result = (state: HoldState, extra: Partial<HoldResult> = {}): HoldResult => ({ state, fire: false, aborted: false, ...extra });

/** `repeat` : répétition automatique d'une touche maintenue, qui ne démarre jamais un appui. */
export function press(state: HoldState, source: HoldSource, now: number, repeat = false): HoldResult {
  if (repeat || state.startedAt !== null) return result(state);
  return result({ startedAt: now, source, buzzed: 0 }, { vibrate: START_BUZZ_MS });
}

export function tick(state: HoldState, now: number): HoldResult {
  if (state.startedAt === null) return result(state);
  const elapsed = now - state.startedAt;
  if (elapsed >= HOLD_MS) return result(IDLE_HOLD, { fire: true });
  const second = Math.floor(elapsed / 1000);
  if (second > state.buzzed) return result({ ...state, buzzed: second }, { vibrate: STEP_BUZZ_MS });
  return result(state);
}

/** Relâchement volontaire. Tenu 3 s, l'appui déclenche même si aucune image n'a été calculée à temps. */
export function release(state: HoldState, source: HoldSource, now: number): HoldResult {
  if (state.startedAt === null || state.source !== source) return result(state);
  const done = now - state.startedAt >= HOLD_MS;
  return result(IDLE_HOLD, { fire: done, aborted: !done });
}

/** Appui interrompu (perte de focus, geste système, page masquée) : ne déclenche jamais. */
export function cancel(state: HoldState): HoldResult {
  return result(IDLE_HOLD, { aborted: state.startedAt !== null });
}

export function progressOf(state: HoldState, now: number): number {
  return state.startedAt === null ? 0 : Math.min(1, Math.max(0, (now - state.startedAt) / HOLD_MS));
}

export const isHoldKey = (key: string) => key === " " || key === "Enter";
