import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ChevronRight, Inbox, MapPin, Send, FolderOpen } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { BOARD_PAGE, updateLawyer, watchAssignedSos, watchOpenSos } from "@/lib/db";
import { CITIES, type BoardSos, type SosAlert } from "@/lib/types";
import { Alert, Badge, Button, Card, EmptyState, PageHeader, Select, Skeleton, Toggle, cx } from "@/components/ui";
import { useToast } from "@/components/toast";
import { humanError } from "@/lib/errors";
import { useNow, useOnline } from "@/lib/hooks";
import { BoardCard, CardShell, since } from "./BoardCard";
import { useLawyerFiche, useTake } from "./useTake";
import { asText, authorityLabel, boardTitle, coords, driverName, trackNew, type Seen } from "./view";

/** Dossier pris par moi. */
function CaseCard({ sos }: { sos: SosAlert }) {
  useNow(30_000);
  const authority = authorityLabel(sos.authority);
  const plaque = asText(sos.plaque);
  return (
    <Link
      to={`/avocat/dossier/${sos.id}`}
      state={{ taken: true }}
      className="block rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700">
      <CardShell tone={sos.status}>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-ink-900">{driverName(sos)}</p>
          <p className="truncate text-sm text-ink-500">
            {since(sos.createdAt ?? sos.clientCreatedAt)}
            {authority ? ` · ${authority}` : ""}
            {plaque ? ` · ${plaque}` : ""}
          </p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {coords(sos) ? (
              <Badge tone="info">
                <MapPin className="h-3 w-3" aria-hidden /> GPS
              </Badge>
            ) : (
              <Badge>Sans GPS</Badge>
            )}
            {sos.status === "taken" && !sos.openedAt && <Badge tone="warning">Pas encore ouvert</Badge>}
            {sos.status === "closed" && <Badge>Clos</Badge>}
          </div>
        </div>
        <ChevronRight className="h-5 w-5 shrink-0 text-ink-400" aria-hidden />
      </CardShell>
    </Link>
  );
}

interface Board {
  ville: string;
  size: number;
  list: BoardSos[];
  hasMore: boolean;
}

export default function LawyerDashboard() {
  const { user, role } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const online = useOnline();
  const { lawyer, error: ficheError } = useLawyerFiche();
  const { take, taking, blocked } = useTake(lawyer);
  const [adminVille, setAdminVille] = useState<string>(CITIES[0]);
  const [size, setSize] = useState(BOARD_PAGE);
  const [board, setBoard] = useState<Board | null>(null);
  const [mine, setMine] = useState<SosAlert[] | null>(null);
  const [boardError, setBoardError] = useState<unknown>(null);
  const [mineError, setMineError] = useState<unknown>(null);
  const seen = useRef<{ ville: string; state: Seen } | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());

  // La ville vient de la fiche ; seul un admin sans fiche la choisit.
  const ville = lawyer ? lawyer.ville : lawyer === null && role === "admin" ? adminVille : undefined;

  useEffect(() => {
    if (!user || ville === undefined) return;
    setBoardError(null);
    return watchOpenSos(
      ville,
      size,
      (list, hasMore) => {
        const prev = seen.current?.ville === ville ? seen.current.state : null;
        const { added, seen: state } = trackNew(prev, list, hasMore, size);
        seen.current = { ville, state };
        // Nouveaux SOS : surbrillance + vibration
        if (added.length) {
          navigator.vibrate?.([100, 50, 100]);
          setFresh(new Set(added));
        }
        setBoard({ ville, size, list, hasMore });
      },
      setBoardError,
    );
  }, [user, ville, size]);

  useEffect(() => {
    if (!user) return;
    return watchAssignedSos(user.uid, setMine, setMineError);
  }, [user]);

  const current = board && board.ville === ville ? board : null;
  const mineIds = new Set(mine?.map((s) => s.id));
  // Le tableau est mis à jour par le serveur avec un léger retard : un dossier déjà pris n'y reste pas affiché.
  const open = current?.list.filter((s) => !mineIds.has(s.id)) ?? null;
  const count = open?.length ?? 0;
  const countLabel = current?.hasMore ? `${count}+` : `${count}`;

  useEffect(() => {
    document.title = count > 0 ? `(${countLabel}) SOS · JASAM-ROUTE` : "JASAM-ROUTE";
    return () => {
      document.title = "JASAM-ROUTE";
    };
  }, [count, countLabel]);

  const onTake = async (id: string) => {
    if (await take(id)) navigate(`/avocat/dossier/${id}`, { state: { taken: true } });
  };

  const toggleAvailable = async (v: boolean) => {
    if (!user) return;
    try {
      await updateLawyer(user.uid, { disponible: v });
      toast.success(v ? "Vous recevez les SOS." : "Vous ne recevez plus les SOS.");
    } catch (err) {
      toast.error(humanError(err));
    }
  };

  const active = mine?.filter((s) => s.status !== "closed") ?? [];
  const closed = mine?.filter((s) => s.status === "closed") ?? [];
  const noFiche = lawyer === null && role !== "admin";

  return (
    <div className="space-y-6">
      <PageHeader title="Espace avocat" subtitle={lawyer ? `Maître ${asText(lawyer.nom).replace(/^Ma[iî]tre\s+/i, "")} · ${lawyer.ville}` : undefined} />

      {!online && <Alert tone="warning">Vous êtes hors ligne : les listes peuvent être incomplètes et la prise d'un SOS attend le réseau.</Alert>}
      {ficheError ? <Alert tone="danger">{humanError(ficheError)}</Alert> : null}

      {lawyer === undefined ? (
        <Skeleton className="h-24" />
      ) : lawyer ? (
        <Card className="grid animate-fade-up gap-4 p-5 sm:grid-cols-2 sm:items-center">
          <Toggle
            checked={lawyer.disponible}
            onChange={toggleAvailable}
            disabled={!lawyer.verifie}
            label={lawyer.disponible ? "Disponible" : "Indisponible"}
            description="Les avocats disponibles reçoivent par Telegram les SOS de leur ville et les alertes nationales."
          />
          <div className={cx("flex items-center gap-2 rounded-xl p-3 text-sm", lawyer.telegramChatId ? "bg-brand-50 text-brand-800" : "bg-amber-50 text-amber-900")}>
            <Send className="h-4 w-4 shrink-0" aria-hidden />
            {lawyer.telegramChatId ? (
              "Telegram relié"
            ) : (
              <span>
                Telegram non relié.{" "}
                <Link to="/profil" className="inline-flex min-h-11 items-center font-semibold underline underline-offset-2">
                  Le relier
                </Link>
              </span>
            )}
          </div>
        </Card>
      ) : role === "admin" ? (
        <Card className="max-w-xs p-4">
          <Select label="Ville affichée" value={adminVille} onChange={(e) => setAdminVille(e.target.value)}>
            {CITIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </Card>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <section>
          <h2 className="mb-1 flex items-center gap-2 text-lg font-bold text-ink-900">
            SOS en attente{ville ? ` · ${ville}` : ""}
            {count > 0 && <Badge tone="danger">{countLabel}</Badge>}
          </h2>
          <p className="mb-3 text-sm text-ink-500">Votre ville et les alertes nationales. Nom, numéro et position apparaissent après la prise.</p>
          {boardError ? (
            <Alert tone="danger" className="mb-3">
              {open ? "La liste est peut-être incomplète. " : ""}
              {humanError(boardError)}
            </Alert>
          ) : null}
          {noFiche ? (
            <Alert tone="warning">{blocked}</Alert>
          ) : open === null ? (
            boardError ? null : (
              <div className="space-y-3" role="status" aria-label="Chargement des SOS">
                <Skeleton className="h-24" />
                <Skeleton className="h-24" />
              </div>
            )
          ) : open.length === 0 ? (
            <Card>
              <EmptyState icon={<Inbox className="h-6 w-6" />} title="Aucun SOS en attente">
                Les nouveaux SOS apparaissent ici en temps réel.
              </EmptyState>
            </Card>
          ) : (
            <>
              {blocked && (
                <p className="mb-2 text-sm text-ink-600" role="status">
                  {blocked}
                </p>
              )}
              <ul className="space-y-3">
                {open.map((s) => (
                  <li key={s.id} className="animate-fade-up">
                    <BoardCard
                      sos={s}
                      isNew={fresh.has(s.id)}
                      action={
                        <Button
                          variant="danger"
                          size="sm"
                          className="shrink-0"
                          loading={taking === s.id}
                          disabled={!!taking || !!blocked}
                          onClick={() => void onTake(s.id)}
                          aria-label={`Je prends : ${boardTitle(s.ville)}, ${since(s.createdAt)}`}
                        >
                          Je prends
                        </Button>
                      }
                    />
                  </li>
                ))}
              </ul>
            </>
          )}
          {!noFiche && current?.hasMore && (
            <Button variant="outline" block className="mt-3" loading={current.size !== size} onClick={() => setSize((n) => n + BOARD_PAGE)}>
              Voir plus
            </Button>
          )}
        </section>

        <section>
          <h2 className="mb-3 text-lg font-bold text-ink-900">Mes dossiers</h2>
          {mineError ? (
            <Alert tone="danger">{humanError(mineError)}</Alert>
          ) : mine === null ? (
            <Skeleton className="h-24" />
          ) : active.length === 0 && closed.length === 0 ? (
            <Card>
              <EmptyState icon={<FolderOpen className="h-6 w-6" />} title="Aucun dossier">
                Les SOS que vous prenez apparaissent ici.
              </EmptyState>
            </Card>
          ) : (
            <ul className="space-y-3">
              {[...active, ...closed].map((s) => (
                <li key={s.id} className="animate-fade-up">
                  <CaseCard sos={s} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
