import type { AuthorityKey, Domaine } from "@/legal/authorities";

/** Date posée par le serveur. */
export interface Timestamp {
  toMillis(): number;
  toDate(): Date;
}

export interface GeoPoint {
  latitude: number;
  longitude: number;
}

const DATE_KEY = /At$/;
/** Champs où `null` a un sens ; ailleurs, `null` veut dire « absent ». */
const NULLABLE = new Set(["authority", "lawyerId", "position", "prevSha256"]);

/** Réponse JSON du serveur : les dates arrivent en millisecondes. */
export function toStamps<T>(raw: object): T {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value === null && !NULLABLE.has(key)) continue;
    out[key] = DATE_KEY.test(key) && typeof value === "number" ? { toMillis: () => value, toDate: () => new Date(value) } : value;
  }
  return out as T;
}

export type Role = "driver" | "lawyer" | "admin";

export interface Infraction {
  slug: string;
  keywords: string[];
  libelle: string;
  domaines: Domaine[];
  classe: number;
  baseLegale: string;
  amendeForfaitaire: number;
  fourriereAutorisee: boolean;
  fourriereType?: "MUNICIPALE" | "NATIONALE";
  immobilisationAutorisee: boolean;
  actionTerrain: string;
  conseilLegalTech: string;
  /** false tant que la référence n'a pas été validée par un juriste. */
  valide: boolean;
}

export interface UserProfile {
  nom?: string;
  telephone?: string;
  plaque?: string;
  /** "" ou absente : tout le Cameroun. */
  ville?: string;
  /** Copie de la ville confirmée par le conducteur. */
  villeConfirmee?: string;
  consentAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface LawyerProfile {
  nom: string;
  telephone: string;
  ville: string;
  barreau: string;
  verifie: boolean;
  disponible: boolean;
  createdAt?: Timestamp;
  verifiedAt?: Timestamp;
}

export type SosStatus = "open" | "taken" | "closed";

export interface SosAlert {
  id: string;
  driverId: string;
  driverNom?: string;
  driverTelephone?: string;
  plaque?: string;
  ville: string;
  authority: AuthorityKey | null;
  status: SosStatus;
  lawyerId: string | null;
  lawyerNom?: string;
  lawyerTelephone?: string;
  position?: GeoPoint | null;
  positionAccuracy?: number | null;
  createdAt?: Timestamp;
  clientCreatedAt?: Timestamp;
  notifiedAt?: Timestamp;
  notifiedCount?: number;
  /** Portée réelle de l'alerte, écrite par le serveur. */
  alertScope?: "city" | "country";
  takenAt?: Timestamp;
  openedAt?: Timestamp;
  closedAt?: Timestamp;
  liveEndedAt?: Timestamp;
  /** Écrits par le serveur à la remise à disposition. */
  excludedLawyerIds?: string[];
  lastDriverReleaseAt?: Timestamp;
}

/** Fiche publique d'un SOS libre : aucune donnée personnelle. */
export interface BoardSos {
  id: string;
  ville: string;
  createdAt?: Timestamp;
  authority: AuthorityKey | null;
  alertScope?: "city" | "country";
}

export interface AudioChunkDoc {
  id: string;
  seq: number;
  storagePath: string;
  sha256: string;
  prevSha256: string | null;
  recordedAt: Timestamp;
  uploadedAt?: Timestamp;
  size: number;
  mimeType: string;
  durationMs: number;
  interruptedBefore?: "reload";
  interruptedAfter?: "reload";
}

export const CITIES = ["Douala", "Yaoundé", "Bafoussam", "Garoua", "Bamenda", "Limbé", "Kribi", "Buea", "Maroua", "Bertoua"] as const;
