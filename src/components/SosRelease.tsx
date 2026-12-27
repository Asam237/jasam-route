import { useState } from "react";
import { UserRoundX } from "lucide-react";
import { Alert, Button, Modal } from "./ui";
import { useToast } from "./toast";
import { releaseSos } from "@/lib/db";
import { humanError, reportError } from "@/lib/errors";
import { useNow } from "@/lib/hooks";
import { releaseRetryAt } from "@/sos/sosState";

/** Arrondi à la minute supérieure, comme le serveur : à l'heure affichée, la demande passe. */
const shownTime = (ms: number) =>
  new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" }).format(Math.ceil(ms / 60_000) * 60_000);

export interface SosReleaseProps {
  sosId: string;
  lawyerNom?: string;
  /** `lastDriverReleaseAt` du dossier. */
  lastReleaseAt?: number;
  online: boolean;
}

/** « Demander un autre avocat » (D3), avec confirmation. */
export function SosRelease({ sosId, lawyerNom, lastReleaseAt, online }: SosReleaseProps) {
  const toast = useToast();
  const now = useNow(5000);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [serverRetryAt, setServerRetryAt] = useState<number>();
  const retryAt = releaseRetryAt(lastReleaseAt, serverRetryAt, now);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      const { released } = await releaseSos({ sosId });
      toast.info(released ? "Votre dossier est de nouveau disponible." : "Votre dossier était déjà disponible.");
    } catch (err) {
      reportError(err, "release sos");
      const e = err as { code?: string; details?: { retryAt?: unknown } };
      if (e.code === "functions/resource-exhausted" && typeof e.details?.retryAt === "number") setServerRetryAt(e.details.retryAt);
      setError(humanError(err));
    } finally {
      setBusy(false);
      setOpen(false);
    }
  };

  return (
    <div className="space-y-2">
      <Button
        variant="outline"
        block
        icon={<UserRoundX className="h-4 w-4" aria-hidden />}
        disabled={!online || retryAt !== null}
        onClick={() => setOpen(true)}
      >
        Demander un autre avocat
      </Button>
      {error ? (
        <Alert tone="danger">{error}</Alert>
      ) : retryAt !== null ? (
        <p className="text-sm text-ink-600">Vous pourrez demander un autre avocat à partir de {shownTime(retryAt)}.</p>
      ) : !online ? (
        <p className="text-sm text-ink-600">Hors ligne : cette demande nécessite le réseau.</p>
      ) : null}

      <Modal
        open={open}
        onClose={() => !busy && setOpen(false)}
        title="Demander un autre avocat ?"
        footer={
          <>
            <Button variant="outline" block disabled={busy} onClick={() => setOpen(false)}>
              Annuler
            </Button>
            <Button block loading={busy} onClick={() => void confirm()}>
              Confirmer
            </Button>
          </>
        }
      >
        <p className="text-ink-600">
          {lawyerNom || "L'avocat"} sera retiré de votre dossier et ne pourra pas le reprendre. Votre SOS sera de nouveau proposé aux autres
          avocats, sans garantie que l'un d'eux le prenne. Vous ne pourrez refaire cette demande que 10 minutes plus tard.
        </p>
      </Modal>
    </div>
  );
}
