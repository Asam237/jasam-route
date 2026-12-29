/**
 * Suivi en direct. Une seule WebSocket annonce quels sujets ont changé ; chaque écran relit alors ses
 * données par l'API. Sans WebSocket, relecture régulière. Hors ligne, dernière réponse connue.
 */
import { clear, createStore, del, get, set } from "idb-keyval";
import { currentAccount, ensureAccount, onAccountChange } from "./account";
import { errorCode, isTransient, send } from "./api";

const POLL_MS = 20_000;
/** Un signal peut se perdre : relecture de sécurité, même connecté. */
const SAFETY_MS = 5 * 60_000;
const RECONNECT_MIN_MS = 2_000;
const RECONNECT_MAX_MS = 60_000;

const cache = typeof indexedDB !== "undefined" ? createStore("jasam-cache", "kv") : undefined;

interface Watcher {
  topics: string[];
  reload: () => void;
  loadedAt: number;
}
const watchers = new Set<Watcher>();

let socket: WebSocket | undefined;
let live = false;
let retryMs = RECONNECT_MIN_MS;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let pollTimer: ReturnType<typeof setInterval> | undefined;

const topics = () => [...new Set([...watchers].flatMap((w) => w.topics))];
const visible = () => typeof document === "undefined" || document.visibilityState === "visible";
const subscribe = () => {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ topics: topics() }));
};

async function connect() {
  if (socket || retryTimer || !topics().length || !navigator.onLine) return;
  const opening = (socket = {} as WebSocket); // place réservée pendant la lecture du compte
  const { token } = await ensureAccount();
  if (socket !== opening) return;
  if (!topics().length) return void (socket = undefined);
  const ws = new WebSocket(`${location.origin.replace(/^http/, "ws")}/api/live`, ["jasam", token]);
  socket = ws;
  ws.onopen = subscribe;
  ws.onmessage = ({ data }) => {
    const message = JSON.parse(String(data)) as { ready?: boolean; changed?: string[] };
    if (message.ready && !live) {
      live = true;
      retryMs = RECONNECT_MIN_MS;
      watchers.forEach((w) => w.topics.length && w.reload()); // ce qui a changé avant l'abonnement
    }
    if (message.changed) watchers.forEach((w) => w.topics.some((t) => message.changed!.includes(t)) && w.reload());
  };
  ws.onclose = () => {
    if (socket !== ws) return;
    drop();
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      void connect();
    }, retryMs);
    retryMs = Math.min(retryMs * 2, RECONNECT_MAX_MS);
  };
}

function drop() {
  const old = socket;
  socket = undefined;
  live = false;
  if (old?.close) old.close();
}

function reconnectNow() {
  clearTimeout(retryTimer);
  retryTimer = undefined;
  retryMs = RECONNECT_MIN_MS;
  void connect();
}

function refreshStale(minAge: number) {
  if (!visible() || !navigator.onLine) return;
  const now = Date.now();
  watchers.forEach((w) => w.topics.length && now - w.loadedAt >= minAge && w.reload());
}

let installed = false;
function install() {
  if (installed) return;
  installed = true;
  let token = currentAccount()?.token;
  onAccountChange(() => {
    const next = currentAccount()?.token;
    if (next === token) return;
    token = next;
    drop();
    reconnectNow();
  });
  window.addEventListener("online", () => {
    reconnectNow();
    watchers.forEach((w) => w.reload());
  });
  document.addEventListener("visibilitychange", () => {
    if (!visible()) return;
    if (!live) reconnectNow();
    refreshStale(live ? SAFETY_MS : 5_000);
  });
}

export interface WatchOptions {
  /** Garder la dernière réponse sur le téléphone, pour l'afficher hors ligne. */
  keep?: boolean;
}

/**
 * Lit `path` maintenant, puis à chaque changement des sujets. `cb` n'est rappelé que si la réponse change.
 * Un refus du serveur est signalé et arrête le suivi. Une panne n'est signalée que si rien n'est affichable.
 */
export function watch<T>(path: string, about: string[], cb: (value: T) => void, onError?: (e: unknown) => void, { keep = false }: WatchOptions = {}): () => void {
  let stopped = false;
  let shown: string | undefined;
  let busy = false;
  let again = false;

  const emit = (text: string) => {
    if (stopped || text === shown) return;
    shown = text;
    cb(JSON.parse(text) as T);
  };
  const stop = () => {
    stopped = true;
    if (!watchers.delete(watcher)) return;
    if (topics().length) subscribe();
    else {
      clearInterval(pollTimer);
      pollTimer = undefined;
      drop();
    }
  };

  const load = async () => {
    if (busy) return void (again = true);
    busy = true;
    do {
      again = false;
      const { uid } = await ensureAccount();
      const key = `${uid}|${path}`;
      try {
        const text = await (await send("GET", path)).text();
        if (currentAccount()?.uid !== uid) break;
        watcher.loadedAt = Date.now();
        emit(text);
        if (keep && cache) void set(key, text, cache).catch(() => undefined); // cache facultatif
      } catch (e) {
        if (stopped) break;
        if (isTransient(e)) {
          if (shown !== undefined) break;
          const text = keep && cache ? await get<string>(key, cache).catch(() => undefined) : undefined;
          if (text !== undefined) emit(text);
          else onError?.(e);
        } else {
          if (errorCode(e) === "permission-denied" && cache) void del(key, cache).catch(() => undefined);
          stop();
          onError?.(e);
        }
      }
    } while (again && !stopped);
    busy = false;
  };

  const watcher: Watcher = { topics: about, reload: () => void load(), loadedAt: 0 };
  watchers.add(watcher);
  install();
  void load();
  if (about.length) {
    if (socket) subscribe();
    else void connect();
    pollTimer ??= setInterval(() => refreshStale(live ? SAFETY_MS : POLL_MS), POLL_MS);
  }
  return stop;
}

/** Déconnexion : efface les dossiers gardés pour l'affichage hors ligne. */
export async function clearLiveCache(): Promise<void> {
  if (cache) await clear(cache);
}
