import { useEffect, useState, type FormEvent } from "react";
import { CheckCircle2, Clock, Phone } from "lucide-react";
import { Alert, Button, Card, Input } from "./ui";
import { PHONE_ERROR } from "./PrepCard";
import { getPendingSos, onQueueChange } from "@/audio/queue";
import { onPhoneOutboxChange, queuePhone, readPhone, type PhoneEntry } from "@/sos/phoneOutbox";
import { formatPhone } from "@/lib/phone";
import { reportError } from "@/lib/errors";

export type PhoneStep =
  | { kind: "hidden" }
  /** Aucun numéro : à ajouter. */
  | { kind: "missing" }
  | { kind: "waiting"; telephone: string }
  /** Parti avec le SOS, pas encore arrivé sur le serveur. */
  | { kind: "with-sos"; telephone: string }
  | { kind: "saved"; telephone: string }
  | { kind: "closed-failure"; telephone: string }
  | { kind: "refused"; telephone: string };

export interface PhoneSources {
  /** `undefined` : lecture en cours. */
  entry: PhoneEntry | null | undefined;
  /** Numéro du dossier confirmé par le serveur ; `undefined` : dossier pas encore lu. */
  dossier: string | undefined;
  /** Numéro joint au SOS encore dans la file. */
  local: string;
  closed: boolean;
}

export function phoneStep({ entry, dossier, local, closed }: PhoneSources): PhoneStep {
  if (entry === undefined) return { kind: "hidden" };
  if (entry?.state === "failed") {
    if (entry.reason === "closed") return { kind: "closed-failure", telephone: entry.telephone };
    return closed ? { kind: "hidden" } : { kind: "refused", telephone: entry.telephone };
  }
  if (closed) return { kind: "hidden" };
  if (entry) return { kind: "waiting", telephone: entry.telephone };
  if (dossier) return { kind: "saved", telephone: dossier };
  if (dossier === undefined && local) return { kind: "with-sos", telephone: local };
  return { kind: "missing" };
}

function usePhoneSources(sosId: string) {
  const [state, setState] = useState<{ id: string; entry: PhoneEntry | null; local: string }>();
  useEffect(() => {
    let alive = true;
    let latest = 0;
    const refresh = () => {
      const turn = ++latest;
      Promise.all([readPhone(sosId), getPendingSos(sosId)])
        .then(([entry, sos]) => alive && turn === latest && setState({ id: sosId, entry, local: sos?.driverTelephone ?? "" }))
        .catch((e) => {
          reportError(e, "sos phone");
          if (alive) setState((s) => (s?.id === sosId ? s : { id: sosId, entry: null, local: "" }));
        });
    };
    refresh();
    const offPhone = onPhoneOutboxChange(refresh);
    const offQueue = onQueueChange(refresh);
    return () => {
      alive = false;
      offPhone();
      offQueue();
    };
  }, [sosId]);
  return state?.id === sosId ? state : undefined;
}

const linkCls =
  "min-h-11 rounded-lg px-1 text-left text-sm font-semibold text-ink-700 underline underline-offset-4 hover:text-ink-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700";

export interface SosPhoneViewProps {
  step: PhoneStep;
  online: boolean;
  /** Ce téléphone vient d'ajouter le numéro. */
  justAdded?: boolean;
  editing: boolean;
  dismissed: boolean;
  value: string;
  error: string | null;
  busy: boolean;
  onChange: (v: string) => void;
  onSubmit: (e: FormEvent) => void;
  onEdit: () => void;
  onCancel: () => void;
}

export function SosPhoneView(p: SosPhoneViewProps) {
  const { step, online } = p;
  if (step.kind === "hidden") return null;
  if (step.kind === "closed-failure") {
    return <Alert tone="warning">Le dossier est clos : le numéro {formatPhone(step.telephone)} n'a pas été ajouté.</Alert>;
  }

  const form = p.editing || step.kind === "refused" || (step.kind === "missing" && !p.dismissed);
  if (step.kind === "missing" && !form) {
    return (
      <button type="button" className={linkCls} onClick={p.onEdit}>
        Ajouter mon numéro
      </button>
    );
  }

  if (form) {
    const correcting = step.kind !== "missing" && step.kind !== "refused";
    return (
      <Card className="animate-fade-up p-5">
        <h2 className="mb-1 flex items-center gap-2 text-lg font-bold text-ink-900">
          <Phone className="h-5 w-5 text-brand-700" aria-hidden />
          {correcting ? "Corrigez votre numéro" : "Ajoutez votre numéro"}
        </h2>
        <p className="mb-3 text-sm text-ink-500">Pour que l'avocat vous rappelle.</p>
        {step.kind === "refused" && (
          <Alert tone="danger" className="mb-3">
            Le serveur a refusé le numéro {formatPhone(step.telephone)} : il n'est pas dans le dossier.
          </Alert>
        )}
        <form onSubmit={p.onSubmit} noValidate className="space-y-3">
          <Input
            label="Téléphone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="6 99 00 00 00"
            value={p.value}
            onChange={(e) => p.onChange(e.target.value)}
            error={p.error}
          />
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" variant="brand" loading={p.busy}>
              {correcting ? "Enregistrer ce numéro" : "Ajouter ce numéro"}
            </Button>
            {step.kind !== "refused" && (
              <button type="button" className={linkCls} onClick={p.onCancel}>
                {correcting ? "Annuler" : "Ignorer"}
              </button>
            )}
          </div>
        </form>
      </Card>
    );
  }

  if (step.kind === "missing") return null;
  const number = formatPhone(step.telephone);
  const text = {
    waiting: online
      ? `Numéro enregistré sur le téléphone : ${number}. Envoi au dossier en cours…`
      : `Numéro enregistré sur le téléphone : ${number}. Il sera joint au retour du réseau.`,
    "with-sos": `Numéro enregistré sur le téléphone : ${number}. Il part avec le SOS.`,
    saved: p.justAdded ? `Numéro ajouté au dossier : ${number}` : `Numéro au dossier : ${number}`,
  }[step.kind];
  const Icon = step.kind === "saved" ? CheckCircle2 : Clock;
  return (
    <Alert tone={step.kind === "saved" ? "success" : "info"} icon={<Icon className="h-5 w-5" aria-hidden />}>
      <p>{text}</p>
      <button type="button" className={linkCls} onClick={p.onEdit}>
        Corriger mon numéro
      </button>
    </Alert>
  );
}

export interface SosPhoneProps {
  sosId: string;
  uid?: string;
  dossier: string | undefined;
  closed: boolean;
  online: boolean;
}

/** Numéro ajouté ou corrigé après le SOS (US-05, Q6). Facultatif : ni fenêtre, ni focus automatique. */
export function SosPhone({ sosId, uid, dossier, closed, online }: SosPhoneProps) {
  const sources = usePhoneSources(sosId);
  const [editing, setEditing] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [typed, setTyped] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState(false);

  const step = phoneStep({ entry: sources?.entry, dossier, local: sources?.local ?? "", closed });
  const current = "telephone" in step ? step.telephone : "";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if ((await queuePhone(sosId, typed ?? current, uid)) === "invalid") return setError(PHONE_ERROR);
      setEditing(false);
      setTyped(null);
      setAdded(true);
    } catch (err) {
      reportError(err, "queue phone");
      setError("Le numéro n'a pas pu être enregistré. Réessayez.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SosPhoneView
      step={step}
      online={online}
      justAdded={added}
      editing={editing && !closed}
      dismissed={dismissed}
      value={typed ?? current}
      error={error}
      busy={busy}
      onChange={setTyped}
      onSubmit={submit}
      onEdit={() => {
        setDismissed(false);
        setEditing(true);
      }}
      onCancel={() => {
        setEditing(false);
        setDismissed(true);
        setTyped(null);
        setError(null);
      }}
    />
  );
}
