import { vi } from "vitest";

// fake-indexeddb s'appuie sur setImmediate et SHA-256 sur le pool de threads : ni l'un ni l'autre
// ne doit être simulé. On garde une référence au vrai setImmediate pour laisser avancer ces tâches.
const realImmediate = globalThis.setImmediate;
const nextTurn = () => new Promise<void>((resolve) => realImmediate(() => resolve()));

export const START = new Date("2026-01-15T10:00:00Z").getTime();

export function useFakeClock(now = START) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(now);
}

/** Avance le temps simulé, puis laisse se terminer les tâches réellement asynchrones. */
export async function advance(ms: number) {
  await vi.advanceTimersByTimeAsync(ms);
  await settle(5);
}

/** Laisse passer un court délai réel (le temps simulé ne bouge pas). */
export async function settle(realMs = 25) {
  const end = performance.now() + realMs;
  while (performance.now() < end) await nextTurn();
}

/** Attend qu'une condition devienne vraie, sans avancer le temps simulé. */
export async function until(condition: () => boolean | Promise<boolean>, label: string, realMs = 1000) {
  const end = performance.now() + realMs;
  while (!(await condition())) {
    if (performance.now() > end) throw new Error(`Condition jamais atteinte : ${label}`);
    await nextTurn();
  }
}

export interface Gate {
  wait: Promise<void>;
  open: () => void;
}

export function gate(): Gate {
  let open: () => void = () => undefined;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}
