import { useEffect, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { BadgeCheck, Clock, LogOut, Mail, Mic, Scale, Send, Smartphone, Trash2, UserRound, ServerOff, ShieldCheck } from "lucide-react";
import { resolveDriverInfo, saveDriverInfo, useDriverInfo, villeAConfirmer } from "@/lib/driverInfo";
import { PHONE_ERROR, VILLE_A_CONFIRMER, VilleSelect } from "@/components/PrepCard";
import { useAuth } from "@/lib/auth";
import { Alert, Badge, Button, Card, Input, Modal, PageHeader, Select, Skeleton } from "@/components/ui";
import { MicTest } from "@/components/MicTest";
import { useToast } from "@/components/toast";
import { humanError, reportError } from "@/lib/errors";
import { CITIES, type LawyerProfile } from "@/lib/types";
import { isValidPhone } from "@/lib/phone";
import { randomId } from "@/lib/history";
import { useInstall } from "@/lib/hooks";

type Db = typeof import("@/lib/db");
const loadDb = (): Promise<Db> => import("@/lib/db");

const TELEGRAM_BOT = import.meta.env.VITE_TELEGRAM_BOT_USERNAME as string | undefined;

function Section({ title, icon, children, delay = 0 }: { title: string; icon: React.ReactNode; children: React.ReactNode; delay?: number }) {
  return (
    <Card className="animate-fade-up p-5 sm:p-6" style={{ animationDelay: `${delay}ms` }}>
      <h2 className="mb-4 flex items-center gap-2.5 text-lg font-bold text-ink-900">
        <span className="text-brand-600">{icon}</span>
        {title}
      </h2>
      {children}
    </Card>
  );
}

/** Attend au plus `ms` : hors ligne, l'écriture serveur ne se résout qu'au retour du réseau. */
export function settleWithin(promise: Promise<unknown>, ms: number): Promise<"done" | "late"> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve("late"), ms);
    promise.then(
      () => {
        clearTimeout(timer);
        resolve("done");
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

type SaveStatus = { tone: "success" | "info" | "warning"; text: string };

interface ProfileDraft {
  nom?: string;
  telephone?: string;
  plaque?: string;
  ville?: string;
}

function ProfileForm() {
  const { configured, user, profile } = useAuth();
  const toast = useToast();
  const driver = resolveDriverInfo(useDriverInfo(), profile, user?.uid);
  // Seuls les champs modifiés : le reste suit le téléphone et le profil, même chargés après coup.
  const [draft, setDraft] = useState<ProfileDraft>({});
  const [consent, setConsent] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<SaveStatus | null>(null);
  const [errors, setErrors] = useState<{ telephone?: string; ville?: string }>({});
  const needsConsent = configured && !profile?.consentAt;
  const form = {
    nom: draft.nom ?? profile?.nom ?? "",
    telephone: draft.telephone ?? driver.telephone,
    plaque: draft.plaque ?? profile?.plaque ?? "",
    ville: draft.ville ?? (villeAConfirmer(driver) ? VILLE_A_CONFIRMER : driver.ville),
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setStatus(null);
    const found = {
      telephone: isValidPhone(form.telephone) ? undefined : PHONE_ERROR,
      // Enregistrer le profil ne doit jamais confirmer « Douala » à la place du conducteur.
      ville:
        form.ville === VILLE_A_CONFIRMER
          ? "Confirmez « Douala » ou choisissez une autre option avant d'enregistrer."
          : undefined,
    };
    setErrors(found);
    if (found.telephone || found.ville) return;
    const local = { telephone: form.telephone, ville: form.ville };

    if (!configured) {
      const kept = saveDriverInfo(local, user?.uid);
      return setStatus(
        kept
          ? { tone: "success", text: "Conservé sur ce téléphone." }
          : { tone: "warning", text: "Gardé jusqu'à la fermeture de l'application : le stockage du téléphone est indisponible." },
      );
    }
    if (needsConsent && !consent) return toast.error("Cochez la case de consentement pour enregistrer vos informations.");

    const done: SaveStatus = { tone: "success", text: "Profil enregistré." };
    const failed = (err: unknown) => {
      reportError(err, "save profile");
      saveDriverInfo(local, user?.uid);
      setStatus({ tone: "warning", text: `Numéro et ville conservés sur ce téléphone. Le reste n'a pas été enregistré. ${humanError(err)}` });
    };
    setSaving(true);
    try {
      const saved = loadDb().then((db) => db.saveProfile(form, needsConsent));
      if ((await settleWithin(saved, navigator.onLine ? 8000 : 1500)) === "done") return setStatus(done);
      setStatus({
        tone: "info",
        text: navigator.onLine
          ? "Conservé sur ce téléphone. Envoi au serveur en cours."
          : "Conservé sur ce téléphone. Sera enregistré au retour du réseau.",
      });
      saved.then(() => setStatus(done), failed);
    } catch (err) {
      failed(err);
    } finally {
      setSaving(false);
    }
  };

  const set = (k: keyof ProfileDraft) => (value: string) => {
    setDraft((d) => ({ ...d, [k]: value }));
    setStatus(null);
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <p className="text-sm text-ink-500">Ces informations sont envoyées à l'avocat uniquement si vous déclenchez un SOS.</p>
      <div className="grid gap-4 sm:grid-cols-2">
        {configured && (
          <Input label="Nom" autoComplete="name" value={form.nom} onChange={(e) => set("nom")(e.target.value)} placeholder="Christian M." maxLength={80} />
        )}
        <Input
          label="Téléphone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          value={form.telephone}
          onChange={(e) => set("telephone")(e.target.value)}
          placeholder="6 99 00 00 00"
          error={errors.telephone}
          hint="Pour que l'avocat vous rappelle"
        />
        {configured && (
          <Input
            label="Plaque d'immatriculation"
            value={form.plaque}
            onChange={(e) => set("plaque")(e.target.value)}
            placeholder="LT 123 AB"
            maxLength={16}
            className="uppercase"
          />
        )}
        <VilleSelect label="Ville (facultatif)" value={form.ville} onChange={set("ville")} error={errors.ville} />
      </div>
      {needsConsent && (
        <label className="flex cursor-pointer items-start gap-3 rounded-2xl bg-ink-50 p-4 text-sm text-ink-700">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 h-5 w-5 accent-brand-600" />
          <span>
            J'accepte que JASAMTECH conserve ces informations pour me mettre en relation avec un avocat, conformément à la loi n° 2024/017 sur la
            protection des données personnelles. Je peux supprimer mon compte à tout moment.
          </span>
        </label>
      )}
      <Button type="submit" loading={saving}>
        Enregistrer
      </Button>
      {status && <Alert tone={status.tone}>{status.text}</Alert>}
    </form>
  );
}

function LawyerSection() {
  const { user, hasAccount, role } = useAuth();
  const toast = useToast();
  const [lawyer, setLawyer] = useState<LawyerProfile | null | undefined>(undefined);
  const [form, setForm] = useState({ nom: "", telephone: "", ville: "Douala", barreau: "" });
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!user || !hasAccount) return setLawyer(null);
    let off: (() => void) | undefined;
    let cancelled = false;
    loadDb().then((db) => {
      if (!cancelled) off = db.watchLawyer(user.uid, setLawyer, () => setLawyer(null));
    });
    return () => {
      cancelled = true;
      off?.();
    };
  }, [user, hasAccount]);

  const linkCls =
    "inline-flex min-h-11 items-center gap-2 rounded-lg text-left text-sm font-semibold text-ink-600 underline underline-offset-4 hover:text-ink-900";
  const linkContent = (
    <>
      <Scale className="h-4 w-4 shrink-0" aria-hidden />
      Vous êtes avocat ? Rejoindre le réseau
    </>
  );

  if (!hasAccount) {
    return (
      <Link to="/connexion?next=/profil" className={linkCls}>
        {linkContent}
      </Link>
    );
  }
  if (lawyer === undefined) return null;

  const apply = async (e: FormEvent) => {
    e.preventDefault();
    if (!form.nom.trim() || !form.barreau.trim()) return toast.error("Nom et numéro d'inscription au barreau sont obligatoires.");
    if (!form.telephone.trim() || !isValidPhone(form.telephone)) return toast.error("Numéro de téléphone invalide.");
    setSaving(true);
    try {
      const db = await loadDb();
      await db.applyAsLawyer(form);
      toast.success("Demande envoyée. Un administrateur va la vérifier.");
      setOpen(false);
    } catch (err) {
      toast.error(humanError(err));
    } finally {
      setSaving(false);
    }
  };

  const linkTelegram = async () => {
    if (!user || !TELEGRAM_BOT) return;
    try {
      const code = lawyer?.telegramLinkCode ?? randomId(24);
      if (!lawyer?.telegramLinkCode) {
        const db = await loadDb();
        await db.updateLawyer(user.uid, { telegramLinkCode: code });
      }
      window.open(`https://t.me/${TELEGRAM_BOT}?start=${code}`, "_blank", "noopener");
    } catch (err) {
      toast.error(humanError(err));
    }
  };

  if (!lawyer) {
    return (
      <>
        <button type="button" className={linkCls} onClick={() => setOpen(true)}>
          {linkContent}
        </button>
        <Modal
          open={open}
          onClose={() => setOpen(false)}
          title="Devenir avocat partenaire"
          footer={
            <Button type="submit" form="lawyer-form" block size="lg" loading={saving}>
              Envoyer la demande
            </Button>
          }
        >
          <form id="lawyer-form" onSubmit={apply} className="space-y-4">
            <Input label="Nom complet" value={form.nom} onChange={(e) => setForm({ ...form, nom: e.target.value })} placeholder="Maître …" />
            <Input
              label="N° d'inscription au barreau"
              value={form.barreau}
              onChange={(e) => setForm({ ...form, barreau: e.target.value })}
              hint="Vérifié par l'équipe JASAMTECH avant activation."
            />
            <Input label="Téléphone" type="tel" value={form.telephone} onChange={(e) => setForm({ ...form, telephone: e.target.value })} />
            <Select label="Ville d'exercice" value={form.ville} onChange={(e) => setForm({ ...form, ville: e.target.value })}>
              {CITIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </Select>
          </form>
        </Modal>
      </>
    );
  }

  return (
    <Section title="Espace avocat" icon={<Scale className="h-5 w-5" />}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-ink-900">{lawyer.nom}</span>
          {lawyer.verifie ? (
            <Badge tone="success">
              <BadgeCheck className="h-3.5 w-3.5" /> Vérifié
            </Badge>
          ) : (
            <Badge tone="warning">
              <Clock className="h-3.5 w-3.5" /> En attente de validation
            </Badge>
          )}
          <Badge>{lawyer.ville}</Badge>
        </div>
        {lawyer.verifie && role !== "lawyer" && role !== "admin" && (
          <Alert tone="info">Votre compte vient d'être validé. Les droits se mettent à jour…</Alert>
        )}
        {lawyer.verifie && (
          <>
            <div className="rounded-2xl bg-ink-50 p-4">
              <p className="flex items-center gap-2 font-semibold text-ink-900">
                <Send className="h-4 w-4 text-sky-600" /> Alertes Telegram
              </p>
              {lawyer.telegramChatId ? (
                <p className="mt-1 text-sm text-brand-700">Telegram est relié : vous recevez les SOS de {lawyer.ville}.</p>
              ) : TELEGRAM_BOT ? (
                <>
                  <p className="mt-1 text-sm text-ink-600">Reliez Telegram pour recevoir les SOS instantanément, même app fermée.</p>
                  <Button size="sm" className="mt-3" variant="outline" onClick={linkTelegram}>
                    Relier Telegram
                  </Button>
                </>
              ) : (
                <p className="mt-1 text-sm text-ink-500">Bot Telegram non configuré.</p>
              )}
            </div>
            <Link to="/avocat">
              <Button icon={<Scale className="h-4 w-4" />}>Ouvrir l'espace avocat</Button>
            </Link>
          </>
        )}
      </div>
    </Section>
  );
}

function AdminClaim() {
  const toast = useToast();
  const { session } = useAuth();
  const [loading, setLoading] = useState(false);
  const claim = async () => {
    setLoading(true);
    try {
      const db = await loadDb();
      await db.claimAdmin();
      await (await session()).refreshClaims();
      toast.success("Accès administrateur activé.");
    } catch (err) {
      toast.error(humanError(err));
    } finally {
      setLoading(false);
    }
  };
  return (
    <Section title="Accès administrateur" icon={<ShieldCheck className="h-5 w-5" />}>
      <p className="mb-4 text-sm text-ink-600">Réservé aux adresses e-mail déclarées dans la configuration du serveur (ADMIN_EMAILS).</p>
      <Button variant="outline" loading={loading} onClick={claim}>
        Activer l'accès admin
      </Button>
    </Section>
  );
}

export default function Profile() {
  const { configured, ready, user, hasAccount, role, session } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const { hash } = useLocation();
  const install = useInstall();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const logout = async () => {
    try {
      await (await session()).signOut();
      toast.info("Vous êtes déconnecté.");
      navigate("/");
    } catch (err) {
      toast.error(humanError(err));
    }
  };

  const deleteAccount = async () => {
    setDeleting(true);
    try {
      const db = await loadDb();
      await db.deleteMyAccount();
      await (await session()).signOut().catch(() => undefined);
      toast.success("Votre compte et vos données personnelles ont été supprimés.");
      navigate("/");
    } catch (err) {
      toast.error(humanError(err));
    } finally {
      setDeleting(false);
      setConfirmDelete(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <PageHeader title="Profil" subtitle="Vos informations, votre micro et votre compte." />

      {!configured && (
        <Alert tone="warning" icon={<ServerOff className="h-5 w-5" />}>
          Le serveur n'est pas configuré : seules la recherche et l'enregistrement local fonctionnent.
        </Alert>
      )}

      <Section title="Mes informations" icon={<Smartphone className="h-5 w-5" />} delay={40}>
        <ProfileForm />
      </Section>

      <Section title="Micro" icon={<Mic className="h-5 w-5" />} delay={80}>
        <MicTest />
      </Section>

      {!install.installed && (
        <Card className="flex animate-fade-up items-center justify-between gap-3 p-5" style={{ animationDelay: "100ms" }}>
          <div>
            <p className="font-bold text-ink-900">Installer l'application</p>
            <p className="text-sm text-ink-500">Accès en un geste, fonctionne sans réseau.</p>
          </div>
          {install.canPrompt ? (
            <Button variant="brand" onClick={() => void install.prompt()}>
              Installer
            </Button>
          ) : (
            <Link to="/installer">
              <Button variant="outline">Voir comment</Button>
            </Link>
          )}
        </Card>
      )}

      {configured && (
        <Section title="Compte" icon={<UserRound className="h-5 w-5" />} delay={120}>
          {!ready ? (
            <Skeleton className="h-12" />
          ) : hasAccount ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-semibold text-ink-900">{user?.email}</p>
                <p className="text-sm text-ink-500">
                  {role === "admin" ? "Administrateur" : role === "lawyer" ? "Avocat partenaire" : "Conducteur"}
                </p>
              </div>
              <Button variant="outline" size="sm" icon={<LogOut className="h-4 w-4" />} onClick={logout}>
                Déconnexion
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-ink-600">
                Le compte est facultatif. Il permet de retrouver vos SOS sur un autre téléphone{user ? " (vos SOS actuels y seront rattachés)" : ""}.
              </p>
              <Link to="/connexion?next=/profil">
                <Button icon={<Mail className="h-4 w-4" />}>Se connecter par e-mail</Button>
              </Link>
            </div>
          )}
        </Section>
      )}

      {configured && <LawyerSection />}

      {configured && hasAccount && role !== "admin" && hash === "#admin" && <AdminClaim />}

      {configured && user && (
        <div className="pt-4">
          <Button variant="ghost" className="text-sos-700 hover:bg-sos-50" icon={<Trash2 className="h-4 w-4" />} onClick={() => setConfirmDelete(true)}>
            Supprimer mon compte et mes données
          </Button>
        </div>
      )}

      <Modal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title="Supprimer votre compte ?"
        footer={
          <>
            <Button variant="outline" block onClick={() => setConfirmDelete(false)}>
              Annuler
            </Button>
            <Button variant="danger" block loading={deleting} onClick={deleteAccount}>
              Supprimer
            </Button>
          </>
        }
      >
        <p className="text-ink-600">
          Votre profil, votre nom et votre téléphone seront effacés. Les enregistrements des SOS déjà envoyés sont conservés comme preuve, mais
          détachés de votre identité. Cette action est définitive.
        </p>
      </Modal>
    </div>
  );
}
