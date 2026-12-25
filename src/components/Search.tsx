import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Link } from "react-router-dom";
import { Check, ChevronRight, Search as SearchIcon, X, AlertTriangle, Truck } from "lucide-react";
import { useInfractionBase } from "@/legal/store";
import { formatFcfa, type ResolvedInfraction } from "@/legal/resolve";
import { AUTHORITIES, AUTHORITY_KEYS, type AuthorityKey } from "@/legal/authorities";
import { useDebounced } from "@/lib/hooks";
import { cx } from "./ui";

const SUGGESTIONS = ["extincteur", "stationnement", "permis", "assurance", "ceinture", "téléphone"];

export function AuthorityPicker({
  value,
  onChange,
  dark,
}: {
  value: AuthorityKey | null;
  onChange: (k: AuthorityKey | null) => void;
  dark?: boolean;
}) {
  const groupRef = useRef<HTMLDivElement>(null);

  // Clavier d'un groupe radio : une seule puce tabulable, les flèches déplacent et choisissent.
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (i + step + AUTHORITY_KEYS.length) % AUTHORITY_KEYS.length;
    onChange(AUTHORITY_KEYS[next]);
    groupRef.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus();
  };

  return (
    <div ref={groupRef} role="radiogroup" aria-label="Qui vous contrôle ?" className="flex flex-wrap gap-2">
      {AUTHORITY_KEYS.map((k, i) => {
        const active = value === k;
        return (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active || (!value && i === 0) ? 0 : -1}
            onKeyDown={(e) => onKeyDown(e, i)}
            onClick={() => onChange(active ? null : k)}
            className={cx(
              "inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 py-2 text-sm font-semibold transition-all duration-150 active:scale-95",
              dark && "focus-visible:outline-brand-400",
              dark
                ? active
                  ? "border-white bg-white text-ink-900"
                  : "border-white/20 text-white/80 hover:border-white/40"
                : active
                  ? "border-ink-900 bg-ink-900 text-white"
                  : "border-ink-200 bg-white text-ink-700 hover:border-ink-300",
            )}
          >
            {active && <Check className="h-4 w-4 shrink-0" aria-hidden />}
            {AUTHORITIES[k].short}
          </button>
        );
      })}
    </div>
  );
}

export function ResultRow({
  inf,
  href,
  onSelect,
  dark,
}: {
  inf: ResolvedInfraction;
  href?: string;
  onSelect?: () => void;
  dark?: boolean;
}) {
  const content = (
    <>
      <div className="min-w-0 flex-1">
        <p className={cx("font-semibold leading-snug", dark ? "text-white" : "text-ink-900")}>{inf.libelle}</p>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <span className={cx("font-bold tabular-nums", dark ? "text-brand-400" : "text-brand-700")}>
            {formatFcfa(inf.amendeForfaitaire)}
          </span>
          <span className={cx("inline-flex items-center gap-1", dark ? "text-white/60" : "text-ink-500")}>
            <Truck className="h-3.5 w-3.5" />
            {inf.fourriereAutorisee ? "Fourrière possible" : "Pas de fourrière"}
          </span>
        </div>
        {inf.alerte && (
          <p className={cx("mt-2 flex items-start gap-1.5 text-sm font-semibold", dark ? "text-amber-300" : "text-amber-700")}>
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            Agent non compétent
          </p>
        )}
      </div>
      <ChevronRight className={cx("h-5 w-5 shrink-0 transition-transform group-hover:translate-x-0.5", dark ? "text-white/60" : "text-ink-400")} />
    </>
  );
  const cls = cx(
    "group flex min-h-16 w-full animate-fade-up items-center gap-3 rounded-2xl p-4 text-left transition-colors",
    dark ? "bg-white/5 hover:bg-white/10 focus-visible:outline-brand-400" : "border border-ink-100 bg-white shadow-card hover:border-ink-200",
  );
  if (href)
    return (
      <Link to={href} className={cls}>
        {content}
      </Link>
    );
  return (
    <button type="button" onClick={onSelect} className={cls}>
      {content}
    </button>
  );
}

export function useInfractionSearch(query: string, authority: AuthorityKey | null) {
  const base = useInfractionBase();
  const q = useDebounced(query, 120);
  const results = useMemo(() => base.resolve(q, authority), [base, q, authority]);
  return { results, debounced: q, base };
}

export function SearchInput({
  value,
  onChange,
  dark,
  autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  dark?: boolean;
  autoFocus?: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="relative">
      <SearchIcon className={cx("pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2", dark ? "text-white/70" : "text-ink-500")} />
      <input
        ref={ref}
        type="search"
        inputMode="search"
        enterKeyHint="search"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Motif : extincteur, stationnement…"
        aria-label="Rechercher une infraction"
        className={cx(
          "min-h-14 w-full rounded-2xl pl-12 pr-14 text-[17px] transition focus:outline-none",
          dark
            ? "bg-white/10 text-white placeholder:text-white/70 focus:bg-white/15 focus:ring-2 focus:ring-brand-400"
            : "border border-ink-400 bg-white text-ink-900 shadow-card placeholder:text-ink-500 focus:border-brand-700 focus:ring-2 focus:ring-brand-700",
        )}
      />
      {value && (
        <button
          type="button"
          onClick={() => {
            onChange("");
            ref.current?.focus();
          }}
          className={cx(
            "absolute right-1.5 top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full",
            dark ? "text-white/70 hover:bg-white/10 focus-visible:outline-brand-400" : "text-ink-500 hover:bg-ink-100",
          )}
          aria-label="Effacer"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

/** Recherche complète : champ, choix de l'autorité, résultats. */
export function InfractionSearch({
  dark,
  onSelect,
  authority,
  onAuthorityChange,
}: {
  dark?: boolean;
  onSelect?: (slug: string) => void;
  authority: AuthorityKey | null;
  onAuthorityChange: (k: AuthorityKey | null) => void;
}) {
  const [query, setQuery] = useState("");
  const { results, debounced } = useInfractionSearch(query, authority);
  const authorityParam = authority ? `?agent=${authority}` : "";

  return (
    <div className="space-y-4">
      <SearchInput value={query} onChange={setQuery} dark={dark} />
      <div>
        <p className={cx("mb-2 text-sm font-semibold", dark ? "text-white/60" : "text-ink-500")}>Qui vous contrôle ?</p>
        <AuthorityPicker value={authority} onChange={onAuthorityChange} dark={dark} />
      </div>

      {debounced.trim().length >= 2 ? (
        results.length > 0 ? (
          <ul className="space-y-2.5" aria-label="Résultats">
            {results.map((r) => (
              <li key={r.slug}>
                <ResultRow
                  inf={r}
                  dark={dark}
                  href={onSelect ? undefined : `/infraction/${r.slug}${authorityParam}`}
                  onSelect={onSelect ? () => onSelect(r.slug) : undefined}
                />
              </li>
            ))}
          </ul>
        ) : (
          <p className={cx("animate-fade-in rounded-2xl p-4 text-center", dark ? "bg-white/5 text-white/60" : "bg-white text-ink-500")}>
            Aucune infraction trouvée pour « {debounced} ». Essayez un autre mot.
          </p>
        )
      ) : (
        <div className="flex flex-wrap gap-2">
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setQuery(s)}
              className={cx(
                "min-h-11 rounded-full px-4 py-2 text-sm transition",
                dark ? "bg-white/5 text-white/70 hover:bg-white/10 focus-visible:outline-brand-400" : "bg-ink-100 text-ink-600 hover:bg-ink-200",
              )}
            >
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
