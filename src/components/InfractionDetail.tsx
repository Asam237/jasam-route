import { useState } from "react";
import { BookOpen, Check, CheckCircle2, Copy, MessageSquareQuote, ShieldAlert, Truck, Lock, XCircle, AlertTriangle, Info } from "lucide-react";
import { formatFcfa, type ResolvedInfraction } from "@/legal/resolve";
import { AUTHORITIES, DOMAINES } from "@/legal/authorities";
import { Alert, Badge, cx } from "./ui";

function Block({
  icon,
  title,
  step,
  children,
  dark,
  delay = 0,
}: {
  icon: React.ReactNode;
  title: string;
  /** Absent : pas de numéro d'étape (ordre réduit du contrôle). */
  step?: number;
  children: React.ReactNode;
  dark?: boolean;
  delay?: number;
}) {
  return (
    <section
      className={cx("animate-fade-up rounded-3xl p-5 sm:p-6", dark ? "bg-white/[.06]" : "border border-ink-100 bg-white shadow-card")}
      style={{ animationDelay: `${delay}ms` }}
    >
      <header className="mb-4 flex items-center gap-3">
        <span className={cx("grid h-9 w-9 place-items-center rounded-xl", dark ? "bg-white/10 text-white" : "bg-ink-900 text-white")}>{icon}</span>
        <div>
          {step !== undefined && (
            <p className={cx("text-xs font-bold uppercase tracking-wider", dark ? "text-white/70" : "text-ink-500")}>Étape {step}</p>
          )}
          <h2 className={cx("text-lg font-bold", dark ? "text-white" : "text-ink-900")}>{title}</h2>
        </div>
      </header>
      {children}
    </section>
  );
}

function Permission({ allowed, label, detail, dark }: { allowed: boolean; label: string; detail?: string; dark?: boolean }) {
  return (
    <li
      className={cx(
        "flex items-start gap-3 rounded-2xl p-3.5",
        allowed ? (dark ? "bg-amber-400/10" : "bg-amber-50") : dark ? "bg-brand-400/10" : "bg-brand-50",
      )}
    >
      {allowed ? (
        <AlertTriangle className={cx("mt-0.5 h-5 w-5 shrink-0", dark ? "text-amber-300" : "text-amber-600")} />
      ) : (
        <XCircle className={cx("mt-0.5 h-5 w-5 shrink-0", dark ? "text-brand-400" : "text-brand-600")} />
      )}
      <div>
        <p className={cx("font-semibold", dark ? "text-white" : "text-ink-900")}>
          {label} : <span className="font-extrabold">{allowed ? "OUI" : "NON"}</span>
        </p>
        {detail && <p className={cx("text-sm", dark ? "text-white/60" : "text-ink-600")}>{detail}</p>}
      </div>
    </li>
  );
}

/** `compact` : pendant un contrôle, la phrase à dire remonte juste sous les alertes. */
export function InfractionDetail({ inf, dark, compact }: { inf: ResolvedInfraction; dark?: boolean; compact?: boolean }) {
  const [copied, setCopied] = useState(false);
  const muted = dark ? "text-white/60" : "text-ink-500";

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(inf.actionTerrain);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* presse-papiers indisponible */
    }
  };

  const say = (
    <Block icon={<MessageSquareQuote className="h-5 w-5" />} title="Quoi dire" step={compact ? undefined : 3} dark={dark} delay={compact ? 40 : 120}>
      <blockquote
        className={cx(
          "rounded-2xl border-l-4 p-4 text-lg font-semibold leading-relaxed",
          dark ? "border-brand-400 bg-brand-400/10 text-white" : "border-brand-500 bg-brand-50 text-ink-900",
        )}
      >
        « {inf.actionTerrain} »
      </blockquote>
      <button
        type="button"
        onClick={copy}
        className={cx(
          "mt-3 inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold transition",
          dark ? "text-white/70 hover:bg-white/10 focus-visible:outline-brand-400" : "text-ink-500 hover:bg-ink-100",
        )}
      >
        {copied ? <Check className="h-4 w-4 text-brand-500" /> : <Copy className="h-4 w-4" />}
        {copied ? "Copié" : "Copier la phrase"}
      </button>
    </Block>
  );

  return (
    <div className="space-y-4">
      <div className="animate-fade-up">
        <div className="mb-2 flex flex-wrap gap-1.5">
          {inf.domaines.map((d) => (
            <Badge key={d} tone="neutral" className={dark ? "!bg-white/10 !text-white/80" : ""}>
              {DOMAINES[d]}
            </Badge>
          ))}
          <Badge tone="neutral" className={dark ? "!bg-white/10 !text-white/80" : ""}>
            Classe {inf.classe}
          </Badge>
        </div>
        <h1
          tabIndex={compact ? -1 : undefined}
          // Le titre ne reçoit le focus que par programme, à l'ouverture de la fiche.
          className={cx("text-2xl font-extrabold leading-tight tracking-tight focus-visible:outline-none sm:text-3xl", dark ? "text-white" : "text-ink-900")}
        >
          {inf.libelle}
        </h1>
      </div>

      {!inf.valide && (
        <Alert tone="warning" icon={<Info className="h-5 w-5" />} className={dark ? "!border-amber-400/30 !bg-amber-400/10 !text-amber-100" : ""}>
          Référence et montant <strong>en cours de validation</strong> par un juriste. À vérifier avant de vous en prévaloir.
        </Alert>
      )}

      {inf.alerte && (
        <Alert
          tone="danger"
          icon={<ShieldAlert className="h-5 w-5" />}
          title="Attention : agent non compétent"
          className={dark ? "!border-sos-400/40 !bg-sos-500/15 !text-sos-100" : ""}
        >
          {inf.alerte}
        </Alert>
      )}

      {compact && say}

      <Block icon={<BookOpen className="h-5 w-5" />} title="Ce que dit la loi" step={compact ? undefined : 1} dark={dark} delay={40}>
        <p className={cx("text-sm font-semibold", muted)}>Amende forfaitaire maximale</p>
        <p className={cx("mt-0.5 text-4xl font-extrabold tabular-nums tracking-tight", dark ? "text-brand-400" : "text-brand-700")}>
          {formatFcfa(inf.amendeForfaitaire)}
        </p>
        <p className={cx("mt-3 text-sm", muted)}>
          Base légale : <span className={dark ? "text-white/90" : "text-ink-800"}>{inf.baseLegale}</span>
        </p>
        <p className={cx("mt-1 text-sm", muted)}>
          Agents compétents :{" "}
          <span className={dark ? "text-white/90" : "text-ink-800"}>{inf.competents.map((k) => AUTHORITIES[k].label).join(", ")}</span>
        </p>
      </Block>

      <Block icon={<ShieldAlert className="h-5 w-5" />} title="Ce que l'agent peut faire" step={compact ? undefined : 2} dark={dark} delay={80}>
        <ul className="space-y-2.5">
          <Permission
            dark={dark}
            allowed={inf.fourriereAutorisee}
            label="Fourrière"
            detail={
              inf.fourriereAutorisee
                ? inf.fourriereType === "MUNICIPALE"
                  ? "Uniquement fourrière municipale, sur décision de la Police Municipale."
                  : "Exigez le PV écrit et le lieu exact de la fourrière."
                : "L'agent n'a pas le droit d'envoyer votre véhicule en fourrière pour ce motif."
            }
          />
          <Permission
            dark={dark}
            allowed={inf.immobilisationAutorisee}
            label="Immobilisation"
            detail={inf.immobilisationAutorisee ? "Seulement le temps de régulariser la situation." : undefined}
          />
          <li className={cx("flex items-start gap-3 rounded-2xl p-3.5", dark ? "bg-white/5" : "bg-ink-50")}>
            <Lock className={cx("mt-0.5 h-5 w-5 shrink-0", dark ? "text-white/60" : "text-ink-500")} />
            <p className={cx("text-sm", dark ? "text-white/80" : "text-ink-700")}>
              Aucun paiement en espèces à l'agent : l'amende se paie à la recette, sur présentation du PV.
            </p>
          </li>
        </ul>
        <p className={cx("mt-4 flex items-start gap-2 text-[15px] font-medium", dark ? "text-white/90" : "text-ink-800")}>
          <Truck className="mt-0.5 h-5 w-5 shrink-0 opacity-60" />
          {inf.conseilLegalTech}
        </p>
      </Block>

      {!compact && say}

      <p className={cx("flex items-center justify-center gap-1.5 pt-1 text-center text-xs", muted)}>
        <CheckCircle2 className="h-3.5 w-3.5" /> Disponible hors ligne
      </p>
    </div>
  );
}
