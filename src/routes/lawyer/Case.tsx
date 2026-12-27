import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { ArrowLeft, FileWarning } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { watchBoardEntry, watchSos } from "@/lib/db";
import type { BoardSos, SosAlert } from "@/lib/types";
import { Alert, Button, Card, EmptyState, Skeleton } from "@/components/ui";
import { humanError } from "@/lib/errors";
import { useOnline } from "@/lib/hooks";
import { BoardCard } from "./BoardCard";
import { Dossier } from "./Dossier";
import { useLawyerFiche, useTake } from "./useTake";
import { publicEntry } from "./view";

export default function LawyerCase() {
  const { id = "" } = useParams();
  const location = useLocation();
  const justTaken = !!(location.state as { taken?: boolean } | null)?.taken;
  return (
    <div className="space-y-5">
      <Link to="/avocat" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-ink-600 hover:text-ink-900">
        <ArrowLeft className="h-4 w-4" aria-hidden /> Tableau des SOS
      </Link>
      <CaseView key={id} id={id} justTaken={justTaken} />
    </div>
  );
}

const loading = (
  <div className="space-y-4" role="status" aria-label="Chargement du dossier">
    <Skeleton className="h-10 w-64" />
    <Skeleton className="h-40" />
    <Skeleton className="h-64" />
  </div>
);

const icon = <FileWarning className="h-6 w-6" />;

/**
 * Avant la prise : la fiche publique, sans lire le SOS. Le SOS n'est lu que si la fiche manque
 * (dossier pris, clos, ou tableau pas à jour), après la prise, ou par un admin.
 */
function CaseView({ id, justTaken }: { id: string; justTaken: boolean }) {
  const { user, role } = useAuth();
  const online = useOnline();
  const { lawyer } = useLawyerFiche();
  const { take, taking, blocked } = useTake(lawyer);
  const [taken, setTaken] = useState(justTaken);
  const [attempt, setAttempt] = useState(0);
  const [board, setBoard] = useState<BoardSos | null | undefined>(undefined);
  const [boardError, setBoardError] = useState<unknown>(null);
  const [sos, setSos] = useState<SosAlert | null | undefined>(undefined);
  const [sosError, setSosError] = useState<unknown>(null);
  const wasListed = useRef(false);
  if (board) wasListed.current = true;

  useEffect(() => {
    setBoardError(null);
    return watchBoardEntry(id, setBoard, (e) => {
      setBoard(null);
      setBoardError(e);
    });
  }, [id, attempt]);

  const readSos = taken || role === "admin" || board === null;

  useEffect(() => {
    if (!readSos) return;
    setSosError(null);
    const stop = watchSos(
      id,
      (s) => {
        setSos(s);
        setSosError(null);
      },
      (e) => {
        setSos(undefined); // accès perdu : plus aucune donnée affichée
        setSosError(e);
      },
    );
    return () => {
      stop();
      setSos(undefined);
    };
  }, [id, readSos, attempt]);

  if (sos && user && (sos.lawyerId === user.uid || role === "admin")) return <Dossier sos={sos} />;

  if (readSos && sos === undefined && !sosError) return loading;
  if (!readSos && board === undefined) return loading;

  const onTake = async () => {
    if (!(await take(id))) return;
    wasListed.current = false;
    setTaken(true);
    setAttempt((n) => n + 1); // une écoute refusée ne reprend pas seule
  };

  const takeButton = (
    <>
      <Button variant="danger" block loading={taking === id} disabled={!!taking || !!blocked} onClick={() => void onTake()}>
        Je prends
      </Button>
      {blocked && (
        <p className="text-sm text-ink-600" role="status">
          {blocked}
        </p>
      )}
    </>
  );

  const entry = board ?? (sos && sos.status === "open" && !sos.lawyerId ? publicEntry(sos) : null);
  if (entry) {
    return (
      <div className="max-w-xl space-y-4">
        <h1 className="text-2xl font-extrabold tracking-tight text-ink-900">SOS en attente</h1>
        <BoardCard sos={entry} action={null} />
        <p className="text-ink-600">Nom, numéro, position et audio apparaissent après la prise du dossier.</p>
        {takeButton}
      </div>
    );
  }

  if (!online) {
    return (
      <EmptyState icon={icon} title="Vous êtes hors ligne">
        Le dossier s'affichera au retour du réseau.
      </EmptyState>
    );
  }
  const denied = (sosError as { code?: string } | null)?.code === "permission-denied";
  if (sosError && !denied) {
    return (
      <EmptyState icon={icon} title="Dossier inaccessible">
        {humanError(sosError)}
      </EmptyState>
    );
  }
  if (sos === null) return <EmptyState icon={icon} title="Dossier introuvable" />;
  if (sos || wasListed.current) {
    return (
      <EmptyState icon={icon} title="SOS plus disponible">
        Un autre avocat l'a pris, ou il a été clos.
      </EmptyState>
    );
  }
  // Fiche publique absente et SOS illisible : la prise reste possible, elle ne lit rien.
  return (
    <Card className="max-w-xl space-y-4 p-5">
      <h1 className="text-xl font-extrabold text-ink-900">Détails non disponibles</h1>
      {boardError ? <Alert tone="danger">{humanError(boardError)}</Alert> : null}
      <p className="text-ink-600">Ce SOS est peut-être déjà pris ou clos, ou le tableau n'est pas encore à jour. Vous pouvez essayer de le prendre.</p>
      {takeButton}
    </Card>
  );
}
