import { useEffect, useState, type FormEvent } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { Mail, MailCheck, ServerOff } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { Alert, Button, Card, EmptyState, Input } from "@/components/ui";
import { humanError, reportError } from "@/lib/errors";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export default function Login() {
  const { configured, hasAccount, session } = useAuth();
  const [waiting, setWaiting] = useState(false);
  const [params] = useSearchParams();
  const next = params.get("next") || "/profil";
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    try {
      sessionStorage.setItem("jasam.next", next);
    } catch {
      /* ignore */
    }
  }, [next]);

  // Un changement de compte pendant un envoi laisserait l'audio bloqué sur le téléphone.
  useEffect(() => {
    if (!configured) return;
    let alive = true;
    session()
      .then((s) => s.unsentData())
      .then((u) => alive && setWaiting(u.segments + u.phones > 0))
      .catch((e) => reportError(e, "unsent data"));
    return () => {
      alive = false;
    };
  }, [configured, session]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  if (!configured) return <EmptyState icon={<ServerOff className="h-6 w-6" />} title="Serveur non configuré" />;
  if (hasAccount) return <Navigate to={next} replace />;

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    const value = email.trim().toLowerCase();
    if (!EMAIL_RE.test(value)) return setError("Entrez une adresse e-mail valide.");
    setError(null);
    setLoading(true);
    try {
      const s = await session();
      await s.sendLoginLink(value);
      setSentTo(value);
      setCooldown(60);
    } catch (err) {
      setError(humanError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-md pt-4 sm:pt-10">
      {sentTo ? (
        <Card className="animate-scale-in p-6 text-center sm:p-8">
          <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-brand-50 text-brand-600">
            <MailCheck className="h-7 w-7" />
          </div>
          <h1 className="text-2xl font-extrabold text-ink-900">Vérifiez vos e-mails</h1>
          <p className="mt-2 text-ink-600">
            Un lien de connexion a été envoyé à <strong className="text-ink-900">{sentTo}</strong>. Ouvrez-le sur ce téléphone.
          </p>
          <p className="mt-2 text-sm text-ink-500">Pensez à regarder dans les spams.</p>
          <div className="mt-6 space-y-2">
            <Button variant="outline" block disabled={cooldown > 0} loading={loading} onClick={() => void send()}>
              {cooldown > 0 ? `Renvoyer (${cooldown}s)` : "Renvoyer le lien"}
            </Button>
            <Button variant="ghost" block onClick={() => setSentTo(null)}>
              Changer d'adresse
            </Button>
          </div>
        </Card>
      ) : (
        <Card className="animate-fade-up p-6 sm:p-8">
          <div className="mb-5 grid h-12 w-12 place-items-center rounded-2xl bg-ink-900 text-white">
            <Mail className="h-6 w-6" />
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight text-ink-900">Connexion</h1>
          <p className="mt-1 text-ink-500">Sans mot de passe : on vous envoie un lien par e-mail.</p>
          {waiting && (
            <Alert tone="warning" className="mt-4">
              Des envois de votre SOS sont encore en attente sur ce téléphone. Si cette adresse a déjà un compte, vous changerez de compte et
              ils pourraient ne plus partir. Attendez la fin de l'envoi.
            </Alert>
          )}
          <form onSubmit={send} className="mt-6 space-y-4" noValidate>
            <Input
              label="Adresse e-mail"
              type="email"
              inputMode="email"
              autoComplete="email"
              placeholder="vous@exemple.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              error={error}
              autoFocus
            />
            <Button type="submit" size="lg" block loading={loading}>
              Recevoir le lien
            </Button>
          </form>
          <p className="mt-5 text-center text-sm text-ink-500">
            Le compte n'est pas obligatoire pour vérifier une infraction.{" "}
            <Link to="/" className="font-semibold text-ink-900 underline underline-offset-2">
              Retour
            </Link>
          </p>
        </Card>
      )}
    </div>
  );
}
