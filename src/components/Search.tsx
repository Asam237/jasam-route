import { useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, Search as SearchIcon, X, AlertTriangle, Truck } from "lucide-react";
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
  return (
    <div role="radiogroup" aria-label="Qui vous contrôle ?" className="flex flex-wrap gap-2">
      {AUTHORITY_KEYS.map((k) => {
        const active = value === k;
        return (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(active ? null : k)}
            className={cx(
              "rounded-full border px-3.5 py-2 text-sm font-semibold transition-all duration-150 active:scale-95",
              dark
                ? active
                  ? "border-white bg-white text-ink-900"
                  : "border-white/20 text-white/80 hover:border-white/40"
                : active
                  ? "border-ink-900 bg-ink-900 text-white"
                  : "border-ink-200 bg-white text-ink-700 hover:border-ink-300",
            )}
          >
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
  index = 0,
}: {
  inf: ResolvedInfraction;
  href?: string;
  onSelect?: () => void;
  dark?: boolean;
  index?: number;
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
      <ChevronRight className={cx("h-5 w-5 shrink-0 transition-transform group-hover:translate-x-0.5", dark ? "text-white/40" : "text-ink-300")} />
    </>
  );
  const cls = cx(
    "group flex w-full animate-fade-up items-center gap-3 rounded-2xl p-4 text-left transition-colors",
    dark ? "bg-white/5 hover:bg-white/10" : "border border-ink-100 bg-white shadow-card hover:border-ink-200",
  );
  const style = { animationDelay: `${Math.min(index, 6) * 30}ms` };
  if (href)
    return (
      <Link to={href} className={cls} style={style}>
        {content}
      </Link>
    );
  return (
    <button type="button" onClick={onSelect} className={cls} style={style}>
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
      <SearchIcon className={cx("pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2", dark ? "text-white/50" : "text-ink-400")} />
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
          "h-14 w-full rounded-2xl pl-12 pr-12 text-[17px] transition focus:outline-none",
          dark
            ? "bg-white/10 text-white placeholder:text-white/40 focus:bg-white/15 focus:ring-2 focus:ring-white/30"
            : "border border-ink-200 bg-white text-ink-900 shadow-card placeholder:text-ink-400 focus:border-brand-500 focus:ring-4 focus:ring-brand-500/15",
        )}
      />
      {value && (
        <button
          type="button"
          onClick={() => {
            onChange("");
            ref.current?.focus();
          }}
          className={cx("absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1.5", dark ? "text-white/60 hover:bg-white/10" : "text-ink-400 hover:bg-ink-100")}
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
            {results.map((r, i) => (
              <li key={r.slug}>
                <ResultRow
                  inf={r}
                  dark={dark}
                  index={i}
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
                "rounded-full px-3 py-1.5 text-sm transition",
                dark ? "bg-white/5 text-white/70 hover:bg-white/10" : "bg-ink-100 text-ink-600 hover:bg-ink-200",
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
