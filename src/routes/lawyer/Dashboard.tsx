import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ChevronRight, Inbox, MapPin, Send, Siren, FolderOpen } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { takeSos, updateLawyer, watchAssignedSos, watchLawyer, watchOpenSos } from "@/lib/db";
import { CITIES, type LawyerProfile, type SosAlert } from "@/lib/types";
import { AUTHORITIES } from "@/legal/authorities";
import { Alert, Badge, Button, Card, EmptyState, PageHeader, Select, Skeleton, Toggle, cx } from "@/components/ui";
import { useToast } from "@/components/toast";
import { humanError } from "@/lib/errors";
import { timeAgo, useNow } from "@/lib/hooks";

function SosCard({
  sos,
  action,
  isNew,
  href,
}: {
  sos: SosAlert;
  action?: React.ReactNode;
  isNew?: boolean;
  href?: string;
}) {
  useNow(30_000); // rafraîchit « il y a x min »
  const at = sos.createdAt?.toDate() ?? sos.clientCreatedAt?.toDate();
  const body = (
    <Card className={cx("flex items-center gap-4 p-4 transition", isNew && "animate-highlight", href && "hover:border-ink-200")}>
      <span
        className={cx(
          "grid h-11 w-11 shrink-0 place-items-center rounded-xl",
          sos.status === "open" ? "bg-sos-50 text-sos-600" : sos.status === "taken" ? "bg-brand-50 text-brand-700" : "bg-ink-100 text-ink-500",
        )}
      >
        <Siren className="h-5 w-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold text-ink-900">{sos.driverNom || "Conducteur"}</p>
        <p className="truncate text-sm text-ink-500">
          {at ? timeAgo(at) : "à l'instant"}
          {sos.authority ? ` · ${AUTHORITIES[sos.authority]?.label}` : ""}
          {sos.plaque ? ` · ${sos.plaque}` : ""}
        </p>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {sos.position ? (
            <Badge tone="info">
              <MapPin className="h-3 w-3" /> GPS
            </Badge>
          ) : (
            <Badge>Sans GPS</Badge>
          )}
          {sos.status === "taken" && !sos.openedAt && <Badge tone="warning">Pas encore ouvert</Badge>}
          {sos.status === "closed" && <Badge>Clos</Badge>}
        </div>
      </div>
      {action ?? (href && <ChevronRight className="h-5 w-5 text-ink-300" />)}
    </Card>
  );
  return href ? <Link to={href}>{body}</Link> : body;
}

export default function LawyerDashboard() {
  const { user, role } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [lawyer, setLawyer] = useState<LawyerProfile | null | undefined>(undefined);
  const [ville, setVille] = useState<string>("Douala");
  const [open, setOpen] = useState<SosAlert[] | null>(null);
  const [mine, setMine] = useState<SosAlert[] | null>(null);
  const [taking, setTaking] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const seen = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!user) return;
    return watchLawyer(user.uid, (l) => {
      setLawyer(l);
      if (l?.ville) setVille(l.ville);
    }, () => setLawyer(null));
  }, [user]);

  useEffect(() => {
    if (!user) return;
    return watchOpenSos(
      ville,
      (list) => {
        // Nouveaux SOS : surbrillance + vibration
        const ids = new Set(list.map((s) => s.id));
        if (seen.current) {
          const added = list.filter((s) => !seen.current!.has(s.id)).map((s) => s.id);
          if (added.length) {
            navigator.vibrate?.([100, 50, 100]);
            setFresh(new Set(added));
          }
        }
        seen.current = ids;
        setOpen(list);
      },
      setError,
    );
  }, [user, ville]);

  useEffect(() => {
    if (!user) return;
    return watchAssignedSos(user.uid, setMine, setError);
  }, [user]);

  useEffect(() => {
    const n = open?.length ?? 0;
    document.title = n > 0 ? `(${n}) SOS · JASAM-ROUTE` : "JASAM-ROUTE";
    return () => {
      document.title = "JASAM-ROUTE";
    };
  }, [open?.length]);

  const take = async (sos: SosAlert) => {
    if (!user) return;
    setTaking(sos.id);
    try {
      await takeSos(sos.id, { uid: user.uid, nom: lawyer?.nom ?? user.email ?? "Avocat", telephone: lawyer?.telephone ?? "" });
      toast.success("Dossier pris. Écoutez l'audio puis appelez le conducteur.");
      navigate(`/avocat/dossier/${sos.id}`);
    } catch (err) {
      toast.error(humanError(err));
    } finally {
      setTaking(null);
    }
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

  return (
    <div className="space-y-6">
      <PageHeader title="Espace avocat" subtitle={lawyer ? `Maître ${lawyer.nom.replace(/^Ma[iî]tre\s+/i, "")} · ${lawyer.ville}` : undefined} />

      {error ? <Alert tone="danger">{humanError(error)}</Alert> : null}

      {lawyer === undefined ? (
        <Skeleton className="h-24" />
      ) : lawyer ? (
        <Card className="grid animate-fade-up gap-4 p-5 sm:grid-cols-2 sm:items-center">
          <Toggle
            checked={lawyer.disponible}
            onChange={toggleAvailable}
            disabled={!lawyer.verifie}
            label={lawyer.disponible ? "Disponible" : "Indisponible"}
            description="Les avocats disponibles reçoivent les SOS de leur ville par Telegram."
          />
          <div className={cx("flex items-center gap-2 rounded-xl p-3 text-sm", lawyer.telegramChatId ? "bg-brand-50 text-brand-800" : "bg-amber-50 text-amber-900")}>
            <Send className="h-4 w-4 shrink-0" />
            {lawyer.telegramChatId ? (
              "Telegram relié"
            ) : (
              <span>
                Telegram non relié.{" "}
                <Link to="/profil" className="font-semibold underline underline-offset-2">
                  Le relier
                </Link>
              </span>
            )}
          </div>
        </Card>
      ) : role === "admin" ? (
        <Card className="max-w-xs p-4">
          <Select label="Ville affichée" value={ville} onChange={(e) => setVille(e.target.value)}>
            {CITIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </Card>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <section>
          <h2 className="mb-3 flex items-center gap-2 text-lg font-bold text-ink-900">
            SOS en attente · {ville}
            {open && open.length > 0 && <Badge tone="danger">{open.length}</Badge>}
          </h2>
          {open === null ? (
            <div className="space-y-3">
              <Skeleton className="h-24" />
              <Skeleton className="h-24" />
            </div>
          ) : open.length === 0 ? (
            <Card>
              <EmptyState icon={<Inbox className="h-6 w-6" />} title="Aucun SOS en attente">
                Les nouveaux SOS apparaissent ici en temps réel.
              </EmptyState>
            </Card>
          ) : (
            <ul className="space-y-3">
              {open.map((s, i) => (
                <li key={s.id} className="animate-fade-up" style={{ animationDelay: `${i * 40}ms` }}>
                  <SosCard
                    sos={s}
                    isNew={fresh.has(s.id)}
                    action={
                      <Button variant="danger" size="sm" loading={taking === s.id} disabled={!!taking} onClick={() => void take(s)}>
                        Je prends
                      </Button>
                    }
                  />
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <h2 className="mb-3 text-lg font-bold text-ink-900">Mes dossiers</h2>
          {mine === null ? (
            <Skeleton className="h-24" />
          ) : active.length === 0 && closed.length === 0 ? (
            <Card>
              <EmptyState icon={<FolderOpen className="h-6 w-6" />} title="Aucun dossier">
                Les SOS que vous prenez apparaissent ici.
              </EmptyState>
            </Card>
          ) : (
            <ul className="space-y-3">
              {[...active, ...closed].map((s, i) => (
                <li key={s.id} className="animate-fade-up" style={{ animationDelay: `${i * 30}ms` }}>
                  <SosCard sos={s} href={`/avocat/dossier/${s.id}`} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
