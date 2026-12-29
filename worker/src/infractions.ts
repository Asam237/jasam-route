const DOMAINES = new Set(["CODE_CEMAC", "ARRETE_MUNICIPAL", "STATIONNEMENT"]);

export interface PublishedInfraction {
  slug: string;
  keywords: string[];
  libelle: string;
  domaines: string[];
  classe: number;
  baseLegale: string;
  amendeForfaitaire: number;
  fourriereAutorisee: boolean;
  fourriereType?: "MUNICIPALE" | "NATIONALE";
  immobilisationAutorisee: boolean;
  actionTerrain: string;
  conseilLegalTech: string;
  valide: boolean;
}

const str = (v: unknown, max = 2000) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Ne publie que des champs connus et typés : le fichier est servi publiquement à tous les téléphones. */
export function sanitizeInfraction(slug: string, d: Record<string, unknown>): PublishedInfraction | null {
  const libelle = str(d.libelle, 200);
  const domaines = Array.isArray(d.domaines) ? d.domaines.filter((x): x is string => typeof x === "string" && DOMAINES.has(x)) : [];
  const keywords = Array.isArray(d.keywords) ? d.keywords.filter((x): x is string => typeof x === "string").map((k) => k.slice(0, 60)) : [];
  const amende = Number(d.amendeForfaitaire);
  if (!libelle || domaines.length === 0 || !Number.isFinite(amende)) return null;

  const out: PublishedInfraction = {
    slug,
    keywords,
    libelle,
    domaines,
    classe: Number.isFinite(Number(d.classe)) ? Number(d.classe) : 0,
    baseLegale: str(d.baseLegale, 300),
    amendeForfaitaire: Math.max(0, Math.round(amende)),
    fourriereAutorisee: d.fourriereAutorisee === true,
    immobilisationAutorisee: d.immobilisationAutorisee === true,
    actionTerrain: str(d.actionTerrain),
    conseilLegalTech: str(d.conseilLegalTech),
    valide: d.valide === true,
  };
  if (out.fourriereAutorisee && (d.fourriereType === "MUNICIPALE" || d.fourriereType === "NATIONALE")) out.fourriereType = d.fourriereType;
  return out;
}
