/**
 * Compte du téléphone. Le jeton est créé ici, sans réseau : un SOS part en une seule requête.
 * IndexedDB fait foi entre onglets : l'écriture « si absent » y est atomique, deux onglets ouverts
 * hors ligne partagent donc le même compte.
 */
import { createStore, del, get, update } from "idb-keyval";
import type { Role } from "./types";

export interface Account {
  token: string;
  uid: string;
  anonymous: boolean;
  name: string | null;
  /** Dernier rôle annoncé par le serveur. Sert à l'affichage ; le serveur vérifie toujours. */
  role: Role;
}

const KEY = "account";
const TIMEOUT_MS = 5_000;
const store = typeof indexedDB !== "undefined" ? createStore("jasam-account", "kv") : undefined;
const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("jasam-account") : undefined;

/** undefined : pas encore lu. */
let current: Account | null | undefined;
let creating: Promise<Account> | undefined;
const listeners = new Set<() => void>();

function bounded<T>(op: (s: NonNullable<typeof store>) => Promise<T>): Promise<T> {
  if (!store) return Promise.reject(new Error("IndexedDB absent"));
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("IndexedDB ne répond pas")), TIMEOUT_MS);
    op(store).then(
      (v) => (clearTimeout(t), resolve(v)),
      (e) => (clearTimeout(t), reject(e)),
    );
  });
}

const warn = (e: unknown) => console.warn("[JASAM] stockage du compte", e);

function show(next: Account | null) {
  const changed = JSON.stringify(next) !== JSON.stringify(current ?? null) || current === undefined;
  current = next;
  if (changed) listeners.forEach((l) => l());
}

if (channel) {
  channel.onmessage = () => {
    bounded((s) => get<Account>(KEY, s)).then((a) => show(a ?? null), warn);
  };
}

const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");

/** Même calcul que le serveur (`anonymousUid`, worker/src/auth.ts). */
export async function uidFor(token: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`uid:${token}`))).slice(0, 28);
}

export async function readAccount(): Promise<Account | null> {
  if (current !== undefined) return current;
  try {
    const stored = (await bounded((s) => get<Account>(KEY, s))) ?? null;
    if (current === undefined) show(stored);
  } catch (e) {
    warn(e);
    return null; // pas mémorisé : un compte existe peut-être
  }
  return current ?? null;
}

async function create(): Promise<Account> {
  const existing = await readAccount();
  if (existing) return existing;
  const token = `a${hex(crypto.getRandomValues(new Uint8Array(32)))}`;
  const fresh: Account = { token, uid: await uidFor(token), anonymous: true, name: null, role: "driver" };
  let kept = fresh;
  try {
    await bounded((s) => update<Account>(KEY, (old) => (kept = old ?? fresh), s));
  } catch (e) {
    warn(e); // stockage indisponible : le compte vit le temps de la page, le SOS part quand même
  }
  if (current) return current; // connexion terminée entre-temps
  show(kept);
  channel?.postMessage(null);
  return kept;
}

/** Garantit un compte, anonyme au besoin. N'attend jamais le réseau. */
export function ensureAccount(): Promise<Account> {
  if (current) return Promise.resolve(current);
  return (creating ??= create().finally(() => (creating = undefined)));
}

/** Remplace le compte. `ifToken` : seulement si ce jeton est encore celui en place, dans tous les onglets. */
export async function setAccount(next: Account | null, ifToken?: string): Promise<void> {
  if (ifToken && current && current.token !== ifToken) return;
  show(next);
  try {
    await bounded(async (s) => {
      if (next) return update<Account>(KEY, (old) => (ifToken && old && old.token !== ifToken ? old : next), s);
      if (!ifToken || (await get<Account>(KEY, s))?.token === ifToken) await del(KEY, s);
    });
  } catch (e) {
    warn(e);
  }
  channel?.postMessage(null);
}

export const currentAccount = (): Account | null => current ?? null;

export function onAccountChange(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
