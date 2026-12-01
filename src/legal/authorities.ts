export type Domaine = "CODE_CEMAC" | "ARRETE_MUNICIPAL" | "STATIONNEMENT";

export const DOMAINES: Record<Domaine, string> = {
  CODE_CEMAC: "Code CEMAC",
  ARRETE_MUNICIPAL: "Arrêté municipal",
  STATIONNEMENT: "Stationnement",
};

export const AUTHORITIES = {
  POLICE: { label: "Police Nationale", short: "Police", competence: ["CODE_CEMAC"] as Domaine[] },
  GENDARMERIE: { label: "Gendarmerie", short: "Gendarmerie", competence: ["CODE_CEMAC"] as Domaine[] },
  POLICE_MUNI: {
    label: "Police Municipale",
    short: "Municipale",
    competence: ["ARRETE_MUNICIPAL", "STATIONNEMENT"] as Domaine[],
  },
} as const;

export type AuthorityKey = keyof typeof AUTHORITIES;

export const AUTHORITY_KEYS = Object.keys(AUTHORITIES) as AuthorityKey[];

export function isAuthorityKey(v: unknown): v is AuthorityKey {
  return typeof v === "string" && v in AUTHORITIES;
}
