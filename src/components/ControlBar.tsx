import { Link } from "react-router-dom";
import { AlertTriangle, CloudOff, Mic, MicOff, Siren, type LucideIcon } from "lucide-react";
import { formatDuration } from "@/lib/hooks";
import type { SosStateName } from "@/sos/sosState";
import { cx } from "./ui";

/** `sos-offline` : SOS non encore confirmé par le serveur, sans réseau. */
export type ControlBarStatus = "recording" | "sos" | "sos-offline" | "silent" | "recovered";

export interface ControlBarProps {
  status: ControlBarStatus;
  /** Durée du contrôle, affichée pour `recording` et `sos`. */
  elapsedMs?: number;
  to?: string;
  className?: string;
}

/**
 * Un enregistrement tourne. Liste explicite : toute autre phase (dont `recovered`) n'en est pas une.
 * Avec `recovered`, `sending` est un SOS envoyé sans micro : rien n'enregistre non plus.
 */
export function isControlRunning(phase: string, recovered?: unknown): boolean {
  return !recovered && (phase === "recording" || phase === "sending" || phase === "live");
}

/** `null` : pas de barre. Sans son capté, l'alerte passe devant le SOS, sauf s'il attend encore le réseau. */
export function controlBarStatus(
  v: { phase: string; recorderState: string; sosId: string | null; recovered?: unknown },
  sos: SosStateName | null | undefined,
): ControlBarStatus | null {
  if (v.phase === "recovered" || v.recovered) return "recovered";
  if (!isControlRunning(v.phase)) return null;
  if (v.sosId && sos === "local") return "sos-offline";
  if (v.recorderState === "error" || v.recorderState === "interrupted") return "silent";
  return v.sosId ? "sos" : "recording";
}

/** Heure sans les secondes : « 14:07 ». */
export function formatClock(at: number): string {
  return new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" }).format(at);
}

const dark = "text-white focus-visible:ring-brand-400";
const amber = "bg-amber-50 text-amber-900 focus-visible:ring-brand-700";

const config: Record<ControlBarStatus, { icon: LucideIcon; label: string; action: string; style: string; timed?: boolean; alert?: boolean }> = {
  recording: { icon: Mic, label: "Contrôle en cours", action: "Revenir", style: cx("bg-ink-900", dark), timed: true },
  sos: { icon: Siren, label: "SOS", action: "Revenir", style: cx("bg-sos-700", dark), timed: true },
  "sos-offline": { icon: CloudOff, label: "SOS en attente de réseau", action: "Revenir", style: cx("bg-sos-700", dark) },
  silent: { icon: MicOff, label: "Aucun son capté", action: "Revenir", style: amber, alert: true },
  recovered: { icon: AlertTriangle, label: "Enregistrement interrompu", action: "Voir", style: amber, alert: true },
};

/** Indicateur de contrôle en cours hors de `/vigilance`. Le parent le place et lui réserve sa hauteur. */
export function ControlBar({ status, elapsedMs, to = "/vigilance", className }: ControlBarProps) {
  const { icon: Icon, label, action, style, timed, alert } = config[status];
  return (
    <>
      {/* Annonce sans le chronomètre. */}
      <span className="sr-only" role={alert ? "alert" : "status"}>
        {label}
      </span>
      <Link
        to={to}
        className={cx(
          "flex min-h-12 w-full items-center justify-center gap-2 px-4 py-2 text-sm font-semibold shadow-lift",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset",
          style,
          className,
        )}
      >
        <Icon className="h-5 w-5 shrink-0" aria-hidden />
        <span>{label}</span>
        {timed && elapsedMs !== undefined && <span className="tabular-nums">· {formatDuration(elapsedMs)}</span>}
        <span>
          · <span className="underline underline-offset-4">{action}</span>
        </span>
      </Link>
    </>
  );
}
