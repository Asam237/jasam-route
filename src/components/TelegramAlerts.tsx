import { useEffect, useState } from "react";
import { ExternalLink, Send } from "lucide-react";
import { Alert, Button, Modal } from "./ui";
import { useToast } from "./toast";
import { humanError, reportError } from "@/lib/errors";
import { useNow } from "@/lib/hooks";
import type { LawyerProfile } from "@/lib/types";

const CODE_TTL_MS = 15 * 60 * 1000;
const loadDb = () => import("@/lib/db");

export interface TelegramCode {
  code: string;
  /** Horloge du téléphone. */
  expiresAt: number;
  /** Liaison en place à la création du code : son changement signale que le nouveau a servi. */
  linkedBefore: number | null;
}

/** Échéance sur l'horloge du téléphone : une horloge déréglée ne doit pas donner un lien « déjà expiré ». */
export function localExpiry(serverExpiresAt: number, now: number): number {
  const left = serverExpiresAt - now;
  return now + (left > 0 && left <= CODE_TTL_MS ? left : CODE_TTL_MS);
}

const linkedAt = (l: LawyerProfile): number | null => (l.telegramChatId ? (l.telegramLinkedAt?.toMillis?.() ?? 0) : null);

export interface TelegramViewProps {
  ville: string;
  linked: boolean;
  bot: string | undefined;
  pending: TelegramCode | null;
  now: number;
  busy: boolean;
  error: string | null;
  onCreate: () => void;
  onUnlink: () => void;
}

export function TelegramView({ ville, linked, bot, pending, now, busy, error, onCreate, onUnlink }: TelegramViewProps) {
  const expired = !!pending && now >= pending.expiresAt;
  return (
    <div className="rounded-2xl bg-ink-50 p-4">
      <p className="flex items-center gap-2 font-semibold text-ink-900">
        <Send className="h-4 w-4 text-sky-700" aria-hidden /> Alertes Telegram
      </p>
      <p className="mt-1 text-sm text-ink-700">
        {linked ? "Telegram est relié." : "Reliez Telegram pour être alerté, même application fermée."} Quand vous êtes disponible, vous
        recevez les SOS de {ville}, puis ceux de tout le Cameroun quand la ville n'est pas connue ou qu'aucun avocat n'y est joint.
      </p>

      {!bot && <p className="mt-2 text-sm text-ink-500">Bot Telegram non configuré.</p>}

      {bot && pending && !expired && (
        <div className="mt-3 space-y-2" role="status">
          <a
            href={`https://t.me/${bot}?start=${pending.code}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-brand-700 px-4 font-semibold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2"
          >
            <ExternalLink className="h-4 w-4" aria-hidden />
            Ouvrir Telegram
          </a>
          <p className="text-sm text-ink-700">
            Dans la conversation privée avec le bot (pas dans un groupe), appuyez sur « Démarrer ». Lien à usage unique, valable jusqu'à{" "}
            {new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" }).format(pending.expiresAt)}.
          </p>
        </div>
      )}
      {bot && expired && (
        <Alert tone="warning" className="mt-3">
          Ce lien a expiré. Créez-en un nouveau.
        </Alert>
      )}
      {error && (
        <Alert tone="danger" className="mt-3">
          {error}
        </Alert>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        {bot && (!pending || expired) && (
          <Button size="sm" variant="outline" loading={busy} onClick={onCreate}>
            {expired ? "Créer un nouveau lien" : linked ? "Changer de Telegram" : "Relier Telegram"}
          </Button>
        )}
        {linked && (
          <Button size="sm" variant="ghost" disabled={busy} onClick={onUnlink}>
            Délier Telegram
          </Button>
        )}
      </div>
    </div>
  );
}

/** Liaison en deux gestes : le lien est ouvert par un appui direct, jamais par `window.open` après une attente. */
export function TelegramAlerts({ lawyer, bot }: { lawyer: LawyerProfile; bot: string | undefined }) {
  const toast = useToast();
  const now = useNow(5000);
  const [pending, setPending] = useState<TelegramCode | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const current = linkedAt(lawyer);

  useEffect(() => {
    if (pending && current !== null && current !== pending.linkedBefore) {
      setPending(null);
      toast.success("Telegram est relié.");
    }
  }, [current, pending, toast]);

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const db = await loadDb();
      const { code, expiresAt } = await db.createTelegramLink();
      setPending({ code, expiresAt: localExpiry(expiresAt, Date.now()), linkedBefore: current });
    } catch (err) {
      reportError(err, "telegram link");
      setError(humanError(err));
    } finally {
      setBusy(false);
    }
  };

  const unlink = async () => {
    setBusy(true);
    setError(null);
    try {
      const db = await loadDb();
      await db.unlinkTelegram();
      setPending(null);
      toast.success("Telegram est délié.");
    } catch (err) {
      reportError(err, "telegram unlink");
      setError(humanError(err));
    } finally {
      setBusy(false);
      setConfirmUnlink(false);
    }
  };

  return (
    <>
      <TelegramView
        ville={lawyer.ville}
        linked={!!lawyer.telegramChatId}
        bot={bot}
        pending={pending}
        now={now}
        busy={busy}
        error={error}
        onCreate={() => void create()}
        onUnlink={() => setConfirmUnlink(true)}
      />
      <Modal
        open={confirmUnlink}
        onClose={() => !busy && setConfirmUnlink(false)}
        title="Délier Telegram ?"
        footer={
          <>
            <Button variant="outline" block disabled={busy} onClick={() => setConfirmUnlink(false)}>
              Annuler
            </Button>
            <Button variant="danger" block loading={busy} onClick={() => void unlink()}>
              Délier
            </Button>
          </>
        }
      >
        <p className="text-ink-600">Vous ne recevrez plus les SOS sur Telegram. Ils restent visibles dans l'espace avocat.</p>
      </Modal>
    </>
  );
}
