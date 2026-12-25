import { Link } from "react-router-dom";
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  ChevronRight,
  CircleSlash,
  CloudOff,
  CloudUpload,
  Headphones,
  MapPin,
  MapPinOff,
  UserCheck,
  type LucideIcon,
} from "lucide-react";
import type { SosStateName, SosTone, SosView } from "@/sos/sosState";
import { cx } from "./ui";

const icons: Record<SosStateName, LucideIcon> = {
  local: CloudOff,
  sending: CloudUpload,
  confirmed: CheckCircle2,
  notified: BellRing,
  none: AlertTriangle,
  "unconfirmed-alert": AlertTriangle,
  taken: UserCheck,
  opened: Headphones,
  closed: CircleSlash,
};

const tones: Record<SosTone, string> = {
  success: "border-brand-200 bg-brand-50 text-brand-700",
  warning: "border-amber-200 bg-amber-50 text-amber-900",
  neutral: "border-ink-200 bg-ink-100 text-ink-700",
};

export interface SosStateProps {
  view: SosView;
  /** `bar` : écran de contrôle ; `card` : suivi. */
  variant?: "bar" | "card";
  /** Lien « Suivre » de la barre. */
  followTo?: string;
  /** Affiche « Réessayer maintenant » tant que le SOS n'est pas parti. À ne passer qu'en ligne. */
  onRetry?: () => void;
  /** `false` si le parent annonce déjà les changements d'état. */
  announce?: boolean;
}

export function SosState({ view, variant = "card", followTo, onRetry, announce = true }: SosStateProps) {
  const Icon = icons[view.state];
  const Pin = view.position === "Position jointe" ? MapPin : MapPinOff;
  const bar = variant === "bar";
  const waiting = view.state === "local" || view.state === "sending";
  // La barre reste basse : le détail complet est sur le suivi.
  const detail = bar ? (view.state === "taken" || view.state === "opened" || waiting ? view.detail : null) : view.detail;

  return (
    <div className={cx("flex animate-fade-up gap-3 border", bar ? "items-center rounded-2xl p-3" : "rounded-2xl p-4", tones[view.tone])}>
      <Icon className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <div role={announce ? "status" : undefined}>
          {bar ? (
            <p className="text-base font-bold leading-tight">{view.shortTitle}</p>
          ) : (
            <h2 className="text-lg font-bold">{view.title}</h2>
          )}
          {detail && <p className="whitespace-pre-line text-sm">{detail}</p>}
        </div>
        {!bar && view.scopeLine && <p className="mt-1 text-sm">{view.scopeLine}</p>}
        {view.segments && <p className="text-sm tabular-nums">{view.segments}</p>}
        {view.position && (
          <p className="mt-1 flex items-start gap-1.5 text-sm">
            <Pin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            {view.position}
          </p>
        )}
        {onRetry && waiting && (
          <button
            type="button"
            onClick={onRetry}
            className="mt-3 min-h-11 rounded-xl border border-ink-400 bg-white px-4 text-sm font-semibold text-ink-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
          >
            Réessayer maintenant
          </button>
        )}
      </div>
      {followTo && (
        <Link
          to={followTo}
          aria-label="Suivre le SOS"
          className="flex min-h-12 shrink-0 items-center self-center rounded-xl px-2 text-sm font-bold underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
        >
          Suivre
          <ChevronRight className="h-4 w-4" aria-hidden />
        </Link>
      )}
    </div>
  );
}
