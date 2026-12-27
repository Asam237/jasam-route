import type { GeoPoint, Timestamp } from "firebase/firestore";
import type { AuthorityKey, Domaine } from "@/legal/authorities";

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
  role?: Role;
  consentAt?: Timestamp;
  updatedAt?: Timestamp;
  claimsUpdatedAt?: Timestamp;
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
  telegramLinkCode?: string;
  telegramChatId?: string;
  telegramLinkedAt?: Timestamp;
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
  notes?: string;
  /** Écrits par le serveur à la remise à disposition. */
  excludedLawyerIds?: string[];
  lastDriverReleaseAt?: Timestamp;
}

/** Fiche publique d'un SOS libre (`sos_board`) : aucune donnée personnelle. */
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
