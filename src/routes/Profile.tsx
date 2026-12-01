import { useEffect, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { BadgeCheck, Clock, LogOut, Mail, Mic, Scale, Send, Smartphone, Trash2, UserRound, ServerOff, ShieldCheck } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { Alert, Badge, Button, Card, Input, Modal, PageHeader, Select, Skeleton } from "@/components/ui";
import { MicTest } from "@/components/MicTest";
import { useToast } from "@/components/toast";
import { humanError } from "@/lib/errors";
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

function ProfileForm() {
  const { profile } = useAuth();
  const toast = useToast();
  const [form, setForm] = useState({ nom: "", telephone: "", plaque: "", ville: "Douala" });
  const [consent, setConsent] = useState(false);
  const [saving, setSaving] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const needsConsent = !profile?.consentAt;

  useEffect(() => {
    if (profile)
      setForm({
        nom: profile.nom ?? "",
        telephone: profile.telephone ?? "",
        plaque: profile.plaque ?? "",
        ville: profile.ville ?? "Douala",
      });
  }, [profile]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!isValidPhone(form.telephone)) return setPhoneError("Numéro invalide. Exemple : 6 99 00 00 00");
    setPhoneError(null);
    if (needsConsent && !consent) return toast.error("Cochez la case de consentement pour enregistrer vos informations.");
    setSaving(true);
    try {
      const db = await loadDb();
      await db.saveProfile(form, needsConsent);
      toast.success("Profil enregistré.");
    } catch (err) {
      toast.error(humanError(err));
    } finally {
      setSaving(false);
    }
  };

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="text-sm text-ink-500">Ces informations sont envoyées à l'avocat uniquement si vous déclenchez un SOS.</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Input label="Nom" autoComplete="name" value={form.nom} onChange={set("nom")} placeholder="Christian M." maxLength={80} />
        <Input
          label="Téléphone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          value={form.telephone}
          onChange={set("telephone")}
          placeholder="6 99 00 00 00"
          error={phoneError}
          hint="Pour que l'avocat vous rappelle"
        />
        <Input label="Plaque d'immatriculation" value={form.plaque} onChange={set("plaque")} placeholder="LT 123 AB" maxLength={16} className="uppercase" />
        <Select label="Ville" value={form.ville} onChange={set("ville")}>
          {CITIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </Select>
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
    loadDb().then((db) => {
      off = db.watchLawyer(user.uid, setLawyer, () => setLawyer(null));
    });
    return () => off?.();
  }, [user, hasAccount]);

  if (!hasAccount) {
    return (
      <div className="space-y-3">
        <p className="text-ink-600">Vous êtes avocat ? Rejoignez le réseau pour recevoir les SOS des conducteurs de votre ville.</p>
        <Link to="/connexion?next=/profil">
          <Button variant="outline" icon={<Mail className="h-4 w-4" />}>
            Se connecter pour postuler
          </Button>
        </Link>
      </div>
    );
  }
  if (lawyer === undefined) return <Skeleton className="h-20" />;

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
        <p className="text-ink-600">Vous êtes avocat ? Rejoignez le réseau pour recevoir les SOS des conducteurs de votre ville.</p>
        <Button className="mt-4" variant="outline" icon={<Scale className="h-4 w-4" />} onClick={() => setOpen(true)}>
          Devenir avocat partenaire
        </Button>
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

      {configured && (
        <Section title="Compte" icon={<UserRound className="h-5 w-5" />}>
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

      {configured && (
        <Section title="Mes informations" icon={<Smartphone className="h-5 w-5" />} delay={40}>
          <ProfileForm />
        </Section>
      )}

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
        <Section title="Espace avocat" icon={<Scale className="h-5 w-5" />} delay={120}>
          <LawyerSection />
        </Section>
      )}

      {configured && hasAccount && role !== "admin" && hash === "#admin" && <AdminClaim />}

      {configured && user && (
        <div className="pt-4">
          <Button variant="ghost" className="text-sos-600 hover:bg-sos-50" icon={<Trash2 className="h-4 w-4" />} onClick={() => setConfirmDelete(true)}>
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
