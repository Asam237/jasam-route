import { clear, createStore, del, entries, set, update } from "idb-keyval";
import type { AuthorityKey } from "@/legal/authorities";

/** Historique local des contrôles. Un contrôle sans SOS ne quitte jamais le téléphone. */
export interface ControlEntry {
  id: string;
  startedAt: number;
  endedAt?: number;
  authority?: AuthorityKey | null;
  sosId?: string;
}

const store = typeof indexedDB !== "undefined" ? createStore("jasam-history", "controls") : undefined;

export async function addControl(e: ControlEntry) {
  if (store) await set(e.id, e, store);
}

export async function patchControl(id: string, patch: Partial<ControlEntry>) {
  if (!store) return;
  let missing = false;
  await update<ControlEntry>(
    id,
    (c) => {
      missing = !c;
      return c ? { ...c, ...patch } : c!;
    },
    store,
  );
  // update() écrit même `undefined` : ne pas laisser d'entrée vide (historique effacé entre-temps).
  if (missing) await del(id, store);
}

export async function listControls(): Promise<ControlEntry[]> {
  if (!store) return [];
  return (await entries<string, ControlEntry>(store))
    .map(([, v]) => v)
    .filter(Boolean)
    .sort((a, b) => b.startedAt - a.startedAt);
}

export async function clearControls() {
  if (store) await clear(store);
}

export function randomId(len = 20): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}
