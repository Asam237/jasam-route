import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, MapPinOff, MessageCircle, Phone, FileWarning, Car, Clock } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { closeSosAsLawyer, markOpened, saveNotes, watchChunks, watchSos } from "@/lib/db";
import type { AudioChunkDoc, SosAlert } from "@/lib/types";
import { AUTHORITIES } from "@/legal/authorities";
import { Alert, Badge, Button, Card, EmptyState, Modal, Skeleton, Textarea } from "@/components/ui";
import { Timeline } from "@/components/Timeline";
import { AudioEvidence } from "@/components/AudioEvidence";
import { useToast } from "@/components/toast";
import { humanError } from "@/lib/errors";
import { formatDateTime, formatTime } from "@/lib/hooks";
import { formatPhone, telHref, waHref } from "@/lib/phone";

const MapView = lazy(() => import("@/components/MapView"));

export default function LawyerCase() {
  const { id = "" } = useParams();
  const { user } = useAuth();
  const toast = useToast();
  const [sos, setSos] = useState<SosAlert | null | undefined>(undefined);
  const [chunks, setChunks] = useState<AudioChunkDoc[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [notes, setNotes] = useState("");
  const [savingNotes, setSavingNotes] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [closing, setClosing] = useState(false);
  const markedOpen = useRef(false);

  useEffect(() => watchSos(id, setSos, setError), [id]);

  const assignedToMe = !!sos && !!user && sos.lawyerId === user.uid;

  useEffect(() => {
    if (!sos || !(assignedToMe || sos.driverId === user?.uid)) return;
    return watchChunks(id, setChunks, setError);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, assignedToMe, !!sos]);

  // « L'avocat a ouvert » : visible par le conducteur.
  useEffect(() => {
    if (sos && assignedToMe && !sos.openedAt && !markedOpen.current) {
      markedOpen.current = true;
      markOpened(id).catch((e) => toast.error(humanError(e)));
    }
    if (sos?.notes !== undefined && notes === "") setNotes(sos.notes);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sos, assignedToMe, id]);

  if (error) {
    return (
      <EmptyState icon={<FileWarning className="h-6 w-6" />} title="Dossier inaccessible">
        {humanError(error)}
      </EmptyState>
    );
  }
  if (sos === undefined) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-40" />
        <Skeleton className="h-64" />
      </div>
    );
  }
  if (!sos) return <EmptyState icon={<FileWarning className="h-6 w-6" />} title="Dossier introuvable" />;

  const tel = telHref(sos.driverTelephone);
  const wa = waHref(sos.driverTelephone, "Bonjour, je suis votre avocat JASAM-ROUTE. Je viens d'écouter l'enregistrement.");
  const at = sos.createdAt?.toDate();

  const persistNotes = async () => {
    setSavingNotes(true);
    try {
      await saveNotes(id, notes);
      toast.success("Notes enregistrées.");
    } catch (err) {
      toast.error(humanError(err));
    } finally {
      setSavingNotes(false);
    }
  };

  const close = async () => {
    setClosing(true);
    try {
      await closeSosAsLawyer(id);
      toast.success("Dossier clos.");
      setConfirmClose(false);
    } catch (err) {
      toast.error(humanError(err));
    } finally {
      setClosing(false);
    }
  };

  return (
    <div className="space-y-5">
      <Link to="/avocat" className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink-500 hover:text-ink-900">
        <ArrowLeft className="h-4 w-4" /> Tableau des SOS
      </Link>

      <header className="flex animate-fade-up flex-wrap items-start justify-between gap-3">
        <div>
          <div className="mb-1 flex flex-wrap gap-1.5">
            {sos.status === "open" && <Badge tone="danger">En attente</Badge>}
            {sos.status === "taken" && <Badge tone="success">Pris en charge</Badge>}
            {sos.status === "closed" && <Badge>Clos</Badge>}
            {sos.authority && <Badge tone="info">{AUTHORITIES[sos.authority]?.label}</Badge>}
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight text-ink-900 sm:text-3xl">{sos.driverNom || "Conducteur"}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-ink-500">
            <span className="inline-flex items-center gap-1">
              <Clock className="h-4 w-4" /> {formatDateTime(at)}
            </span>
            {sos.plaque && (
              <span className="inline-flex items-center gap-1">
                <Car className="h-4 w-4" /> {sos.plaque}
              </span>
            )}
            <span>{sos.ville}</span>
          </p>
        </div>
      </header>

      {!assignedToMe && sos.status === "open" && (
        <Alert tone="warning">Prenez ce SOS depuis le tableau pour accéder à l'audio et aux coordonnées.</Alert>
      )}

      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <div className="space-y-5">
          <Card className="animate-fade-up p-5 sm:p-6" style={{ animationDelay: "40ms" }}>
            <h2 className="mb-4 text-lg font-bold text-ink-900">Enregistrement</h2>
            {assignedToMe ? <AudioEvidence chunks={chunks} sosId={id} /> : <p className="text-ink-500">Audio réservé à l'avocat assigné.</p>}
            {sos.liveEndedAt ? (
              <p className="mt-3 text-xs text-ink-400">Envoi en direct terminé à {formatTime(sos.liveEndedAt.toDate())}.</p>
            ) : sos.status !== "closed" ? (
              <p className="mt-3 flex items-center gap-1.5 text-xs font-semibold text-sos-600">
                <span className="h-2 w-2 animate-pulse rounded-full bg-sos-500" /> Le conducteur envoie toujours en direct
              </p>
            ) : null}
          </Card>

          <Card className="animate-fade-up p-5 sm:p-6" style={{ animationDelay: "80ms" }}>
            <h2 className="mb-4 text-lg font-bold text-ink-900">Position</h2>
            {sos.position ? (
              <>
                <Suspense fallback={<Skeleton className="h-64" />}>
                  <MapView lat={sos.position.latitude} lng={sos.position.longitude} accuracy={sos.positionAccuracy} />
                </Suspense>
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${sos.position.latitude},${sos.position.longitude}`}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-3 inline-block text-sm font-semibold text-ink-700 underline underline-offset-2"
                >
                  Ouvrir dans Google Maps
                </a>
                {sos.positionAccuracy ? <span className="ml-2 text-sm text-ink-400">précision ± {sos.positionAccuracy} m</span> : null}
              </>
            ) : (
              <p className="flex items-center gap-2 text-ink-500">
                <MapPinOff className="h-5 w-5" /> Le GPS n'était pas disponible sur le téléphone du conducteur.
              </p>
            )}
          </Card>
        </div>

        <div className="space-y-5">
          {assignedToMe && (
            <Card className="animate-fade-up p-5" style={{ animationDelay: "60ms" }}>
              <p className="text-sm font-semibold text-ink-500">Conducteur</p>
              <p className="text-lg font-bold text-ink-900">{sos.driverTelephone ? formatPhone(sos.driverTelephone) : "Numéro non renseigné"}</p>
              <div className="mt-4 grid grid-cols-2 gap-3">
                {tel ? (
                  <a href={tel}>
                    <Button variant="brand" block icon={<Phone className="h-4 w-4" />}>
                      Appeler
                    </Button>
                  </a>
                ) : (
                  <Button variant="brand" block disabled icon={<Phone className="h-4 w-4" />}>
                    Appeler
                  </Button>
                )}
                {wa ? (
                  <a href={wa} target="_blank" rel="noreferrer">
                    <Button variant="outline" block icon={<MessageCircle className="h-4 w-4" />}>
                      WhatsApp
                    </Button>
                  </a>
                ) : (
                  <Button variant="outline" block disabled icon={<MessageCircle className="h-4 w-4" />}>
                    WhatsApp
                  </Button>
                )}
              </div>
              <p className="mt-3 text-xs text-ink-500">Demandez au conducteur de mettre le haut-parleur.</p>
            </Card>
          )}

          <Card className="animate-fade-up p-5" style={{ animationDelay: "100ms" }}>
            <h2 className="mb-4 text-lg font-bold text-ink-900">Chronologie</h2>
            <Timeline
              steps={[
                { label: "SOS déclenché", detail: formatTime(at), done: !!sos.createdAt },
                { label: "Avocats alertés", detail: sos.notifiedAt ? `${sos.notifiedCount ?? 0} · ${formatTime(sos.notifiedAt.toDate())}` : undefined, done: !!sos.notifiedAt },
                { label: "Pris en charge", detail: sos.takenAt ? `${sos.lawyerNom ?? ""} · ${formatTime(sos.takenAt.toDate())}` : undefined, done: !!sos.takenAt },
                { label: "Dossier ouvert", detail: sos.openedAt ? formatTime(sos.openedAt.toDate()) : undefined, done: !!sos.openedAt },
                { label: "Clos", detail: sos.closedAt ? formatTime(sos.closedAt.toDate()) : undefined, done: !!sos.closedAt },
              ]}
            />
          </Card>

          {assignedToMe && (
            <Card className="animate-fade-up space-y-3 p-5" style={{ animationDelay: "140ms" }}>
              <Textarea label="Notes privées" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={4000} placeholder="Faits, agent, matricule, suite à donner…" />
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" loading={savingNotes} onClick={persistNotes}>
                  Enregistrer les notes
                </Button>
                {sos.status !== "closed" && (
                  <Button variant="ghost" size="sm" onClick={() => setConfirmClose(true)}>
                    Clore le dossier
                  </Button>
                )}
              </div>
            </Card>
          )}
        </div>
      </div>

      <Modal
        open={confirmClose}
        onClose={() => setConfirmClose(false)}
        title="Clore le dossier ?"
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
        <p className="text-ink-600">Le dossier reste consultable dans « Mes dossiers ». L'audio est conservé.</p>
      </Modal>
    </div>
  );
}
