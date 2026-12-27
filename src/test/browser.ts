import { vi } from "vitest";
import { FakeMedia } from "./media";

export type GeoBehaviour = { lat: number; lng: number; accuracy: number } | "denied" | "pending";

/** Web Locks réduit à ce que l'application utilise (`ifAvailable` et `query`). */
export function fakeLocks() {
  const held = new Set<string>();
  return {
    held,
    async request(name: string, _options: unknown, work: (lock: { name: string } | null) => unknown) {
      if (held.has(name)) return work(null);
      held.add(name);
      try {
        return await work({ name });
      } finally {
        held.delete(name);
      }
    },
    async query() {
      return { held: [...held].map((name) => ({ name })) };
    },
  };
}

/** Installe `window`, `document`, `navigator` et `MediaRecorder` (environnement Node). */
export function stubBrowser() {
  const media = new FakeMedia();
  const window = new EventTarget();
  const document = Object.assign(new EventTarget(), { visibilityState: "visible" as "visible" | "hidden" });
  const wakeLocks: { released: boolean; release: () => Promise<void> }[] = [];
  const geo: { behaviour: GeoBehaviour } = { behaviour: "denied" };

  const navigator = {
    onLine: true,
    vibrate: () => true,
    mediaDevices: { getUserMedia: media.getUserMedia },
    wakeLock: {
      request: async () => {
        const lock = {
          released: false,
          release: async () => {
            lock.released = true;
          },
        };
        wakeLocks.push(lock);
        return lock;
      },
    },
    geolocation: {
      getCurrentPosition(
        ok: (p: { coords: { latitude: number; longitude: number; accuracy: number } }) => void,
        fail: (e: { code: number }) => void,
      ) {
        const b = geo.behaviour;
        if (b === "pending") return;
        queueMicrotask(() =>
          b === "denied" ? fail({ code: 1 }) : ok({ coords: { latitude: b.lat, longitude: b.lng, accuracy: b.accuracy } }),
        );
      },
    },
  };

  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("navigator", navigator);
  vi.stubGlobal("MediaRecorder", media.recorderClass());

  return {
    media,
    navigator,
    wakeLocks,
    geo,
    goOffline() {
      navigator.onLine = false;
    },
    goOnline() {
      navigator.onLine = true;
      window.dispatchEvent(new Event("online"));
    },
    setVisibility(state: "visible" | "hidden") {
      document.visibilityState = state;
      document.dispatchEvent(new Event("visibilitychange"));
    },
  };
}
