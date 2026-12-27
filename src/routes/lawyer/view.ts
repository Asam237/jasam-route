/** Logique d'affichage de l'espace avocat, tolérante aux champs absents ou aberrants. */
import { AUTHORITIES, isAuthorityKey } from "@/legal/authorities";
import type { BoardSos, LawyerProfile, Role, SosAlert } from "@/lib/types";

export function asDate(v: unknown): Date | undefined {
  const toDate = (v as { toDate?: unknown } | null | undefined)?.toDate;
  return typeof toDate === "function" ? (v as { toDate: () => Date }).toDate() : undefined;
}

export const asText = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

export const authorityLabel = (v: unknown): string | undefined => (isAuthorityKey(v) ? AUTHORITIES[v]?.label : undefined);

export function coords(sos: Pick<SosAlert, "position" | "positionAccuracy">) {
  const lat: unknown = sos.position?.latitude;
  const lng: unknown = sos.position?.longitude;
  if (typeof lat !== "number" || typeof lng !== "number" || !(Math.abs(lat) <= 90) || !(Math.abs(lng) <= 180)) return null;
  const accuracy: unknown = sos.positionAccuracy;
  return { lat, lng, accuracy: typeof accuracy === "number" && accuracy > 0 ? accuracy : null };
}

/** La suppression du compte détache le SOS : `driverId` devient vide. */
export const DRIVER_DELETED = "Compte du conducteur supprimé";
export const driverName = (sos: Pick<SosAlert, "driverId" | "driverNom">): string =>
  sos.driverId === "" ? DRIVER_DELETED : asText(sos.driverNom) || "Conducteur";

export const boardTitle = (ville: unknown): string => (asText(ville) ? `SOS à ${asText(ville)}` : "SOS, ville non précisée");

/** Les quatre seuls champs montrés avant la prise, quand la fiche publique manque. */
export const publicEntry = ({ id, ville, createdAt, authority, alertScope }: SosAlert): BoardSos => ({
  id,
  ville,
  createdAt,
  authority,
  alertScope,
});

export interface Taker {
  uid: string;
  nom: string;
  telephone: string;
}

/**
 * Identité écrite à la prise : celle de la fiche, à l'identique (les règles la comparent).
 * `null` : la prise n'est pas possible (fiche en cours de chargement, absente ou non validée).
 */
export function takerIdentity(
  lawyer: LawyerProfile | null | undefined,
  role: Role,
  user: { uid: string; email: string | null } | null,
): Taker | null {
  if (!user || lawyer === undefined) return null;
  if (lawyer && (lawyer.verifie || role === "admin")) return { uid: user.uid, nom: lawyer.nom, telephone: lawyer.telephone };
  // Un admin sans fiche peut prendre un dossier, sous son adresse.
  if (!lawyer && role === "admin") return { uid: user.uid, nom: (user.email ?? "Administrateur").slice(0, 80), telephone: "" };
  return null;
}

export interface Seen {
  ids: Set<string>;
  oldest: number;
  hasMore: boolean;
  size: number;
}

/** SOS réellement nouveaux, sans compter ceux que « Voir plus » fait apparaître. */
export function trackNew(prev: Seen | null, list: BoardSos[], hasMore: boolean, size: number): { added: string[]; seen: Seen } {
  const ms = (s: BoardSos) => asDate(s.createdAt)?.getTime() ?? 0;
  const added = prev ? list.filter((s) => !prev.ids.has(s.id) && (!prev.hasMore || ms(s) >= prev.oldest)).map((s) => s.id) : [];
  const ids = list.map((s) => s.id);
  return {
    added,
    seen: {
      // Juste après « Voir plus », la première réponse peut être partielle : les anciens restent connus.
      ids: new Set(prev && prev.size !== size ? [...prev.ids, ...ids] : ids),
      oldest: list.length ? Math.min(...list.map(ms)) : 0,
      hasMore,
      size,
    },
  };
}
