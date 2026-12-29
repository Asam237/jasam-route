import { useEffect, useState, type FormEvent } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { ExternalLink, Send, ServerOff } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { telegramBot } from "@/lib/config";
import { Alert, Button, Card, EmptyState, Input } from "@/components/ui";
import { useToast } from "@/components/toast";
import { humanError, reportError } from "@/lib/errors";

/** Longueur du code donné par le bot, hors tiret. */
const CODE_LENGTH = 8;

/** Page interne seulement : un lien piégé ne doit pas envoyer vers un autre site. */
export const safeNext = (next: string | null): string => (next && /^\/(?![/\\])[^\\\s]*$/.test(next) ? next : "/profil");

export default function Login() {
  const { configured, hasAccount, session } = useAuth();
  const toast = useToast();
  const [params] = useSearchParams();
  const next = safeNext(params.get("next"));
  const [waiting, setWaiting] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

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

  if (!configured) return <EmptyState icon={<ServerOff className="h-6 w-6" />} title="Serveur non configuré" />;
  if (hasAccount) return <Navigate to={next} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (code.replace(/[^a-z0-9]/gi, "").length !== CODE_LENGTH) return setError(`Entrez les ${CODE_LENGTH} caractères du code.`);
    setError(null);
    setLoading(true);
    try {
      await (await session()).completeLogin(code);
      toast.success("Vous êtes connecté.");
    } catch (err) {
      reportError(err, "login");
      setError(humanError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-md pt-4 sm:pt-10">
      <Card className="animate-fade-up p-6 sm:p-8">
        <div className="mb-5 grid h-12 w-12 place-items-center rounded-2xl bg-ink-900 text-white">
          <Send className="h-6 w-6" aria-hidden />
        </div>
        <h1 className="text-2xl font-extrabold tracking-tight text-ink-900">Connexion</h1>
        <p className="mt-1 text-ink-500">Sans mot de passe : notre bot Telegram vous donne un code.</p>
        {waiting && (
          <Alert tone="warning" className="mt-4">
            Des envois de votre SOS sont encore en attente sur ce téléphone. Si ce Telegram a déjà un compte, vous changerez de compte et ils
            pourraient ne plus partir. Attendez la fin de l'envoi.
          </Alert>
        )}
        <ol className="mt-6 space-y-5">
          <li>
            <p className="mb-2 font-semibold text-ink-900">1. Demandez votre code</p>
            {telegramBot ? (
              <>
                <a
                  href={`https://t.me/${telegramBot}?start=connexion`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand-700 px-4 font-semibold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2"
                >
                  <ExternalLink className="h-4 w-4" aria-hidden />
                  Ouvrir Telegram
                </a>
                <p className="mt-2 text-sm text-ink-500">Appuyez sur « Démarrer », ou écrivez n'importe quel message au bot.</p>
              </>
            ) : (
              <Alert tone="warning">Le bot Telegram n'est pas encore configuré.</Alert>
            )}
          </li>
          <li>
            <form onSubmit={submit} className="space-y-4" noValidate>
              <Input
                label="2. Recopiez le code"
                autoComplete="one-time-code"
                autoCapitalize="characters"
                spellCheck={false}
                placeholder="ABCD-2345"
                maxLength={20}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                error={error}
              />
              <Button type="submit" size="lg" block loading={loading}>
                Se connecter
              </Button>
            </form>
          </li>
        </ol>
        <p className="mt-5 text-center text-sm text-ink-500">
          Le compte n'est pas obligatoire pour vérifier une infraction ni pour envoyer un SOS.{" "}
          <Link to="/" className="font-semibold text-ink-900 underline underline-offset-2">
            Retour
          </Link>
        </p>
      </Card>
    </div>
  );
}
