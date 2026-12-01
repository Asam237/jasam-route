import { clear, createStore, entries, set, update } from "idb-keyval";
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
  if (store) await update<ControlEntry>(id, (c) => ({ ...(c as ControlEntry), ...patch }), store);
}

export async function listControls(): Promise<ControlEntry[]> {
  if (!store) return [];
  return (await entries<string, ControlEntry>(store)).map(([, v]) => v).sort((a, b) => b.startedAt - a.startedAt);
}

export async function clearControls() {
  if (store) await clear(store);
}

export function randomId(len = 20): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}
