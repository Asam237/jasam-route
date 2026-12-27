/**
 * État réel du SOS (architecture §5.3, portée §4.4). Fonction pure : ni Firebase, ni file, ni horloge implicite.
 * Les types d'entrée sont volontairement minimaux et structurels.
 */

/** Délai sans réponse de l'alerte avant d'afficher « Alerte non confirmée ». */
export const ALERT_CONFIRM_MS = 60_000;

/** D3 : même délai que `functions/src/limits.ts`. Ne sert qu'à griser le bouton, le serveur décide. */
export const DRIVER_RELEASE_COOLDOWN_MS = 10 * 60 * 1000;

/**
 * Heure (téléphone) à partir de laquelle « Demander un autre avocat » est de nouveau possible ; `null` : maintenant.
 * Un délai plus long que la règle ne peut venir que d'une horloge déréglée : on ne grise pas.
 */
export function releaseRetryAt(lastReleaseAt: number | undefined, serverRetryAt: number | undefined, now: number): number | null {
  const times = [lastReleaseAt === undefined ? 0 : lastReleaseAt + DRIVER_RELEASE_COOLDOWN_MS, serverRetryAt ?? 0];
  const valid = times.filter((t) => t > now && t - now <= DRIVER_RELEASE_COOLDOWN_MS + 60_000);
  return valid.length ? Math.max(...valid) : null;
}

interface Stamp {
  toMillis(): number;
}

export type PositionStatus = "pending" | "attached" | "denied" | "unavailable";

/** Ce que le téléphone sait : `queueStatus` complété par des champs de `PendingSos`. */
export interface SosLocal {
  /** `false` : le SOS est inconnu de la file, l'objet est alors ignoré. */
  known?: boolean;
  /** Vrai seulement après acquittement du serveur. */
  synced: boolean;
  total: number;
  pending: number;
  /** Chaîne vide : ville non renseignée. Absente : inconnue. */
  ville?: string;
  positionStatus?: PositionStatus;
  positionSynced?: boolean;
  /** Horloge du téléphone au moment de l'acquittement. Prioritaire sur `createdAt` (horloge serveur). */
  confirmedAt?: number;
}

/** Document du SOS. `SosAlert` est compatible. */
export interface SosRemote {
  status: "open" | "taken" | "closed";
  ville?: string;
  /** `metadata.hasPendingWrites` de l'écoute. */
  hasPendingWrites?: boolean;
  createdAt?: Stamp | null;
  notifiedAt?: Stamp | null;
  notifiedCount?: number;
  alertScope?: "city" | "country";
  takenAt?: Stamp | null;
  openedAt?: Stamp | null;
  lawyerNom?: string;
  driverTelephone?: string;
  position?: unknown;
  /** Non vide : le dossier a été remis à disposition au moins une fois. */
  excludedLawyerIds?: string[];
  lastDriverReleaseAt?: Stamp | null;
}

export interface SosInput {
  local?: SosLocal | null;
  remote?: SosRemote | null;
  online: boolean;
  now: number;
  /** Horloge du téléphone : moment où la remise à disposition a été vue. */
  releasedAt?: number;
}

export type SosStateName =
  | "local"
  | "sending"
  | "confirmed"
  | "notified"
  | "none"
  | "unconfirmed-alert"
  | "taken"
  | "opened"
  | "closed";

export type SosTone = "success" | "warning" | "neutral";

export interface SosView {
  state: SosStateName;
  tone: SosTone;
  title: string;
  /** Titre pour la barre du contrôle. */
  shortTitle: string;
  /** Texte annoncé au lecteur d'écran avec le titre : ne contient aucun compteur. */
  detail: string | null;
  /** « Portée : … », seulement si ni le titre ni le détail ne la disent déjà. */
  scopeLine: string | null;
  /** Compteur de segments, non annoncé. */
  segments: string | null;
  position: string | null;
}

const plural = (n: number) => (n > 1 ? "s" : "");

const hhmm = (s: Stamp) => new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" }).format(s.toMillis());

/** Portée réelle ; `null` tant que rien ne permet de la connaître. */
function scopeLabel(ville: string | undefined, scope: SosRemote["alertScope"]): { long: string; short: string } | null {
  if (ville === "" || (scope === "country" && ville === undefined)) {
    return { long: ville === "" ? "tout le Cameroun (ville non renseignée)" : "tout le Cameroun", short: "tout le Cameroun" };
  }
  if (ville === undefined) return null;
  if (scope === "country") return { long: `tout le Cameroun (aucun avocat joint à ${ville})`, short: "tout le Cameroun" };
  return { long: `avocats de ${ville}`, short: ville };
}

function alertedTitle(count: number, ville: string | undefined, scope: SosRemote["alertScope"]): string {
  const lawyers = `${count} avocat${plural(count)} alerté${plural(count)}`;
  if (scope === "country" && ville) return `Aucun avocat joint à ${ville} : ${count} alerté${plural(count)} dans tout le Cameroun`;
  if (scope === "country" || ville === "") return `${lawyers} dans tout le Cameroun`;
  // Sans portée écrite par le serveur, on n'affirme pas la ville.
  if (scope === "city" && ville) return `${lawyers} à ${ville}`;
  return lawyers;
}

function positionLabel(local: SosLocal | null, remote: SosRemote | null): string | null {
  if (local?.positionSynced || (remote?.position && !remote.hasPendingWrites)) return "Position jointe";
  if (local?.positionStatus === "denied" || local?.positionStatus === "unavailable") {
    return "Position non jointe : GPS refusé ou indisponible";
  }
  return null;
}

/** `null` : ni le téléphone ni le serveur ne connaissent ce SOS. */
export function deriveSosState({ local: rawLocal, remote: rawRemote, online, now, releasedAt }: SosInput): SosView | null {
  const local = rawLocal && rawLocal.known !== false ? rawLocal : null;
  const remote = rawRemote ?? null;
  if (!local && !remote) return null;

  const ville = remote?.ville ?? local?.ville;
  const scope = scopeLabel(ville, remote?.alertScope);
  const scopeLine = scope ? `Portée : ${scope.long}` : null;
  const sent = local ? local.total - local.pending : 0;
  const count = local && local.total > 0 ? `${sent}/${local.total} segments` : null;

  const view = (
    state: SosStateName,
    tone: SosTone,
    title: string,
    detail: string | null,
    extra: Partial<SosView> = {},
  ): SosView => ({
    state,
    tone,
    title,
    shortTitle: title,
    detail,
    scopeLine,
    segments: count && `${count} envoyés${local!.pending > 0 && !online ? " · en attente de réseau" : ""}`,
    position: positionLabel(local, remote),
    ...extra,
  });

  if (remote) {
    if (remote.status === "closed") return view("closed", "neutral", "SOS clos", null, { scopeLine: null, position: null });

    const lawyer = `Avocat : ${remote.lawyerNom || "nom non communiqué"}`;
    if (remote.openedAt) {
      const callback = remote.driverTelephone ? "il va vous appeler" : "votre numéro n'est pas dans le dossier";
      return view("opened", "success", lawyer, `L'avocat écoute l'audio. Depuis ${hhmm(remote.openedAt)} · ${callback}`);
    }
    if (remote.takenAt || remote.status === "taken") {
      return view("taken", "success", lawyer, remote.takenAt ? hhmm(remote.takenAt) : null);
    }

    // Sans `notifiedCount`, `notifiedAt` ne prouve rien : ni « alertés », ni « aucun ».
    if (remote.notifiedAt && remote.notifiedCount !== undefined) {
      if (remote.notifiedCount > 0) {
        const title = alertedTitle(remote.notifiedCount, ville, remote.alertScope);
        return view("notified", "success", title, "En attente d'un avocat.", { scopeLine: null });
      }
      return view(
        "none",
        "warning",
        "Aucun avocat n'a été alerté",
        "Aucun avocat disponible au Cameroun pour le moment. N'attendez pas d'appel.\n" +
          "Votre SOS reste ouvert : un avocat peut encore le prendre, sans garantie.",
        { shortTitle: "Aucun avocat alerté", scopeLine: null },
      );
    }
  }

  const confirmed = !!local?.synced || (!!remote?.createdAt && !remote.hasPendingWrites);
  if (confirmed) {
    // Dossier remis à disposition : l'attente de l'alerte repart de la remise, jamais de la création.
    const released = !!remote?.excludedLawyerIds?.length;
    const since = released
      ? (releasedAt ?? remote?.lastDriverReleaseAt?.toMillis())
      : (local?.confirmedAt ?? remote?.createdAt?.toMillis());
    if (since !== undefined && now - since > ALERT_CONFIRM_MS) {
      return view(
        "unconfirmed-alert",
        "warning",
        "Alerte non confirmée",
        "Le SOS est envoyé, mais rien ne confirme qu'un avocat a été prévenu.",
      );
    }
    const search = released ? "Dossier de nouveau disponible. Recherche d'un avocat…" : "Recherche d'un avocat…";
    const detail = scopeLine ? `${scopeLine}. ${search}` : search;
    return view("confirmed", "success", "SOS envoyé", detail, {
      shortTitle: scope ? `SOS envoyé · ${scope.short}` : "SOS envoyé",
      scopeLine: null,
    });
  }

  if (!online) {
    return view("local", "warning", "En attente de réseau", "Gardez l'application ouverte. L'envoi reprendra.", {
      segments: local && local.total > 0 ? `${local.pending} segment${plural(local.pending)} audio prêt${plural(local.pending)}` : null,
    });
  }
  return view("sending", "warning", "SOS enregistré sur le téléphone", "Envoi en cours…", { segments: count });
}
