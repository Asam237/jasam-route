/**
 * Numéro et ville du conducteur, conservés sur le téléphone (architecture §6.1).
 * Lecture synchrone : le SOS n'attend ni le réseau ni le profil serveur.
 * Aucune fonction ne lève d'exception à cause du stockage. Aucun import Firebase.
 */
import { useSyncExternalStore } from "react";
import { CITIES, type UserProfile } from "./types";

export const DRIVER_INFO_KEY = "jasam.driverInfo";

export interface DriverInfo {
  /** null : jamais saisi. "" : effacé volontairement. */
  telephone: string | null;
  /** null : jamais choisie. "" : tout le Cameroun. */
  ville: string | null;
  villeConfirmee: string;
  /** Compte auquel la valeur appartient ; null tant qu'aucun compte n'est connu. */
  uid: string | null;
  /** Saisie pas encore copiée dans users/{uid}. */
  pending: boolean;
  updatedAt: number;
}

export interface ResolvedDriver {
  telephone: string;
  ville: string;
  villeConfirmee: string;
}

type VilleSource = { ville?: string | null; villeConfirmee?: string | null } | null | undefined;

// ---------- Fonctions pures ----------
export function cleanTelephone(raw: string): string {
  return raw.replace(/[^\d+]/g, "").slice(0, 20);
}

/** Une ville hors de la liste officielle vaut « non précisée ». */
export function cleanVille(raw: string): string {
  return (CITIES as readonly string[]).includes(raw) ? raw : "";
}

/** « Douala » a pu être enregistré sans choix : à confirmer (architecture §4.6). */
export function villeAConfirmer(source: VilleSource): boolean {
  return source?.ville === "Douala" && source.villeConfirmee !== "Douala";
}

/** Ville à écrire dans le SOS. "" alerte tout le Cameroun. */
export function villeForSos(source: VilleSource): string {
  return villeAConfirmer(source) ? "" : cleanVille(source?.ville ?? "");
}

/**
 * Jusqu'à la décision V1 : copie serveur seulement si le consentement est enregistré.
 * `consentAt` vaut null tant que l'horodatage serveur n'est pas revenu (hors ligne) : il compte.
 */
export function canSyncProfile(profile: UserProfile | null | undefined): boolean {
  return profile?.consentAt !== undefined;
}

/**
 * Valeurs à utiliser : saisie locale non synchronisée, sinon profil serveur, sinon copie locale.
 * Une copie locale portant un autre uid est ignorée. `profile` doit être celui de `uid`.
 */
export function resolveDriverInfo(info: DriverInfo | null, profile: UserProfile | null | undefined, uid?: string | null): ResolvedDriver {
  const own = info && (!uid || !info.uid || info.uid === uid) ? info : null;
  const localPhone = own?.pending ? own.telephone : null;
  const localVille = own?.pending ? own.ville : null;

  const telephone = localPhone ?? profile?.telephone ?? own?.telephone ?? "";
  const ville = localVille ?? profile?.ville ?? own?.ville ?? "";
  let villeConfirmee: string;
  if (own && localVille !== null) villeConfirmee = own.villeConfirmee;
  // La copie locale garde la confirmation que le serveur a pu refuser (anciennes règles).
  else villeConfirmee = ville && (profile?.villeConfirmee === ville || own?.villeConfirmee === ville) ? ville : "";

  return { telephone, ville, villeConfirmee };
}

// ---------- Stockage ----------
const listeners = new Set<() => void>();
/** Repli en mémoire quand l'écriture échoue (navigation privée, quota). */
let memory: string | null = null;
let volatile = false;
let cachedRaw: string | null = null;
let cachedInfo: DriverInfo | null = null;

function readRaw(): string | null {
  if (volatile) return memory;
  try {
    return localStorage.getItem(DRIVER_INFO_KEY);
  } catch {
    return memory;
  }
}

function writeRaw(raw: string | null): boolean {
  memory = raw;
  try {
    if (raw === null) localStorage.removeItem(DRIVER_INFO_KEY);
    else localStorage.setItem(DRIVER_INFO_KEY, raw);
    volatile = false;
  } catch {
    volatile = true;
  }
  listeners.forEach((l) => l());
  return !volatile;
}

function parse(raw: string | null): DriverInfo | null {
  if (!raw) return null;
  try {
    const d: unknown = JSON.parse(raw);
    if (!d || typeof d !== "object") return null;
    const o = d as Record<string, unknown>;
    const telephone = typeof o.telephone === "string" ? cleanTelephone(o.telephone) : null;
    const ville = typeof o.ville === "string" ? cleanVille(o.ville) : null;
    if (telephone === null && ville === null) return null;
    return {
      telephone,
      ville,
      villeConfirmee: typeof o.villeConfirmee === "string" ? cleanVille(o.villeConfirmee) : "",
      uid: typeof o.uid === "string" && o.uid ? o.uid : null,
      pending: o.pending === true,
      updatedAt: typeof o.updatedAt === "number" ? o.updatedAt : 0,
    };
  } catch {
    return null; // contenu corrompu : comme s'il n'y avait rien
  }
}

/** Même référence tant que le contenu ne change pas (requis par React). */
export function readDriverInfo(): DriverInfo | null {
  const raw = readRaw();
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedInfo = parse(raw);
  }
  return cachedInfo;
}

const write = (info: DriverInfo) => writeRaw(JSON.stringify(info));

/**
 * Enregistre une saisie du conducteur. Seuls les champs fournis changent.
 * Fournir `ville` vaut confirmation : ne la passer que si le conducteur l'a vue.
 * Retourne false si la valeur n'est gardée qu'en mémoire (perdue à la fermeture).
 */
export function saveDriverInfo(patch: { telephone?: string; ville?: string }, uid?: string | null): boolean {
  const current = readDriverInfo();
  const base = current && (!uid || !current.uid || current.uid === uid) ? current : null;
  const ville = patch.ville === undefined ? (base?.ville ?? null) : cleanVille(patch.ville);
  return write({
    telephone: patch.telephone === undefined ? (base?.telephone ?? null) : cleanTelephone(patch.telephone),
    ville,
    villeConfirmee: patch.ville === undefined ? (base?.villeConfirmee ?? "") : (ville ?? ""),
    uid: uid ?? null,
    pending: true,
    // Strictement croissant : sert à reconnaître la saisie synchronisée.
    updatedAt: Math.max(Date.now(), (current?.updatedAt ?? 0) + 1),
  });
}

/** Copie le profil serveur de `uid` sur le téléphone, sans écraser une saisie en attente. */
export function cacheProfile(uid: string, profile: UserProfile | null): void {
  if (!profile || (profile.telephone === undefined && profile.ville === undefined)) return;
  const current = readDriverInfo();
  if (current?.pending && (!current.uid || current.uid === uid)) return;
  const same = current?.uid === uid ? current : null;
  const resolved = resolveDriverInfo(same, profile, uid);
  const next: DriverInfo = {
    telephone: profile.telephone !== undefined ? cleanTelephone(resolved.telephone) : (same?.telephone ?? null),
    ville: profile.ville !== undefined ? cleanVille(resolved.ville) : (same?.ville ?? null),
    villeConfirmee: cleanVille(resolved.villeConfirmee),
    uid,
    pending: false,
    updatedAt: same?.updatedAt ?? Date.now(),
  };
  if (same && JSON.stringify(same) === JSON.stringify(next)) return;
  write(next);
}

/** Rattache une saisie faite sans compte au premier compte connu. */
export function bindDriverInfo(uid: string): void {
  const current = readDriverInfo();
  if (current && !current.uid) write({ ...current, uid });
}

/** La saisie datée `updatedAt` est sur le serveur ; sans effet si une saisie plus récente existe. */
export function markDriverInfoSynced(updatedAt: number): void {
  const current = readDriverInfo();
  if (current?.pending && current.updatedAt === updatedAt) write({ ...current, pending: false });
}

/** Déconnexion : efface la copie venue du compte. Une saisie jamais envoyée reste, liée à son uid. */
export function forgetAccountCopy(uid: string): void {
  const current = readDriverInfo();
  if (current && current.uid === uid && !current.pending) clearDriverInfo();
}

/** Suppression du compte : efface tout. */
export function clearDriverInfo(): void {
  writeRaw(null);
}

// ---------- React ----------
export function subscribeDriverInfo(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === DRIVER_INFO_KEY || e.key === null) listener();
  };
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}

export function useDriverInfo(): DriverInfo | null {
  return useSyncExternalStore(subscribeDriverInfo, readDriverInfo, () => null);
}
