import Fuse from "fuse.js";
import type { Infraction } from "@/lib/types";
import { AUTHORITIES, AUTHORITY_KEYS, type AuthorityKey } from "./authorities";

export interface ResolvedInfraction extends Infraction {
  competents: AuthorityKey[];
  alerte: string | null;
}

/** Retire accents et casse : « garé » et « GARE » donnent la même chose. */
export function normalize(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();
}

export function competentAuthorities(inf: Pick<Infraction, "domaines">): AuthorityKey[] {
  return AUTHORITY_KEYS.filter((k) => AUTHORITIES[k].competence.some((c) => inf.domaines.includes(c)));
}

export function enrich(inf: Infraction, authority?: AuthorityKey | null): ResolvedInfraction {
  const competents = competentAuthorities(inf);
  const alerte =
    authority && !competents.includes(authority)
      ? `${AUTHORITIES[authority].label} n'est pas compétente pour cette infraction. ` +
        `Compétent${competents.length > 1 ? "s" : ""} : ${competents.map((k) => AUTHORITIES[k].label).join(", ")}.`
      : null;
  return { ...inf, competents, alerte };
}

type Indexed = Infraction & { _kw: string; _lib: string };

export function createResolver(infractions: Infraction[]) {
  const docs: Indexed[] = infractions.map((i) => ({
    ...i,
    _kw: i.keywords.map(normalize).join(" "),
    _lib: normalize(i.libelle),
  }));

  const fuse = new Fuse(docs, {
    keys: [
      { name: "_kw", weight: 0.6 },
      { name: "_lib", weight: 0.4 },
    ],
    threshold: 0.4,
    ignoreLocation: true,
    minMatchCharLength: 2,
  });

  return function resolveInfraction(keyword: string, authority?: AuthorityKey | null, limit = 12) {
    const q = normalize(keyword);
    if (q.length < 2) return [];
    return fuse.search(q, { limit }).map(({ item }) => {
      const { _kw, _lib, ...inf } = item;
      void _kw;
      void _lib;
      return enrich(inf, authority);
    });
  };
}

export function formatFcfa(n: number): string {
  return new Intl.NumberFormat("fr-FR").format(n).replace(/ | /g, " ") + " F CFA";
}
