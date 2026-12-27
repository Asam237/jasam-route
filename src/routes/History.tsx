import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, History as HistoryIcon, Siren, Mic, Trash2 } from "lucide-react";
import { listControls, clearControls, type ControlEntry } from "@/lib/history";
import { useAuth } from "@/lib/auth";
import type { SosAlert } from "@/lib/types";
import { Badge, Button, Card, EmptyState, Modal, PageHeader, Skeleton } from "@/components/ui";
import { formatDateTime, formatDuration } from "@/lib/hooks";
import { AUTHORITIES } from "@/legal/authorities";
import { useToast } from "@/components/toast";
import { isControlRunning } from "@/components/ControlBar";
import { useVigilance } from "@/sos/vigilance";

interface Row {
  key: string;
  at: number;
  durationMs: number | null;
  authority?: string | null;
  sosId?: string;
  sosStatus?: SosAlert["status"];
  lawyerNom?: string;
  /** Contrôle de ce téléphone jamais terminé : à comparer à ce qui enregistre réellement. */
  unended?: string;
}

/** Verrous posés par `sos/vigilance.ts` sur le contrôle qui enregistre, dans n'importe quel onglet. */
const LOCK_PREFIX = "jasam-control:";

export type ControlStatus = "running" | "interrupted";

/**
 * Un contrôle sans fin n'est « En cours » que s'il enregistre vraiment, ici ou dans un autre onglet.
 * `held === undefined` : autres onglets pas encore consultés, on n'affirme rien.
 */
export function controlStatus(
  controlId: string,
  v: { phase: string; controlId: string | null; recovered?: { controlId: string } | null },
  held: ReadonlySet<string> | undefined,
): ControlStatus | null {
  if (v.recovered?.controlId === controlId) return "interrupted";
  if (v.controlId === controlId && isControlRunning(v.phase)) return "running";
  if (!held) return null;
  return held.has(controlId) ? "running" : "interrupted";
}

function useHeldControls(phase: string): ReadonlySet<string> | undefined {
  const [held, setHeld] = useState<ReadonlySet<string>>();
  useEffect(() => {
    let alive = true;
    const read = async () => {
      let names: string[] = [];
      try {
        names = ((await navigator.locks?.query())?.held ?? []).map((l) => l.name ?? "");
      } catch {
        /* Web Locks indisponible : seul cet onglet est connu */
      }
      if (alive) setHeld(new Set(names.filter((n) => n.startsWith(LOCK_PREFIX)).map((n) => n.slice(LOCK_PREFIX.length))));
    };
    void read();
    return () => {
      alive = false;
    };
  }, [phase]);
  return held;
}

const statusLabel: Record<SosAlert["status"], { label: string; tone: "danger" | "success" | "neutral" }> = {
  open: { label: "En attente d'avocat", tone: "danger" },
  taken: { label: "Avocat assigné", tone: "success" },
  closed: { label: "Clos", tone: "neutral" },
};

export default function HistoryPage() {
  const { user, configured } = useAuth();
  const toast = useToast();
  const [controls, setControls] = useState<ControlEntry[] | null>(null);
  const [remote, setRemote] = useState<SosAlert[]>([]);
  const [confirm, setConfirm] = useState(false);
  const vigilance = useVigilance();
  const held = useHeldControls(vigilance.phase);

  useEffect(() => {
    listControls().then(setControls, () => setControls([]));
  }, []);

  useEffect(() => {
    if (!configured || !user) return;
    let off: (() => void) | undefined;
    import("@/lib/db").then((db) => {
      off = db.watchMySos(user.uid, setRemote, () => undefined);
    });
    return () => off?.();
  }, [configured, user]);

  const rows = useMemo<Row[]>(() => {
    if (!controls) return [];
    const bySos = new Map(remote.map((s) => [s.id, s]));
    const out: Row[] = controls.map((c) => {
      const s = c.sosId ? bySos.get(c.sosId) : undefined;
      if (c.sosId) bySos.delete(c.sosId);
      return {
        key: c.id,
        at: c.startedAt,
        durationMs: c.endedAt ? c.endedAt - c.startedAt : null,
        authority: c.authority,
        sosId: c.sosId,
        sosStatus: s?.status,
        lawyerNom: s?.lawyerNom,
        ...(c.endedAt ? {} : { unended: c.id }),
      };
    });
    // SOS faits depuis un autre appareil
    for (const s of bySos.values()) {
      out.push({
        key: s.id,
        at: s.createdAt?.toMillis() ?? s.clientCreatedAt?.toMillis() ?? 0,
        durationMs: null,
        authority: s.authority,
        sosId: s.id,
        sosStatus: s.status,
        lawyerNom: s.lawyerNom,
      });
    }
    return out.sort((a, b) => b.at - a.at);
  }, [controls, remote]);

  const wipe = async () => {
    await clearControls();
    setControls([]);
    setConfirm(false);
    toast.success("Historique local effacé.");
  };

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="Historique"
        subtitle="Vos contrôles et vos dossiers SOS."
        action={
          controls && controls.length > 0 ? (
            <Button
              variant="ghost"
              className="min-w-12 shrink-0"
              icon={<Trash2 className="h-5 w-5" aria-hidden />}
              onClick={() => setConfirm(true)}
              aria-label="Effacer l'historique local"
            >
              <span className="hidden sm:inline">Effacer</span>
            </Button>
          ) : null
        }
      />

      {controls === null ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<HistoryIcon className="h-6 w-6" />}
          title="Aucun contrôle pour l'instant"
          action={
            <Link to="/" className="inline-block rounded-xl">
              <Button tabIndex={-1}>Retour à l'accueil</Button>
            </Link>
          }
        >
          Vos contrôles apparaîtront ici. Un contrôle sans SOS reste uniquement sur ce téléphone.
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {rows.map((r) => {
            const state = r.unended ? controlStatus(r.unended, vigilance, held) : null;
            const details = [
              r.durationMs !== null ? `Durée ${formatDuration(r.durationMs)}` : state === "running" ? "En cours" : null,
              r.authority && r.authority in AUTHORITIES ? AUTHORITIES[r.authority as keyof typeof AUTHORITIES].label : null,
              r.lawyerNom,
            ]
              .filter(Boolean)
              .join(" · ");
            const inner = (
              <Card className="group flex animate-fade-up items-center gap-4 p-4 transition hover:border-ink-200">
                <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${r.sosId ? "bg-sos-50 text-sos-700" : "bg-ink-100 text-ink-500"}`} aria-hidden>
                  {r.sosId ? <Siren className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-ink-900">
                    {r.sosId ? "SOS" : "Contrôle"} · {formatDateTime(r.at)}
                  </p>
                  {details && <p className="break-words text-sm text-ink-500">{details}</p>}
                  {(r.sosId || state === "interrupted") && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {state === "interrupted" && <Badge tone="warning">Interrompu (rechargement)</Badge>}
                      {r.sosId &&
                        (r.sosStatus ? (
                          <Badge tone={statusLabel[r.sosStatus].tone}>{statusLabel[r.sosStatus].label}</Badge>
                        ) : (
                          <Badge tone="warning">Envoi en attente</Badge>
                        ))}
                    </div>
                  )}
                </div>
                {r.sosId && <ChevronRight className="h-5 w-5 shrink-0 text-ink-400 transition-transform group-hover:translate-x-0.5" aria-hidden />}
              </Card>
            );
            return <li key={r.key}>{r.sosId ? <Link to={`/sos/${r.sosId}`} className="block rounded-2xl">{inner}</Link> : inner}</li>;
          })}
        </ul>
      )}

      <Modal
        open={confirm}
        onClose={() => setConfirm(false)}
        title="Effacer l'historique local ?"
        footer={
          <>
            <Button variant="outline" block onClick={() => setConfirm(false)}>
              Annuler
            </Button>
            <Button variant="danger" block onClick={wipe}>
              Effacer
            </Button>
          </>
        }
      >
        <p className="text-ink-600">La liste des contrôles de ce téléphone sera effacée. Les dossiers SOS déjà envoyés restent accessibles aux avocats.</p>
      </Modal>
    </div>
  );
}
