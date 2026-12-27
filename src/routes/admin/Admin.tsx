import { useEffect, useMemo, useState } from "react";
import { BadgeCheck, CloudUpload, Database, FilePlus2, Pencil, Search, Trash2, UserX, Scale, BookOpen, Clock } from "lucide-react";
import bundled from "@/legal/infractions.json";
import type { Infraction } from "@/lib/types";
import {
  deleteInfraction,
  importInfractions,
  infractionExists,
  publishInfractions,
  saveInfraction,
  verifyLawyer,
  watchInfractions,
  watchLawyers,
  watchPublishMeta,
  type LawyerRow,
  type PublishMeta,
} from "@/lib/db";
import { Alert, Badge, Button, Card, EmptyState, Modal, PageHeader, Skeleton, cx } from "@/components/ui";
import { useToast } from "@/components/toast";
import { humanError } from "@/lib/errors";
import { formatDateTime } from "@/lib/hooks";
import { formatFcfa, normalize } from "@/legal/resolve";
import { formatPhone } from "@/lib/phone";
import { EMPTY_INFRACTION, InfractionForm } from "./InfractionForm";

type Tab = "infractions" | "lawyers";

function InfractionsTab() {
  const toast = useToast();
  const [list, setList] = useState<Infraction[] | null>(null);
  const [meta, setMeta] = useState<PublishMeta | null>(null);
  const [filter, setFilter] = useState("");
  const [editing, setEditing] = useState<{ inf: Infraction; isNew: boolean } | null>(null);
  const [toDelete, setToDelete] = useState<Infraction | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => watchInfractions(setList, setError), []);
  useEffect(() => watchPublishMeta(setMeta), []);

  const filtered = useMemo(() => {
    if (!list) return [];
    const q = normalize(filter);
    if (!q) return list;
    return list.filter((i) => normalize(i.libelle).includes(q) || i.keywords.some((k) => k.includes(q)) || i.slug.includes(q));
  }, [list, filter]);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
    } catch (err) {
      toast.error(humanError(err));
    } finally {
      setBusy(null);
    }
  };

  const save = (inf: Infraction) =>
    run("save", async () => {
      if (editing?.isNew && (await infractionExists(inf.slug))) {
        toast.error("Cet identifiant existe déjà.");
        return;
      }
      await saveInfraction(inf);
      toast.success("Infraction enregistrée. Pensez à publier.");
      setEditing(null);
    });

  const publish = () =>
    run("publish", async () => {
      const r = await publishInfractions();
      toast.success(`Version ${r.version} publiée (${r.count} infractions). Les téléphones la récupèrent au prochain réseau.`);
    });

  const lastUpdate = meta?.publishedAt?.toDate();
  const unpublished = list && meta ? list.length !== meta.count : false;

  if (error) return <Alert tone="danger">{humanError(error)}</Alert>;

  return (
    <div className="space-y-5">
      <Card className="flex flex-wrap items-center gap-4 p-5">
        <div className="min-w-0 flex-1">
          <p className="font-bold text-ink-900">Base publiée</p>
          <p className="text-sm text-ink-500">
            {meta ? `Version ${meta.version} · ${meta.count} infractions · ${formatDateTime(lastUpdate)}` : "Jamais publiée : les téléphones utilisent la base embarquée."}
          </p>
          {unpublished && <p className="mt-1 text-sm font-semibold text-amber-700">Des modifications ne sont pas encore publiées.</p>}
        </div>
        <Button variant="brand" icon={<CloudUpload className="h-4 w-4" />} loading={busy === "publish"} disabled={!list?.length} onClick={publish}>
          Publier
        </Button>
      </Card>

      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filtrer…"
            aria-label="Filtrer les infractions"
            className="h-11 w-full rounded-xl border border-ink-400 bg-white pl-10 pr-3 focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-500/15"
          />
        </div>
        <Button icon={<FilePlus2 className="h-4 w-4" />} onClick={() => setEditing({ inf: { ...EMPTY_INFRACTION }, isNew: true })}>
          Nouvelle infraction
        </Button>
      </div>

      {list === null ? (
        <div className="space-y-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-16" />
          ))}
        </div>
      ) : list.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Database className="h-6 w-6" />}
            title="Aucune infraction en base"
            action={
              <Button
                loading={busy === "import"}
                onClick={() =>
                  run("import", async () => {
                    await importInfractions(bundled as Infraction[]);
                    toast.success(`${bundled.length} infractions importées.`);
                  })
                }
              >
                Importer la base de départ ({bundled.length})
              </Button>
            }
          >
            Importez la base embarquée dans l'app pour commencer, puis faites-la valider par un juriste.
          </EmptyState>
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-ink-100">
            {filtered.map((i) => (
              <li key={i.slug} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-ink-50">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-ink-900">{i.libelle}</p>
                  <p className="truncate text-sm text-ink-500">
                    {formatFcfa(i.amendeForfaitaire)} · Classe {i.classe} · {i.baseLegale}
                  </p>
                </div>
                {i.valide ? <Badge tone="success">Validée</Badge> : <Badge tone="warning">À valider</Badge>}
                <button onClick={() => setEditing({ inf: i, isNew: false })} className="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-ink-500 hover:bg-ink-100 hover:text-ink-900" aria-label={`Modifier : ${i.libelle}`}>
                  <Pencil className="h-4 w-4" />
                </button>
                <button onClick={() => setToDelete(i)} className="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-ink-500 hover:bg-sos-50 hover:text-sos-700" aria-label={`Supprimer : ${i.libelle}`}>
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
            {filtered.length === 0 && <li className="p-6 text-center text-ink-500">Aucun résultat.</li>}
          </ul>
        </Card>
      )}

      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={editing?.isNew ? "Nouvelle infraction" : "Modifier l'infraction"}
        wide
        footer={
          <>
            <Button variant="outline" block onClick={() => setEditing(null)}>
              Annuler
            </Button>
            <Button type="submit" form="infraction-form" block loading={busy === "save"}>
              Enregistrer
            </Button>
          </>
        }
      >
        {editing && <InfractionForm key={editing.inf.slug || "new"} formId="infraction-form" initial={editing.inf} isNew={editing.isNew} onSubmit={save} />}
      </Modal>

      <Modal
        open={!!toDelete}
        onClose={() => setToDelete(null)}
        title="Supprimer cette infraction ?"
        footer={
          <>
            <Button variant="outline" block onClick={() => setToDelete(null)}>
              Annuler
            </Button>
            <Button
              variant="danger"
              block
              loading={busy === "delete"}
              onClick={() =>
                run("delete", async () => {
                  if (!toDelete) return;
                  await deleteInfraction(toDelete.slug);
                  toast.success("Infraction supprimée. Pensez à publier.");
                  setToDelete(null);
                })
              }
            >
              Supprimer
            </Button>
          </>
        }
      >
        <p className="text-ink-600">« {toDelete?.libelle} » disparaîtra des téléphones après la prochaine publication.</p>
      </Modal>
    </div>
  );
}

function LawyersTab() {
  const toast = useToast();
  const [rows, setRows] = useState<LawyerRow[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => watchLawyers(setRows, setError), []);

  const act = async (uid: string, approve: boolean) => {
    setBusy(uid);
    try {
      await verifyLawyer({ uid, approve });
      toast.success(approve ? "Avocat validé. Il peut maintenant recevoir les SOS." : "Accès avocat retiré.");
    } catch (err) {
      toast.error(humanError(err));
    } finally {
      setBusy(null);
    }
  };

  if (error) return <Alert tone="danger">{humanError(error)}</Alert>;
  if (rows === null) return <Skeleton className="h-40" />;

  const pending = rows.filter((r) => !r.verifie);
  const verified = rows.filter((r) => r.verifie);

  const Row = ({ r }: { r: LawyerRow }) => (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3.5">
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-ink-900">{r.nom}</p>
        <p className="text-sm text-ink-500">
          Barreau n° {r.barreau} · {r.ville} · {formatPhone(r.telephone)}
        </p>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {r.verifie && (r.disponible ? <Badge tone="success">Disponible</Badge> : <Badge>Indisponible</Badge>)}
          {r.verifie && (r.telegramChatId ? <Badge tone="info">Telegram</Badge> : <Badge tone="warning">Sans Telegram</Badge>)}
          {!r.verifie && r.createdAt && (
            <Badge>
              <Clock className="h-3 w-3" /> {formatDateTime(r.createdAt.toDate())}
            </Badge>
          )}
        </div>
      </div>
      {r.verifie ? (
        <Button variant="ghost" size="sm" icon={<UserX className="h-4 w-4" />} loading={busy === r.uid} onClick={() => void act(r.uid, false)}>
          Retirer
        </Button>
      ) : (
        <div className="flex gap-2">
          <Button variant="outline" size="sm" loading={busy === r.uid} onClick={() => void act(r.uid, false)}>
            Refuser
          </Button>
          <Button variant="brand" size="sm" icon={<BadgeCheck className="h-4 w-4" />} loading={busy === r.uid} onClick={() => void act(r.uid, true)}>
            Valider
          </Button>
        </div>
      )}
    </li>
  );

  return (
    <div className="space-y-6">
      <section>
        <h2 className="mb-3 flex items-center gap-2 text-lg font-bold text-ink-900">
          Demandes en attente {pending.length > 0 && <Badge tone="warning">{pending.length}</Badge>}
        </h2>
        {pending.length === 0 ? (
          <p className="rounded-2xl bg-white p-5 text-ink-500 shadow-card">Aucune demande en attente.</p>
        ) : (
          <Card className="overflow-hidden">
            <ul className="divide-y divide-ink-100">
              {pending.map((r) => (
                <Row key={r.uid} r={r} />
              ))}
            </ul>
          </Card>
        )}
        <p className="mt-2 text-sm text-ink-500">Vérifiez le numéro d'inscription auprès du Barreau du Cameroun avant de valider.</p>
      </section>
      <section>
        <h2 className="mb-3 text-lg font-bold text-ink-900">Avocats vérifiés ({verified.length})</h2>
        {verified.length === 0 ? (
          <p className="rounded-2xl bg-white p-5 text-ink-500 shadow-card">Aucun avocat vérifié pour l'instant.</p>
        ) : (
          <Card className="overflow-hidden">
            <ul className="divide-y divide-ink-100">
              {verified.map((r) => (
                <Row key={r.uid} r={r} />
              ))}
            </ul>
          </Card>
        )}
      </section>
    </div>
  );
}

export default function Admin() {
  const [tab, setTab] = useState<Tab>("infractions");
  const tabs: { id: Tab; label: string; icon: typeof BookOpen }[] = [
    { id: "infractions", label: "Infractions", icon: BookOpen },
    { id: "lawyers", label: "Avocats", icon: Scale },
  ];
  return (
    <div>
      <PageHeader title="Administration" subtitle="Base légale et réseau d'avocats." />
      <div role="tablist" className="mb-6 inline-flex rounded-2xl bg-ink-100 p-1">
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cx(
              "flex min-h-11 items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition-all duration-200",
              tab === t.id ? "bg-white text-ink-900 shadow-sm" : "text-ink-500 hover:text-ink-800",
            )}
          >
            <t.icon className="h-4 w-4" /> {t.label}
          </button>
        ))}
      </div>
      <div key={tab} className="animate-fade-in">
        {tab === "infractions" ? <InfractionsTab /> : <LawyersTab />}
      </div>
    </div>
  );
}
