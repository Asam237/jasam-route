import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Mic, Search, Siren, Download, X, ShieldCheck, ArrowRight } from "lucide-react";
import { InfractionSearch } from "@/components/Search";
import { Button, Card, cx } from "@/components/ui";
import { useToast } from "@/components/toast";
import { useAuthority } from "@/legal/useAuthority";
import { startVigilance, useVigilance } from "@/sos/vigilance";
import { humanError } from "@/lib/errors";
import { useInstall } from "@/lib/hooks";
import { useAuth } from "@/lib/auth";
import { isRecordingSupported } from "@/audio/recorder";

function InstallBanner() {
  const install = useInstall();
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem("jasam.installDismissed") === "1";
    } catch {
      return false;
    }
  });
  if (install.installed || hidden || (!install.canPrompt && !install.ios)) return null;

  const dismiss = () => {
    setHidden(true);
    try {
      localStorage.setItem("jasam.installDismissed", "1");
    } catch {
      /* ignore */
    }
  };

  return (
    <Card className="flex animate-fade-up items-center gap-3 p-3 pl-4">
      <Download className="h-5 w-5 shrink-0 text-brand-600" />
      <p className="flex-1 text-sm font-medium text-ink-700">Installez l'app sur votre écran d'accueil : elle marche sans réseau.</p>
      {install.canPrompt ? (
        <Button size="sm" variant="brand" onClick={() => void install.prompt()}>
          Installer
        </Button>
      ) : (
        <Link to="/installer">
          <Button size="sm" variant="brand">
            Comment ?
          </Button>
        </Link>
      )}
      <button onClick={dismiss} className="rounded-full p-1.5 text-ink-400 hover:bg-ink-100" aria-label="Masquer">
        <X className="h-4 w-4" />
      </button>
    </Card>
  );
}

export default function Home() {
  const navigate = useNavigate();
  const toast = useToast();
  const v = useVigilance();
  const { profile } = useAuth();
  const [authority, setAuthority] = useAuthority();
  const [starting, setStarting] = useState(false);
  const active = v.phase !== "idle";

  const start = async () => {
    if (active) return navigate("/vigilance");
    if (!isRecordingSupported()) {
      toast.error("Ce navigateur ne permet pas d'enregistrer. Utilisez Chrome (Android) ou Safari (iPhone).");
      return;
    }
    setStarting(true);
    try {
      await startVigilance(authority);
      navigator.vibrate?.(50);
      navigate("/vigilance");
    } catch (err) {
      toast.error(humanError(err));
    } finally {
      setStarting(false);
    }
  };

  const firstName = profile?.nom?.split(" ")[0];

  return (
    <div className="space-y-8">
      <section className="animate-fade-up">
        <p className="text-ink-500">{firstName ? `Bonjour ${firstName},` : "Bonjour,"}</p>
        <h1 className="mt-0.5 text-[28px] font-extrabold leading-tight tracking-tight text-ink-900 sm:text-4xl">
          Contrôlé ? Restez calme,
          <br className="sm:hidden" /> <span className="text-brand-600">la loi est avec vous.</span>
        </h1>
      </section>

      <div className="grid gap-8 lg:grid-cols-[1fr_1.1fr] lg:items-start">
        <div className="space-y-4 lg:sticky lg:top-24">
          <button
            onClick={start}
            disabled={starting}
            className={cx(
              "group relative w-full overflow-hidden rounded-3xl p-6 text-left text-white shadow-lift transition-transform duration-200 active:scale-[.985] sm:p-7",
              active ? "bg-sos-600" : "bg-ink-900",
            )}
          >
            <div className="pointer-events-none absolute -right-10 -top-10 h-44 w-44 rounded-full bg-brand-500/20 blur-2xl transition-transform duration-500 group-hover:scale-125" />
            <div className="relative flex items-center gap-5">
              <span className="relative grid h-16 w-16 shrink-0 place-items-center rounded-2xl bg-white/10">
                {active && <span className="absolute inset-0 animate-pulse-ring rounded-2xl bg-white/30" />}
                <Mic className="h-8 w-8" />
              </span>
              <span className="min-w-0">
                <span className="block text-2xl font-extrabold tracking-tight">
                  {starting ? "Démarrage…" : active ? "Contrôle en cours" : "Début de contrôle"}
                </span>
                <span className="mt-1 block text-[15px] text-white/70">
                  {active ? "Revenir à l'écran de contrôle" : "Enregistre les 5 dernières minutes, écran allumé"}
                </span>
              </span>
              <ArrowRight className="ml-auto h-6 w-6 shrink-0 text-white/50 transition-transform group-hover:translate-x-1" />
            </div>
          </button>

          <InstallBanner />

          <div className="grid grid-cols-3 gap-2.5">
            {[
              { icon: Search, t: "Vérifier", d: "l'amende officielle" },
              { icon: Mic, t: "Enregistrer", d: "le contrôle" },
              { icon: Siren, t: "Alerter", d: "un avocat" },
            ].map((f, i) => (
              <div
                key={f.t}
                className="animate-fade-up rounded-2xl border border-ink-100 bg-white p-3 text-center shadow-card sm:p-4"
                style={{ animationDelay: `${80 + i * 50}ms` }}
              >
                <f.icon className="mx-auto h-5 w-5 text-brand-600" />
                <p className="mt-1.5 text-sm font-bold text-ink-900">{f.t}</p>
                <p className="text-xs text-ink-500">{f.d}</p>
              </div>
            ))}
          </div>

          <p className="flex items-start gap-2 px-1 text-sm text-ink-500">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
            Sans SOS, aucun enregistrement ne quitte votre téléphone. Il est effacé à la fin du contrôle.
          </p>
        </div>

        <section aria-labelledby="search-title" className="animate-fade-up" style={{ animationDelay: "60ms" }}>
          <h2 id="search-title" className="mb-3 text-lg font-bold text-ink-900">
            Vérifier une infraction
          </h2>
          <InfractionSearch authority={authority} onAuthorityChange={setAuthority} />
        </section>
      </div>
    </div>
  );
}
