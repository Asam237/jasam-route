import { useSyncExternalStore } from "react";
import { createStore, get, set } from "idb-keyval";
import bundled from "./infractions.json";
import type { Infraction } from "@/lib/types";
import { createResolver } from "./resolve";
import { publishedInfractionsUrl } from "@/lib/config";

export interface InfractionBase {
  version: number;
  publishedAt: string | null;
  source: "bundled" | "published";
  infractions: Infraction[];
  bySlug: Map<string, Infraction>;
  resolve: ReturnType<typeof createResolver>;
}

interface PublishedFile {
  version: number;
  publishedAt: string;
  infractions: Infraction[];
}

const idb = typeof indexedDB !== "undefined" ? createStore("jasam-legal", "kv") : undefined;
const CACHE_KEY = "published";

function build(infractions: Infraction[], meta: Pick<InfractionBase, "version" | "publishedAt" | "source">): InfractionBase {
  return {
    ...meta,
    infractions,
    bySlug: new Map(infractions.map((i) => [i.slug, i])),
    resolve: createResolver(infractions),
  };
}

export function isValidInfraction(x: unknown): x is Infraction {
  const i = x as Infraction;
  return (
    !!i &&
    typeof i.slug === "string" &&
    typeof i.libelle === "string" &&
    Array.isArray(i.keywords) &&
    Array.isArray(i.domaines) &&
    typeof i.amendeForfaitaire === "number" &&
    typeof i.fourriereAutorisee === "boolean"
  );
}

function isValidFile(x: unknown): x is PublishedFile {
  const f = x as PublishedFile;
  return !!f && typeof f.version === "number" && Array.isArray(f.infractions) && f.infractions.every(isValidInfraction);
}

let state: InfractionBase = build(bundled as Infraction[], { version: 0, publishedAt: null, source: "bundled" });
const listeners = new Set<() => void>();

function apply(file: PublishedFile) {
  if (file.version <= state.version && state.source === "published") return;
  if (file.infractions.length === 0) return;
  state = build(file.infractions, { version: file.version, publishedAt: file.publishedAt, source: "published" });
  listeners.forEach((l) => l());
}

let started = false;
export async function syncInfractions(): Promise<void> {
  // 1. Dernière version connue (hors ligne).
  try {
    const cached = idb ? await get<PublishedFile>(CACHE_KEY, idb) : undefined;
    if (cached && isValidFile(cached)) apply(cached);
  } catch {
    /* IndexedDB indisponible : on garde la base embarquée */
  }

  // 2. Version publiée par l'admin, si le réseau le permet.
  const url = publishedInfractionsUrl();
  if (!url || (typeof navigator !== "undefined" && !navigator.onLine)) return;
  try {
    const res = await fetch(url, { cache: "no-cache" });
    if (!res.ok) return; // 404 tant que l'admin n'a jamais publié
    const file = (await res.json()) as unknown;
    if (!isValidFile(file)) return;
    apply(file);
    if (idb) await set(CACHE_KEY, file, idb);
  } catch {
    /* réseau faible : on réessaiera au prochain démarrage */
  }
}

function subscribe(l: () => void) {
  listeners.add(l);
  if (!started) {
    started = true;
    void syncInfractions();
    window.addEventListener("online", () => void syncInfractions());
  }
  return () => listeners.delete(l);
}

export function useInfractionBase(): InfractionBase {
  return useSyncExternalStore(subscribe, () => state, () => state);
}
