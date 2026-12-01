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

interface Row {
  key: string;
  at: number;
  durationMs: number | null;
  authority?: string | null;
  sosId?: string;
  sosStatus?: SosAlert["status"];
  lawyerNom?: string;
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
            <Button variant="ghost" size="sm" icon={<Trash2 className="h-4 w-4" />} onClick={() => setConfirm(true)}>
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
            <Link to="/">
              <Button>Retour à l'accueil</Button>
            </Link>
          }
        >
          Vos contrôles apparaîtront ici. Un contrôle sans SOS reste uniquement sur ce téléphone.
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {rows.map((r, i) => {
            const inner = (
              <Card className="group flex animate-fade-up items-center gap-4 p-4 transition hover:border-ink-200" style={{ animationDelay: `${Math.min(i, 8) * 30}ms` }}>
                <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${r.sosId ? "bg-sos-50 text-sos-600" : "bg-ink-100 text-ink-500"}`}>
                  {r.sosId ? <Siren className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-ink-900">{formatDateTime(r.at)}</p>
                  <p className="truncate text-sm text-ink-500">
                    {r.durationMs !== null ? `Durée ${formatDuration(r.durationMs)}` : r.sosId ? "SOS" : "En cours"}
                    {r.authority && r.authority in AUTHORITIES ? ` · ${AUTHORITIES[r.authority as keyof typeof AUTHORITIES].label}` : ""}
                    {r.lawyerNom ? ` · ${r.lawyerNom}` : ""}
                  </p>
                  {r.sosId && (
                    <div className="mt-1.5">
                      {r.sosStatus ? (
                        <Badge tone={statusLabel[r.sosStatus].tone}>{statusLabel[r.sosStatus].label}</Badge>
                      ) : (
                        <Badge tone="warning">Envoi en attente</Badge>
                      )}
                    </div>
                  )}
                </div>
                {r.sosId && <ChevronRight className="h-5 w-5 text-ink-300 transition-transform group-hover:translate-x-0.5" />}
              </Card>
            );
            return <li key={r.key}>{r.sosId ? <Link to={`/sos/${r.sosId}`}>{inner}</Link> : inner}</li>;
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
