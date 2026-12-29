import { useEffect, useRef, useState } from "react";
import { LogOut, Trash2 } from "lucide-react";
import { Alert, Button, Modal } from "./ui";
import { useToast } from "./toast";
import { setNotice } from "./notice";
import { useAuth } from "@/lib/auth";
import { humanError, reportError } from "@/lib/errors";
import { hasControlLock, useVigilance } from "@/sos/vigilance";
import type { UnsentData } from "@/lib/session";

const SEND_WAIT_MS = 10_000;

const s = (n: number) => (n > 1 ? "s" : "");

/** Ce qu'une déconnexion laisse en attente ou efface. Liste vide : rien à signaler. */
export function logoutWarnings(u: UnsentData): string[] {
  const lines: string[] = [];
  if (u.sos) lines.push(`${u.sos} SOS pas encore envoyé${s(u.sos)} : gardé${s(u.sos)} sur ce téléphone avec son audio, envoi poursuivi ensuite.`);
  const own = u.segments - u.otherAccountSegments;
  if (own > 0) {
    lines.push(
      `${own} segment${s(own)} audio en attente : gardé${s(own)} sur ce téléphone. L'audio d'un SOS déjà arrivé au serveur ne partira qu'après reconnexion à ce compte.`,
    );
  }
  const other = u.otherAccountSegments;
  if (other) lines.push(`${other} segment${s(other)} d'un autre compte : ils partiront après reconnexion à ce compte.`);
  if (u.phones) {
    lines.push(`${u.phones} numéro${s(u.phones)} ajouté${s(u.phones)} après un SOS et pas encore envoyé${s(u.phones)} : effacé${s(u.phones)}.`);
  }
  return lines;
}

/** Vrai pendant tout contrôle, même interrompu : la page serait rechargée. */
function useControlGuard() {
  const busy = useVigilance().phase !== "idle";
  const ref = useRef(busy);
  ref.current = busy;
  const running = async () => ref.current || (await hasControlLock());
  return { busy, running };
}

const CONTROL_FIRST = "Terminez d'abord le contrôle en cours ou interrompu (bouton « Terminer »).";

export function LogoutButton() {
  const { session } = useAuth();
  const toast = useToast();
  const { busy: control, running } = useControlGuard();
  const [warnings, setWarnings] = useState<string[] | null>(null);
  const [working, setWorking] = useState(false);

  const logout = async () => {
    setWorking(true);
    try {
      if (await running()) return void toast.info(CONTROL_FIRST);
      const mod = await session();
      await mod.signOut();
      // Un contrôle démarré entre-temps : ne pas recharger l'application.
      if (await running()) return void toast.info("Vous êtes déconnecté.");
      setNotice("Vous êtes déconnecté.");
      await mod.purgeDeviceCache();
    } catch (err) {
      reportError(err, "logout");
      toast.error(humanError(err));
    } finally {
      setWorking(false);
      setWarnings(null);
    }
  };

  const ask = async () => {
    setWorking(true);
    let lines: string[];
    try {
      lines = logoutWarnings(await (await session()).unsentData());
    } catch (err) {
      reportError(err, "unsent data");
      lines = ["Impossible de vérifier s'il reste des envois en attente sur ce téléphone."];
    }
    if (lines.length === 0) return logout();
    setWorking(false);
    setWarnings(lines);
  };

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        icon={<LogOut className="h-4 w-4" aria-hidden />}
        loading={working && !warnings}
        disabled={control}
        onClick={() => void ask()}
      >
        Déconnexion
      </Button>
      {control && <p className="w-full text-sm text-ink-600">{CONTROL_FIRST}</p>}
      <Modal
        open={!!warnings}
        onClose={() => !working && setWarnings(null)}
        title="Des envois sont en attente"
        footer={
          <>
            <Button variant="outline" block disabled={working} onClick={() => setWarnings(null)}>
              Annuler
            </Button>
            <Button block loading={working} onClick={() => void logout()}>
              Se déconnecter
            </Button>
          </>
        }
      >
        <ul className="list-disc space-y-2 pl-5 text-ink-700">
          {warnings?.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
        <p className="mt-3 text-sm text-ink-600">Votre numéro, votre ville et l'historique des contrôles de ce téléphone seront effacés.</p>
      </Modal>
    </>
  );
}

/** Option B (décision du 2026-12-27) : textes à garder conformes à `worker/src/account.ts`. */
export function DeletionText({ lawyer }: { lawyer: boolean }) {
  return (
    <div className="space-y-3 text-ink-700">
      <div>
        <p className="font-semibold text-ink-900">Ce qui est retiré</p>
        <ul className="list-disc pl-5">
          <li>votre compte et votre profil (nom, numéro, plaque, ville) ;</li>
          <li>dans vos dossiers SOS : votre nom, votre numéro, votre plaque et votre position ;</li>
          <li>ce que l'application garde sur ce téléphone, dont l'historique des contrôles.</li>
        </ul>
      </div>
      <div>
        <p className="font-semibold text-ink-900">Ce qui est conservé</p>
        <ul className="list-disc pl-5">
          <li>l'audio de vos SOS et ses empreintes ;</li>
          <li>la ville, la date et le type d'agent du dossier ;</li>
          <li>les notes de l'avocat.</li>
        </ul>
        <p className="mt-1">Ces dossiers sont détachés de votre compte, mais pas anonymes : une voix reste reconnaissable.</p>
      </div>
      <p>
        Un SOS encore sans avocat est clos. Un dossier déjà pris reste ouvert, sans vos données, et l'avocat est prévenu. Les fichiers déjà
        téléchargés par un avocat et les messages Telegram ne sont pas effacés.
      </p>
      {lawyer && <p>Fiche avocat : elle est supprimée, vos dossiers en cours retournent au tableau et vos notes restent dans les dossiers.</p>}
      <p className="font-semibold">Cette action est définitive.</p>
    </div>
  );
}

/** `undefined` : vérification en cours ; `null` : impossible de savoir. */
type Pending = UnsentData | null | undefined;

export const needsChoice = (u: Pending): boolean => u === null || (!!u && (u.sos > 0 || u.segments > 0));

export function UnsentChoice(p: { pending: Pending; discard: boolean; sending: boolean; onDiscard: (v: boolean) => void; onSend: () => void }) {
  const u = p.pending;
  if (!needsChoice(u)) return null;
  return (
    <div className="mb-4 space-y-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-900" role="status">
      <p className="font-bold">
        {u
          ? u.sos > 0
            ? `${u.sos} SOS pas encore envoyé${s(u.sos)}`
            : `${u.segments} segment${s(u.segments)} audio pas encore envoyé${s(u.segments)}`
          : "Impossible de vérifier s'il reste un SOS à envoyer"}
      </p>
      <p className="text-sm">Après la suppression, rien de tout cela ne pourra plus partir.</p>
      <Button variant="outline" block loading={p.sending} onClick={p.onSend}>
        Envoyer d'abord
      </Button>
      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-semibold">
        <input type="checkbox" checked={p.discard} onChange={(e) => p.onDiscard(e.target.checked)} className="h-5 w-5 shrink-0 accent-sos-700" />
        Supprimer aussi ce qui n'est pas envoyé
      </label>
    </div>
  );
}

export function DeleteAccount() {
  const { session, role } = useAuth();
  const toast = useToast();
  const { busy: control, running } = useControlGuard();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<Pending>(undefined);
  const [discard, setDiscard] = useState(false);
  const [sending, setSending] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const check = async (): Promise<Pending> => {
    let found: Pending = null;
    try {
      found = await (await session()).unsentData();
    } catch (err) {
      reportError(err, "unsent data");
    }
    setPending(found);
    return found;
  };

  useEffect(() => {
    if (!open) return;
    setPending(undefined);
    setDiscard(false);
    setError(null);
    void check();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const send = async () => {
    setSending(true);
    setError(null);
    try {
      const { flushUploads } = await import("@/sos/uploader");
      await Promise.race([flushUploads(), new Promise((resolve) => setTimeout(resolve, SEND_WAIT_MS))]);
    } catch (err) {
      reportError(err, "flush before delete");
    }
    if (needsChoice(await check())) setError("Tout n'est pas encore parti. Réessayez avec un meilleur réseau, ou attendez.");
    else toast.success("Envoi terminé.");
    setSending(false);
  };

  const remove = async () => {
    setDeleting(true);
    setError(null);
    try {
      if (await running()) return setError(CONTROL_FIRST);
      // Revérifié au dernier moment : rien n'est abandonné sans le choix explicite.
      if (!discard && needsChoice(await check())) return;
      const db = await import("@/lib/db");
      const mod = await session();
      await db.deleteMyAccount();
      setNotice("Votre compte a été supprimé.");
      await mod.purgeLocalData({ unsent: "discard" });
    } catch (err) {
      reportError(err, "delete account");
      setError(humanError(err));
    } finally {
      setDeleting(false);
    }
  };

  const working = deleting || sending;
  return (
    <>
      <Button
        variant="ghost"
        className="text-sos-700 hover:bg-sos-50"
        icon={<Trash2 className="h-4 w-4" aria-hidden />}
        disabled={control}
        onClick={() => setOpen(true)}
      >
        Supprimer mon compte et mes données
      </Button>
      {control && <p className="px-4 text-sm text-ink-600">{CONTROL_FIRST}</p>}
      <Modal
        open={open}
        onClose={() => !working && setOpen(false)}
        title="Supprimer votre compte ?"
        footer={
          <>
            <Button variant="outline" block disabled={working} onClick={() => setOpen(false)}>
              Annuler
            </Button>
            <Button
              variant="danger"
              block
              loading={deleting}
              disabled={sending || pending === undefined || (needsChoice(pending) && !discard)}
              onClick={() => void remove()}
            >
              Supprimer
            </Button>
          </>
        }
      >
        {error && (
          <Alert tone="danger" className="mb-4">
            {error}
          </Alert>
        )}
        <UnsentChoice pending={pending} discard={discard} sending={sending} onDiscard={setDiscard} onSend={() => void send()} />
        <DeletionText lawyer={role === "lawyer"} />
      </Modal>
    </>
  );
}
