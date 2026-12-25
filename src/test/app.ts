import { IDBFactory } from "fake-indexeddb";
import { vi } from "vitest";

/** Base neuve et modules neufs : chaque test part d'un téléphone vierge. */
export function freshPhone() {
  globalThis.indexedDB = new IDBFactory();
  vi.resetModules();
}

/** Simule un rechargement : la mémoire et les minuteries sont perdues, IndexedDB est conservée. */
export function reloadApp() {
  vi.clearAllTimers();
  vi.resetModules();
}
