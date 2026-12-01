import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { CloudOff, CloudUpload, Phone, MessageCircle, ShieldCheck, Siren, ArrowLeft } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { watchChunks, watchSos, closeSosAsDriver } from "@/lib/db";
import type { SosAlert } from "@/lib/types";
import { Timeline } from "@/components/Timeline";
import { Alert, Badge, Button, Card, EmptyState, Modal, Skeleton } from "@/components/ui";
import { useToast } from "@/components/toast";
import { humanError } from "@/lib/errors";
import { formatTime, useOnline } from "@/lib/hooks";
import { onQueueChange, queueStatus } from "@/audio/queue";
import { telHref, waHref, formatPhone } from "@/lib/phone";
import { useVigilance } from "@/sos/vigilance";
import { processQueue } from "@/sos/uploader";

export default function SosStatus() {
  const { id = "" } = useParams();
  const { ready, configured, user } = useAuth();
  const toast = useToast();
  const online = useOnline();
  const v = useVigilance();
  const [sos, setSos] = useState<SosAlert | null | undefined>(undefined);
  const [uploaded, setUploaded] = useState(0);
  const [local, setLocal] = useState<{ total: number; pending: number; known: boolean } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [closing, setClosing] = useState(false);

  // File locale (segments pas encore envoyés)
  useEffect(() => {
    let alive = true;
    const refresh = () => queueStatus(id).then((q) => alive && setLocal(q));
    refresh();
    const off = onQueueChange(refresh);
    return () => {
      alive = false;
      off();
    };
  }, [id]);

  useEffect(() => {
    if (!configured || !user) return;
    const offSos = watchSos(id, setSos, (e) => {
      // Le document n'existe pas encore côté serveur (SOS hors ligne) : les règles refusent la lecture.
      if ((e as { code?: string }).code === "permission-denied") setSos(null);
      else setError(e);
    });
    return offSos;
  }, [id, configured, user]);

  useEffect(() => {
    if (!sos) return;
    return watchChunks(id, (c) => setUploaded(c.length), () => undefined);
  }, [id, sos]);

  if (!configured) return <EmptyState icon={<CloudOff className="h-6 w-6" />} title="Serveur non configuré" />;
  if (!ready || (user && sos === undefined && !error)) {
    return (
      <div className="mx-auto max-w-xl space-y-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-64" />
      </div>
    );
  }

  const pendingLocal = local?.known ? local.pending : 0;
  const liveHere = v.sosId === id;

  if (error) {
    return (
      <EmptyState icon={<CloudOff className="h-6 w-6" />} title="Impossible de charger le SOS">
        {humanError(error)}
      </EmptyState>
    );
  }

  if (!sos) {
    if (local?.known) {
      return (
        <div className="mx-auto max-w-xl space-y-5">
          <h1 className="text-2xl font-extrabold text-ink-900">SOS enregistré sur le téléphone</h1>
          <Alert tone="warning" icon={<CloudOff className="h-5 w-5" />} title={online ? "Envoi en cours…" : "En attente de réseau"}>
            {local.pending} segment{local.pending > 1 ? "s" : ""} audio prêt{local.pending > 1 ? "s" : ""}. L'envoi part automatiquement dès que le réseau
            revient. Gardez l'app ouverte si possible.
          </Alert>
          {online && (
            <Button variant="outline" onClick={() => void processQueue()}>
              Réessayer maintenant
            </Button>
          )}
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

  const createdAt = sos.createdAt?.toDate();
  const steps = [
    { label: "SOS envoyé", detail: createdAt ? `à ${formatTime(createdAt)}` : "Envoi…", done: !!sos.createdAt },
    {
      label: "Avocats alertés",
      detail: sos.notifiedAt
        ? `${sos.notifiedCount ?? 0} avocat${(sos.notifiedCount ?? 0) > 1 ? "s" : ""} disponible${(sos.notifiedCount ?? 0) > 1 ? "s" : ""} à ${sos.ville} · ${formatTime(sos.notifiedAt.toDate())}`
        : "Recherche d'un avocat disponible…",
      done: !!sos.notifiedAt,
      current: !!sos.createdAt && !sos.notifiedAt,
    },
    {
      label: "Un avocat a pris votre dossier",
      detail: sos.takenAt ? `${sos.lawyerNom ?? "Avocat"} · ${formatTime(sos.takenAt.toDate())}` : undefined,
      done: !!sos.takenAt,
      current: !!sos.notifiedAt && !sos.takenAt,
    },
    {
      label: "L'avocat écoute l'audio",
      detail: sos.openedAt ? `Depuis ${formatTime(sos.openedAt.toDate())} · il va vous appeler` : undefined,
      done: !!sos.openedAt,
      current: !!sos.takenAt && !sos.openedAt,
    },
  ];

  const tel = telHref(sos.lawyerTelephone);
  const wa = waHref(sos.lawyerTelephone, "Bonjour Maître, je suis le conducteur du SOS JASAM-ROUTE.");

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
      <Link to="/historique" className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink-500 hover:text-ink-900">
        <ArrowLeft className="h-4 w-4" /> Historique
      </Link>
      <div className="flex animate-fade-up items-center justify-between gap-3">
        <h1 className="text-2xl font-extrabold tracking-tight text-ink-900">Suivi du SOS</h1>
        {sos.status === "closed" ? <Badge>Clos</Badge> : <Badge tone="danger">En cours</Badge>}
      </div>

      {liveHere && (
        <Link to="/vigilance" className="flex animate-fade-up items-center gap-3 rounded-2xl bg-sos-600 p-4 font-semibold text-white shadow-lift">
          <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-white" />
          L'audio part en direct · revenir au contrôle
        </Link>
      )}

      <Card className="animate-fade-up p-5 sm:p-6" style={{ animationDelay: "40ms" }}>
        <Timeline steps={steps} />
      </Card>

      {sos.lawyerTelephone && (
        <Card className="animate-fade-up p-5" style={{ animationDelay: "80ms" }}>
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

      <Card className="animate-fade-up p-5" style={{ animationDelay: "120ms" }}>
        <div className="flex items-start gap-3">
          <CloudUpload className="mt-0.5 h-5 w-5 shrink-0 text-brand-600" />
          <div>
            <p className="font-semibold text-ink-900">
              {uploaded} segment{uploaded > 1 ? "s" : ""} audio dans le dossier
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
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
        Seuls vous et l'avocat assigné pouvez écouter cet enregistrement.
      </p>

      {sos.status !== "closed" && !liveHere && (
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
