import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { MapPinOff, MessageCircle, Phone, Car, Clock } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { closeFalseSos, closeSosAsLawyer, markOpened, releaseSos, watchChunks } from "@/lib/db";
import type { AudioChunkDoc, SosAlert } from "@/lib/types";
import { Alert, Badge, Button, Card, Modal, Skeleton, cx } from "@/components/ui";
import { Timeline } from "@/components/Timeline";
import { AudioEvidence } from "@/components/AudioEvidence";
import { useToast } from "@/components/toast";
import { humanError } from "@/lib/errors";
import { formatDateTime, formatTime, useOnline } from "@/lib/hooks";
import { formatPhone, telHref, waHref } from "@/lib/phone";
import { Notes } from "./Notes";
import { DRIVER_DELETED, asDate, asText, authorityLabel, coords, driverName } from "./view";

const MapView = lazy(() => import("@/components/MapView"));

type Action = "close" | "release" | "closeFalse";

const CONFIRM: Record<Action, { title: string; text: string; button: string }> = {
  close: { title: "Clore le dossier ?", text: "Le dossier reste consultable dans « Mes dossiers ». L'audio est conservé.", button: "Clore" },
  release: {
    title: "Remettre le SOS à disposition ?",
    text: "L'avocat du dossier en perd l'accès, et d'autres avocats sont de nouveau alertés.",
    button: "Remettre à disposition",
  },
  closeFalse: {
    title: "Clore ce faux SOS ?",
    text: "À faire seulement après vérification : le dossier est clos pour le conducteur et pour l'avocat, sans retour possible. L'opération est enregistrée.",
    button: "Clore le faux SOS",
  },
};

const linkButton =
  "inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 text-[15px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2";

/** Dossier complet : avocat assigné, ou admin. */
export function Dossier({ sos }: { sos: SosAlert }) {
  const id = sos.id;
  const { user, role } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const online = useOnline();
  const [chunks, setChunks] = useState<AudioChunkDoc[] | null>(null);
  const [chunksError, setChunksError] = useState<unknown>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const markedOpen = useRef(false);

  const mine = !!user && sos.lawyerId === user.uid;
  const admin = role === "admin";
  const deleted = sos.driverId === "";

  useEffect(() => {
    if (!mine) return;
    setChunksError(null);
    return watchChunks(id, setChunks, setChunksError);
  }, [id, mine]);

  // « L'avocat a ouvert » : visible par le conducteur.
  useEffect(() => {
    if (mine && sos.status !== "open" && !sos.openedAt && !markedOpen.current) {
      markedOpen.current = true;
      markOpened(id).catch((e) => toast.error(humanError(e)));
    }
  }, [mine, sos.openedAt, sos.status, id, toast]);

  const run = async () => {
    if (!action) return;
    setBusy(true);
    try {
      if (action === "close") {
        await closeSosAsLawyer(id);
        toast.success("Dossier clos.");
      } else if (action === "release") {
        const { released } = await releaseSos({ sosId: id });
        if (released) toast.success("SOS remis à disposition.");
        else toast.info("Ce SOS était déjà disponible.");
        if (!admin) navigate("/avocat");
      } else {
        const { closed } = await closeFalseSos({ sosId: id });
        if (closed) toast.success("Faux SOS clos.");
        else toast.info("Ce SOS était déjà clos.");
      }
      setAction(null);
    } catch (err) {
      toast.error(humanError(err));
    } finally {
      setBusy(false);
    }
  };

  const phone = asText(sos.driverTelephone);
  const tel = telHref(phone);
  const wa = waHref(phone, "Bonjour, je suis votre avocat JASAM-ROUTE. Je viens d'écouter l'enregistrement.");
  const at = asDate(sos.createdAt) ?? asDate(sos.clientCreatedAt);
  const authority = authorityLabel(sos.authority);
  const plaque = asText(sos.plaque);
  const place = coords(sos);
  const notifiedAt = sos.alertScope ? asDate(sos.notifiedAt) : undefined;
  const takenAt = asDate(sos.takenAt);
  const openedAt = asDate(sos.openedAt);
  const closedAt = asDate(sos.closedAt);
  const liveEndedAt = asDate(sos.liveEndedAt);

  // Remise à disposition : l'avocat du dossier ou l'admin.
  const canRelease = sos.status === "taken" && (mine || admin);
  const canCloseFalse = admin && sos.status !== "closed";

  return (
    <>
      <header className="animate-fade-up">
        <div className="mb-1 flex flex-wrap gap-1.5">
          {sos.status === "open" && <Badge tone="danger">En attente</Badge>}
          {sos.status === "taken" && <Badge tone="success">Pris en charge</Badge>}
          {sos.status === "closed" && <Badge>Clos</Badge>}
          {sos.alertScope === "country" && <Badge tone="warning">Alerte nationale</Badge>}
          {authority && <Badge tone="info">{authority}</Badge>}
        </div>
        <h1 className="text-2xl font-extrabold tracking-tight text-ink-900 sm:text-3xl">{driverName(sos)}</h1>
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-ink-500">
          <span className="inline-flex items-center gap-1">
            <Clock className="h-4 w-4" aria-hidden /> {formatDateTime(at)}
          </span>
          {plaque && (
            <span className="inline-flex items-center gap-1">
              <Car className="h-4 w-4" aria-hidden /> {plaque}
            </span>
          )}
          <span>{asText(sos.ville) || "Ville non précisée"}</span>
        </p>
      </header>

      {deleted && <Alert tone="warning">{DRIVER_DELETED} : son nom, son numéro, sa plaque et sa position ont été retirés du dossier.</Alert>}

      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <div className="min-w-0 space-y-5">
          <Card className="animate-fade-up p-5 sm:p-6">
            <h2 className="mb-4 text-lg font-bold text-ink-900">Enregistrement</h2>
            {!mine ? (
              <p className="text-ink-500">Audio réservé à la personne qui a pris le dossier.</p>
            ) : chunksError ? (
              <Alert tone="danger">{humanError(chunksError)}</Alert>
            ) : chunks === null ? (
              <Skeleton className="h-32" />
            ) : (
              <AudioEvidence chunks={chunks} sosId={id} />
            )}
            {liveEndedAt ? (
              <p className="mt-3 text-xs text-ink-500">Envoi en direct terminé à {formatTime(liveEndedAt)}.</p>
            ) : sos.status !== "closed" && !deleted ? (
              <p className="mt-3 flex items-center gap-1.5 text-xs font-semibold text-sos-700">
                <span className="h-2 w-2 animate-pulse rounded-full bg-sos-500" aria-hidden /> Le conducteur envoie toujours en direct
              </p>
            ) : null}
          </Card>

          <Card className="animate-fade-up p-5 sm:p-6">
            <h2 className="mb-4 text-lg font-bold text-ink-900">Position</h2>
            {place ? (
              <>
                <Suspense fallback={<Skeleton className="h-64" />}>
                  <MapView lat={place.lat} lng={place.lng} accuracy={place.accuracy} />
                </Suspense>
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${place.lat},${place.lng}`}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-3 inline-flex min-h-11 items-center text-sm font-semibold text-ink-700 underline underline-offset-2"
                >
                  Ouvrir dans Google Maps
                </a>
                {place.accuracy ? <span className="ml-2 text-sm text-ink-500">précision ± {place.accuracy} m</span> : null}
              </>
            ) : (
              <p className="flex items-center gap-2 text-ink-500">
                <MapPinOff className="h-5 w-5 shrink-0" aria-hidden />
                {deleted ? "Position retirée du dossier." : "Le GPS n'était pas disponible sur le téléphone du conducteur."}
              </p>
            )}
          </Card>
        </div>

        <div className="min-w-0 space-y-5">
          <Card className="animate-fade-up p-5">
            <p className="text-sm font-semibold text-ink-500">Conducteur</p>
            <p className="text-lg font-bold text-ink-900">{deleted ? DRIVER_DELETED : phone ? formatPhone(phone) : "Numéro non renseigné"}</p>
            {!deleted && (
              <>
                <div className="mt-4 grid grid-cols-2 gap-3">
                  {tel ? (
                    <a href={tel} className={cx(linkButton, "bg-brand-700 text-white hover:bg-brand-800")}>
                      <Phone className="h-4 w-4" aria-hidden /> Appeler
                    </a>
                  ) : (
                    <Button variant="brand" block disabled icon={<Phone className="h-4 w-4" />}>
                      Appeler
                    </Button>
                  )}
                  {wa ? (
                    <a href={wa} target="_blank" rel="noreferrer" className={cx(linkButton, "border border-ink-200 bg-white text-ink-900 hover:bg-ink-50")}>
                      <MessageCircle className="h-4 w-4" aria-hidden /> WhatsApp
                    </a>
                  ) : (
                    <Button variant="outline" block disabled icon={<MessageCircle className="h-4 w-4" />}>
                      WhatsApp
                    </Button>
                  )}
                </div>
                <p className="mt-3 text-xs text-ink-500">Demandez au conducteur de mettre le haut-parleur.</p>
              </>
            )}
          </Card>

          <Card className="animate-fade-up p-5">
            <h2 className="mb-4 text-lg font-bold text-ink-900">Chronologie</h2>
            <Timeline
              steps={[
                { label: "SOS déclenché", detail: at ? formatTime(at) : undefined, done: !!at },
                {
                  label: "Avocats alertés",
                  detail: notifiedAt ? `${sos.notifiedCount ?? 0} · ${formatTime(notifiedAt)}` : undefined,
                  done: !!notifiedAt,
                },
                { label: "Pris en charge", detail: takenAt ? `${asText(sos.lawyerNom)} · ${formatTime(takenAt)}` : undefined, done: !!takenAt },
                { label: "Dossier ouvert", detail: openedAt ? formatTime(openedAt) : undefined, done: !!openedAt },
                { label: "Clos", detail: closedAt ? formatTime(closedAt) : undefined, done: !!closedAt },
              ]}
            />
          </Card>

          {/* Les notes exigent le rôle avocat : un admin qui a pris le dossier n'y a pas accès. */}
          {mine && role === "lawyer" && user && (
            <Card className="animate-fade-up p-5">
              <Notes sosId={id} uid={user.uid} legacy={sos.notes} />
            </Card>
          )}

          {((mine && sos.status === "taken") || canRelease || canCloseFalse) && (
            <Card className="animate-fade-up space-y-2 p-5">
              <h2 className="text-lg font-bold text-ink-900">Actions</h2>
              {mine && sos.status === "taken" && (
                <Button variant="outline" block onClick={() => setAction("close")}>
                  Clore le dossier
                </Button>
              )}
              {canRelease && (
                <Button variant="outline" block onClick={() => setAction("release")}>
                  {admin ? "Remettre à disposition" : "Je ne peux pas le suivre"}
                </Button>
              )}
              {canCloseFalse && (
                <Button variant="ghost" block className="text-sos-700" onClick={() => setAction("closeFalse")}>
                  Clore comme faux SOS
                </Button>
              )}
            </Card>
          )}
        </div>
      </div>

      <Modal
        open={!!action}
        onClose={() => setAction(null)}
        title={action ? CONFIRM[action].title : ""}
        footer={
          <>
            <Button variant="outline" block onClick={() => setAction(null)}>
              Annuler
            </Button>
            <Button
              variant={action === "closeFalse" ? "danger" : "primary"}
              block
              loading={busy}
              // Les fonctions serveur ne sont pas mises en attente hors ligne.
              disabled={!online && action !== "close"}
              onClick={() => void run()}
            >
              {action ? CONFIRM[action].button : ""}
            </Button>
          </>
        }
      >
        <p className="text-ink-600">{action ? CONFIRM[action].text : ""}</p>
        {!online && action !== "close" && <p className="mt-2 text-sm text-sos-700">Vous êtes hors ligne : réessayez quand le réseau revient.</p>}
      </Modal>
    </>
  );
}
