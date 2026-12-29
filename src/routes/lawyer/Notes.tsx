import { useEffect, useState } from "react";
import { Alert, Button, Skeleton, Textarea } from "@/components/ui";
import { useToast } from "@/components/toast";
import { saveNotes, watchLawyerNote } from "@/lib/db";
import { humanError } from "@/lib/errors";

/** Au-delà, l'envoi continue en arrière-plan : l'écran est libéré. */
const SAVE_WAIT_MS = 5_000;

/** Notes de l'avocat, lisibles par lui seul. */
export function Notes({ sosId }: { sosId: string }) {
  const toast = useToast();
  const [stored, setStored] = useState<string | null | undefined>(undefined);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => watchLawyerNote(sosId, (t) => (setStored(t), setError(null)), setError), [sosId]);

  if (error) return <Alert tone="danger">Notes indisponibles. {humanError(error)}</Alert>;
  if (stored === undefined) {
    return (
      <div role="status">
        <p className="mb-2 text-sm text-ink-500">Chargement de vos notes…</p>
        <Skeleton className="h-24" />
      </div>
    );
  }

  const value = draft ?? stored ?? "";

  const save = async () => {
    setSaving(true);
    try {
      const written = saveNotes(sosId, value);
      const late = await Promise.race([
        written.then(() => false),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(true), SAVE_WAIT_MS)),
      ]);
      if (late) {
        written.catch((e) => toast.error(humanError(e)));
        toast.info("Notes pas encore envoyées : gardez l'application ouverte, elles partiront au retour du réseau.");
      } else toast.success("Notes enregistrées.");
    } catch (err) {
      toast.error(humanError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3">
      <Textarea label="Notes privées" value={value} onChange={(e) => setDraft(e.target.value)} maxLength={4000} placeholder="Faits, agent, matricule, suite à donner…" />
      <Button variant="outline" size="sm" loading={saving} onClick={() => void save()}>
        Enregistrer les notes
      </Button>
    </div>
  );
}
