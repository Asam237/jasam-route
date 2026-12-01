import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AlertTriangle } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { Button, Card, EmptyState, Input, Spinner } from "@/components/ui";
import { humanError } from "@/lib/errors";
import { useToast } from "@/components/toast";

export default function FinishLogin() {
  const { session, configured } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [needEmail, setNeedEmail] = useState(false);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ran = useRef(false);

  const finish = async (address: string) => {
    setBusy(true);
    setError(null);
    try {
      const s = await session();
      await s.completeLogin(window.location.href, address);
      let next = "/profil";
      try {
        next = sessionStorage.getItem("jasam.next") || next;
        sessionStorage.removeItem("jasam.next");
      } catch {
        /* ignore */
      }
      toast.success("Vous êtes connecté.");
      navigate(next, { replace: true });
    } catch (err) {
      setError(humanError(err));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (ran.current || !configured) return;
    ran.current = true;
    (async () => {
      const s = await session();
      if (!s.isLoginLink(window.location.href)) {
        setError("Ce lien de connexion n'est pas valide.");
        return;
      }
      const remembered = s.rememberedEmail();
      if (remembered) await finish(remembered);
      else setNeedEmail(true);
    })().catch((e) => setError(humanError(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [configured]);

  if (error && !needEmail) {
    return (
      <EmptyState
        icon={<AlertTriangle className="h-6 w-6" />}
        title="Connexion impossible"
        action={
          <Link to="/connexion">
            <Button>Demander un nouveau lien</Button>
          </Link>
        }
      >
        {error}
      </EmptyState>
    );
  }

  if (needEmail) {
    const submit = (e: FormEvent) => {
      e.preventDefault();
      void finish(email.trim().toLowerCase());
    };
    return (
      <Card className="mx-auto mt-6 max-w-md animate-fade-up p-6 sm:p-8">
        <h1 className="text-xl font-extrabold text-ink-900">Confirmez votre e-mail</h1>
        <p className="mt-1 text-ink-500">Vous avez ouvert le lien sur un autre appareil. Par sécurité, retapez votre adresse.</p>
        <form onSubmit={submit} className="mt-5 space-y-4">
          <Input label="Adresse e-mail" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} error={error} autoFocus />
          <Button type="submit" block size="lg" loading={busy}>
            Se connecter
          </Button>
        </form>
      </Card>
    );
  }

  return (
    <div className="grid min-h-[50vh] place-items-center text-center">
      <div>
        <Spinner className="mx-auto h-8 w-8" />
        <p className="mt-3 text-ink-500">Connexion en cours…</p>
      </div>
    </div>
  );
}
