import { useState, type FormEvent } from "react";
import type { Infraction } from "@/lib/types";
import { DOMAINES, type Domaine } from "@/legal/authorities";
import { Input, Select, Textarea, Toggle, cx } from "@/components/ui";
import { normalize } from "@/legal/resolve";

export const EMPTY_INFRACTION: Infraction = {
  slug: "",
  keywords: [],
  libelle: "",
  domaines: ["CODE_CEMAC"],
  classe: 2,
  baseLegale: "",
  amendeForfaitaire: 0,
  fourriereAutorisee: false,
  immobilisationAutorisee: false,
  actionTerrain: "",
  conseilLegalTech: "",
  valide: false,
};

export function slugify(s: string) {
  return normalize(s)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

type Errors = Partial<Record<keyof Infraction, string>>;

export function validateInfraction(i: Infraction): Errors {
  const e: Errors = {};
  if (!/^[a-z0-9-]{3,60}$/.test(i.slug)) e.slug = "3 à 60 caractères : lettres minuscules, chiffres, tirets.";
  if (i.libelle.trim().length < 4) e.libelle = "Libellé trop court.";
  if (i.keywords.length === 0) e.keywords = "Au moins un mot-clé.";
  if (i.domaines.length === 0) e.domaines = "Au moins un domaine.";
  if (!Number.isFinite(i.amendeForfaitaire) || i.amendeForfaitaire < 0) e.amendeForfaitaire = "Montant invalide.";
  if (!i.baseLegale.trim()) e.baseLegale = "Base légale obligatoire.";
  if (!i.actionTerrain.trim()) e.actionTerrain = "Phrase à dire obligatoire.";
  if (!i.conseilLegalTech.trim()) e.conseilLegalTech = "Conseil obligatoire.";
  return e;
}

export function InfractionForm({
  initial,
  isNew,
  onSubmit,
  formId,
}: {
  initial: Infraction;
  isNew: boolean;
  onSubmit: (i: Infraction) => void;
  formId: string;
}) {
  const [v, setV] = useState<Infraction>(initial);
  const [keywords, setKeywords] = useState(initial.keywords.join(", "));
  const [errors, setErrors] = useState<Errors>({});
  const [slugTouched, setSlugTouched] = useState(!isNew);

  const set = <K extends keyof Infraction>(k: K, val: Infraction[K]) => setV((x) => ({ ...x, [k]: val }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next: Infraction = {
      ...v,
      libelle: v.libelle.trim(),
      keywords: keywords
        .split(",")
        .map((k) => normalize(k))
        .filter(Boolean),
      amendeForfaitaire: Math.round(Number(v.amendeForfaitaire)),
      classe: Math.round(Number(v.classe)),
    };
    if (!next.fourriereAutorisee) delete next.fourriereType;
    const errs = validateInfraction(next);
    setErrors(errs);
    if (Object.keys(errs).length === 0) onSubmit(next);
  };

  const toggleDomaine = (d: Domaine) =>
    set("domaines", v.domaines.includes(d) ? v.domaines.filter((x) => x !== d) : [...v.domaines, d]);

  return (
    <form id={formId} onSubmit={submit} className="space-y-4" noValidate>
      <Input
        label="Libellé"
        value={v.libelle}
        error={errors.libelle}
        onChange={(e) => {
          set("libelle", e.target.value);
          if (!slugTouched) set("slug", slugify(e.target.value));
        }}
      />
      <Input
        label="Identifiant (slug)"
        value={v.slug}
        disabled={!isNew}
        error={errors.slug}
        hint={isNew ? "Utilisé dans l'adresse de la fiche. Non modifiable ensuite." : undefined}
        onChange={(e) => {
          setSlugTouched(true);
          set("slug", e.target.value);
        }}
      />
      <Input label="Mots-clés (séparés par des virgules)" value={keywords} error={errors.keywords} onChange={(e) => setKeywords(e.target.value)} hint="Pensez aux fautes et abréviations : « extinct », « garé »…" />

      <div className="space-y-1.5">
        <p className="text-sm font-semibold text-ink-800">Domaines</p>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(DOMAINES) as Domaine[]).map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => toggleDomaine(d)}
              className={cx(
                "rounded-full border px-3 py-1.5 text-sm font-semibold transition",
                v.domaines.includes(d) ? "border-ink-900 bg-ink-900 text-white" : "border-ink-200 text-ink-600 hover:border-ink-300",
              )}
            >
              {DOMAINES[d]}
            </button>
          ))}
        </div>
        {errors.domaines && <p className="text-sm text-sos-600">{errors.domaines}</p>}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Select label="Classe" value={v.classe} onChange={(e) => set("classe", Number(e.target.value))}>
          {[1, 2, 3, 4, 5].map((c) => (
            <option key={c} value={c}>
              Classe {c}
            </option>
          ))}
        </Select>
        <Input
          label="Amende forfaitaire (F CFA)"
          type="number"
          inputMode="numeric"
          min={0}
          step={100}
          value={v.amendeForfaitaire}
          error={errors.amendeForfaitaire}
          onChange={(e) => set("amendeForfaitaire", Number(e.target.value))}
        />
      </div>
      <Input label="Base légale" value={v.baseLegale} error={errors.baseLegale} onChange={(e) => set("baseLegale", e.target.value)} placeholder="Code CEMAC, art. …" />

      <div className="space-y-4 rounded-2xl bg-ink-50 p-4">
        <Toggle label="Fourrière autorisée" checked={v.fourriereAutorisee} onChange={(x) => set("fourriereAutorisee", x)} />
        {v.fourriereAutorisee && (
          <Select label="Type de fourrière" value={v.fourriereType ?? "NATIONALE"} onChange={(e) => set("fourriereType", e.target.value as Infraction["fourriereType"])}>
            <option value="NATIONALE">Nationale</option>
            <option value="MUNICIPALE">Municipale</option>
          </Select>
        )}
        <Toggle label="Immobilisation autorisée" checked={v.immobilisationAutorisee} onChange={(x) => set("immobilisationAutorisee", x)} />
      </div>

      <Textarea label="Quoi dire (phrase pour le conducteur)" value={v.actionTerrain} error={errors.actionTerrain} onChange={(e) => set("actionTerrain", e.target.value)} />
      <Textarea label="Conseil" value={v.conseilLegalTech} error={errors.conseilLegalTech} onChange={(e) => set("conseilLegalTech", e.target.value)} />

      <div className="rounded-2xl border border-brand-200 bg-brand-50 p-4">
        <Toggle
          label="Validé par un juriste"
          description="Sinon, la fiche affiche un avertissement au conducteur."
          checked={v.valide}
          onChange={(x) => set("valide", x)}
        />
      </div>
    </form>
  );
}
