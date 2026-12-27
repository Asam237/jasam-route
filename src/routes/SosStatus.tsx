import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { CloudOff, CloudUpload, Phone, MessageCircle, MicOff, ShieldCheck, Siren, ArrowLeft } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { watchChunks, closeSosAsDriver } from "@/lib/db";
import { Timeline, type Step } from "@/components/Timeline";
import { SosState } from "@/components/SosState";
import { SosPhone } from "@/components/SosPhone";
import { SosRelease } from "@/components/SosRelease";
import { Alert, Badge, Button, Card, EmptyState, Modal, Skeleton } from "@/components/ui";
import { useToast } from "@/components/toast";
import { humanError } from "@/lib/errors";
import { formatTime, useOnline } from "@/lib/hooks";
import { telHref, waHref, formatPhone } from "@/lib/phone";
import { useVigilance } from "@/sos/vigilance";
import { useSosProgress } from "@/sos/useSosProgress";
import { processQueue } from "@/sos/uploader";

export default function SosStatus() {
  const { id = "" } = useParams();
  const { configured, user } = useAuth();
  const toast = useToast();
  const online = useOnline();
  const v = useVigilance();
  const { view, local, remote: sos, error } = useSosProgress(id);
  const [uploaded, setUploaded] = useState<number | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [closing, setClosing] = useState(false);

  const onServer = !!sos;
  useEffect(() => {
    setUploaded(null);
    if (!onServer) return;
    // Seuls les segments acquittés par le serveur sont « dans le dossier ».
    return watchChunks(id, (c) => setUploaded(c.filter((x) => !x.hasPendingWrites).length), () => undefined, { metadata: true });
  }, [id, onServer]);

  if (!configured) return <EmptyState icon={<CloudOff className="h-6 w-6" />} title="Serveur non configuré" />;

  if (!view) {
    if (error) {
      return (
        <EmptyState icon={<CloudOff className="h-6 w-6" />} title="Impossible de charger le SOS">
          {humanError(error)}
        </EmptyState>
      );
    }
    if (local === undefined || sos === undefined) {
      return (
        <div className="mx-auto max-w-xl space-y-4" role="status" aria-label="Chargement">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-64" />
        </div>
      );
    }
    return (
      <EmptyState
        icon={<Siren className="h-6 w-6" />}
        title="SOS introuvable"
        action={
          <Link to="/historique">
            <Button variant="outline">Voir l'historique</Button>
          </Link>
        }
      >
        Ce SOS n'existe pas ou n'est pas associé à votre compte.
      </EmptyState>
    );
  }

  const pendingLocal = local?.pending ?? 0;
  const liveHere = v.sosId === id;
  const closed = view.state === "closed";
  // Les commandes du conducteur ne sont pas proposées à un admin ou à l'avocat qui ouvre cette page.
  const isDriver = !sos || sos.driverId === user?.uid;

  // « Envoyé » repose sur l'acquittement du serveur, jamais sur la mise en file.
  const acked = sos && !sos.hasPendingWrites ? sos : null;
  const sent = !!local?.synced || !!acked?.createdAt;
  const notified = !!sos?.notifiedAt && (sos.notifiedCount ?? 0) > 0;
  const nobody = !!sos?.notifiedAt && sos.notifiedCount === 0;
  const unconfirmed = view.state === "unconfirmed-alert";
  const taken = !!sos?.takenAt || sos?.status === "taken";
  const count = sos?.notifiedCount ?? 0;
  const where = sos?.alertScope === "country" ? " dans tout le Cameroun" : sos?.alertScope === "city" && sos.ville ? ` à ${sos.ville}` : "";

  const steps: Step[] = [
    {
      label: "SOS envoyé",
      detail: sent ? (acked?.createdAt ? `à ${formatTime(acked.createdAt.toDate())}` : undefined) : online ? "Envoi en cours…" : "En attente de réseau",
      done: sent,
      current: !sent && !closed,
    },
    {
      label: "Avocats alertés",
      detail: notified
        ? `${count} avocat${count > 1 ? "s" : ""} alerté${count > 1 ? "s" : ""}${where} · ${formatTime(sos!.notifiedAt!.toDate())}`
        : nobody
          ? "Aucun avocat n'a été alerté"
          : unconfirmed
            ? "Alerte non confirmée"
            : sent && !taken && !closed
              ? "Recherche d'un avocat disponible…"
              : undefined,
      done: notified,
      warning: nobody || unconfirmed,
      current: view.state === "confirmed",
    },
    {
      label: "Un avocat a pris votre dossier",
      detail: sos?.takenAt ? `${sos.lawyerNom || "Avocat"} · ${formatTime(sos.takenAt.toDate())}` : undefined,
      done: taken,
      current: view.state === "notified",
    },
    {
      label: "L'avocat écoute l'audio",
      detail: sos?.openedAt
        ? `Depuis ${formatTime(sos.openedAt.toDate())} · ${sos.driverTelephone ? "il va vous appeler" : "votre numéro n'est pas dans le dossier"}`
        : undefined,
      done: !!sos?.openedAt,
      current: taken && !sos?.openedAt && !closed,
    },
  ];

  const tel = telHref(sos?.lawyerTelephone);
  const wa = waHref(sos?.lawyerTelephone, "Bonjour Maître, je suis le conducteur du SOS JASAM-ROUTE.");

  const close = async () => {
    setClosing(true);
    try {
      await closeSosAsDriver(id);
      toast.success("SOS clos.");
      setConfirmClose(false);
    } catch (err) {
      toast.error(humanError(err));
    } finally {
      setClosing(false);
    }
  };

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <Link to="/historique" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-ink-500 hover:text-ink-900">
        <ArrowLeft className="h-4 w-4" aria-hidden /> Historique
      </Link>
      <div className="flex animate-fade-up items-center justify-between gap-3">
        <h1 className="text-2xl font-extrabold tracking-tight text-ink-900">Suivi du SOS</h1>
        {closed ? <Badge>Clos</Badge> : <Badge tone="danger">En cours</Badge>}
      </div>

      {liveHere &&
        (v.recorderState === "interrupted" || v.recorderState === "error" ? (
          <Link to="/vigilance" className="flex items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 font-semibold text-amber-900" role="alert">
            <MicOff className="h-5 w-5 shrink-0" aria-hidden />
            {v.recorderState === "error" ? "Aucun son capté" : "Enregistrement interrompu"} · revenir au contrôle
          </Link>
        ) : (
          <Link to="/vigilance" className="flex items-center gap-3 rounded-2xl bg-sos-700 p-4 font-semibold text-white shadow-lift">
            <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-white" aria-hidden />
            Contrôle en cours · revenir au contrôle
          </Link>
        ))}

      <SosState view={view} onRetry={online ? () => void processQueue() : undefined} />

      {!!error && (
        <Alert tone="danger" icon={<CloudOff className="h-5 w-5" />} title="Impossible de charger le SOS">
          {humanError(error)}
        </Alert>
      )}

      {isDriver && (
        <SosPhone
          key={`phone-${id}`}
          sosId={id}
          uid={user?.uid}
          // SOS arrivé : un numéro pas encore acquitté est dans la boîte d'envoi, qui passe en premier.
          dossier={sent && sos ? (sos.driverTelephone ?? "") : undefined}
          closed={closed}
          online={online}
        />
      )}

      {sos?.lawyerTelephone && (
        <Card className="animate-fade-up p-5">
          <p className="text-sm font-semibold text-ink-500">Votre avocat</p>
          <p className="mt-0.5 text-lg font-bold text-ink-900">{sos.lawyerNom}</p>
          <p className="text-ink-500">{formatPhone(sos.lawyerTelephone)}</p>
          <div className="mt-4 grid grid-cols-2 gap-3">
            {tel && (
              <a href={tel}>
                <Button variant="brand" block icon={<Phone className="h-4 w-4" />}>
                  Appeler
                </Button>
              </a>
            )}
            {wa && (
              <a href={wa} target="_blank" rel="noreferrer">
                <Button variant="outline" block icon={<MessageCircle className="h-4 w-4" />}>
                  WhatsApp
                </Button>
              </a>
            )}
          </div>
        </Card>
      )}

      <Card className="animate-fade-up p-5 sm:p-6">
        <Timeline steps={steps} />
      </Card>

      {isDriver && sos?.status === "taken" && !closed && (
        <SosRelease
          key={`release-${id}`}
          sosId={id}
          lawyerNom={sos.lawyerNom}
          lastReleaseAt={sos.lastDriverReleaseAt?.toMillis()}
          online={online}
        />
      )}

      <Card className="animate-fade-up p-5">
        <div className="flex items-start gap-3">
          <CloudUpload className="mt-0.5 h-5 w-5 shrink-0 text-brand-700" aria-hidden />
          <div>
            <p className="font-semibold text-ink-900">
              {uploaded === null ? "Audio du SOS" : `${uploaded} segment${uploaded > 1 ? "s" : ""} audio dans le dossier`}
            </p>
            <p className="text-sm text-ink-500">
              {pendingLocal > 0
                ? `${pendingLocal} en attente d'envoi${online ? "…" : " (hors ligne)"}`
                : "Chaque segment est haché (SHA-256) et chaîné au précédent."}
            </p>
          </div>
        </div>
      </Card>

      <p className="flex items-start gap-2 px-1 text-sm text-ink-500">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" aria-hidden />
        Vous et l'avocat assigné à votre dossier pouvez écouter cet enregistrement. JASAMTECH ne l'écoute pas, sauf si un administrateur prend
        lui-même votre dossier.
      </p>

      {sos && !closed && !liveHere && (
        <Button variant="ghost" className="text-ink-500" onClick={() => setConfirmClose(true)}>
          Clore ce SOS
        </Button>
      )}

      <Modal
        open={confirmClose}
        onClose={() => setConfirmClose(false)}
        title="Clore le SOS ?"
        footer={
          <>
            <Button variant="outline" block onClick={() => setConfirmClose(false)}>
              Annuler
            </Button>
            <Button block loading={closing} onClick={close}>
              Clore
            </Button>
          </>
        }
      >
        <p className="text-ink-600">Le dossier reste consultable par l'avocat, mais il ne sera plus proposé aux autres avocats.</p>
      </Modal>
    </div>
  );
}
