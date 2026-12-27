import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AlertCircle, AlertTriangle, Mic, Download, X, ShieldCheck, ArrowRight } from "lucide-react";
import { InfractionSearch } from "@/components/Search";
import { Alert, Button, Card, cx } from "@/components/ui";
import { controlBarStatus } from "@/components/ControlBar";
import { PrepCard, markMicReady, usePrep } from "@/components/PrepCard";
import { micErrorMessage } from "@/components/MicTest";
import { useAuthority } from "@/legal/useAuthority";
import { startVigilance, useVigilance, type RecoveredControl } from "@/sos/vigilance";
import { reportError } from "@/lib/errors";
import { formatDuration, useInstall } from "@/lib/hooks";
import { formatClock } from "@/components/ControlBar";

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
      <Download className="h-5 w-5 shrink-0 text-brand-700" aria-hidden />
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
      <button onClick={dismiss} className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-ink-500 hover:bg-ink-100" aria-label="Masquer">
        <X className="h-4 w-4" />
      </button>
    </Card>
  );
}

/** Remplace la carte de démarrage : rien n'enregistre, la reprise se décide sur l'écran de contrôle. */
function RecoveredCard({ recovered }: { recovered: RecoveredControl }) {
  const { durationMs, lastSoundAt, sosId } = recovered;
  return (
    <Card className="animate-fade-up space-y-3 p-4 text-amber-900 sm:p-6">
      <h2 className="flex items-center gap-2 text-lg font-extrabold">
        <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden />
        Enregistrement interrompu
      </h2>
      <p className="text-sm">
        {durationMs >= 1000 && <>Audio récupéré : {formatDuration(durationMs)}. </>}
        {lastSoundAt !== null && <>Dernier son à {formatClock(lastSoundAt)}. </>}
        {sosId ? "SOS déjà déclenché. " : ""}Rien n'est capté depuis.
      </p>
      <Link
        to="/vigilance"
        className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-ink-900 px-4 text-[15px] font-semibold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2"
      >
        Voir <ArrowRight className="h-4 w-4" aria-hidden />
      </Link>
    </Card>
  );
}

export default function Home() {
  const navigate = useNavigate();
  const v = useVigilance();
  const prep = usePrep();
  const [authority, setAuthority] = useAuthority();
  // Erreur de démarrage que le test du micro a ensuite levée.
  const [solved, setSolved] = useState<unknown>(null);
  const idle = v.phase === "idle";
  const starting = v.phase === "starting";
  const active = !idle && !starting && !v.recovered;
  const micError = idle && v.error && v.error !== solved ? micErrorMessage(v.error) : null;

  const start = async () => {
    if (active) return navigate("/vigilance");
    try {
      await startVigilance(authority);
      markMicReady();
      navigator.vibrate?.(50);
      navigate("/vigilance");
    } catch (err) {
      reportError(err, "start control"); // affiché à partir de v.error, jusqu'au prochain essai
    }
  };

  return (
    <div className="space-y-4 sm:space-y-8">
      <h1 className="animate-fade-up text-2xl font-extrabold leading-tight tracking-tight text-ink-900 sm:text-4xl">
        Contrôlé ? Restez calme, <span className="text-brand-700">la loi est avec vous.</span>
      </h1>

      <div className="grid gap-4 lg:grid-cols-[1fr_1.1fr] lg:items-start lg:gap-8">
        <div className={cx("space-y-3 lg:sticky", controlBarStatus(v, null) ? "lg:top-36" : "lg:top-24")}>
          {v.recovered ? (
            <RecoveredCard recovered={v.recovered} />
          ) : (
            <button
              onClick={start}
              disabled={starting}
              className={cx(
                "group w-full rounded-3xl p-4 text-left text-white shadow-lift transition-transform duration-150 active:scale-[.98] sm:p-7",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2",
                active ? "bg-sos-700" : "bg-ink-900",
              )}
            >
              <span className="flex items-center gap-3">
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white/10">
                  <Mic className="h-6 w-6" aria-hidden />
                </span>
                <span className="min-w-0">
                  <span className="block text-xl font-extrabold tracking-tight sm:text-2xl">
                    {starting ? "Démarrage…" : active ? "Contrôle en cours" : "Début de contrôle"}
                  </span>
                  <span className={cx("mt-1 block text-sm", active ? "text-white" : "text-white/70")}>
                    {active ? "Revenir à l'écran de contrôle" : "Enregistre les 5 dernières minutes, écran allumé"}
                  </span>
                </span>
                <ArrowRight className="ml-auto h-5 w-5 shrink-0 text-white/70" aria-hidden />
              </span>
            </button>
          )}

          {micError && (
            <Alert tone="danger" icon={<AlertCircle className="h-5 w-5" aria-hidden />}>
              <p>{micError}</p>
              <Button size="sm" variant="outline" className="mt-2" onClick={start}>
                Réessayer
              </Button>
            </Alert>
          )}

          <p className="flex items-start gap-2 px-1 text-sm text-ink-500">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" aria-hidden />
            Sans SOS, aucun enregistrement ne quitte votre téléphone. Il est effacé à la fin du contrôle.
          </p>

          {/* Jamais de proposition pendant un contrôle : démonter la carte ferme aussi sa feuille. */}
          {idle && (
            <>
              <PrepCard prep={prep} onMicReady={() => setSolved(v.error)} />
              {!prep.checking && prep.items.length === 0 && <InstallBanner />}
            </>
          )}
        </div>

        <section aria-labelledby="search-title" className="animate-fade-up">
          <h2 id="search-title" className="mb-3 text-lg font-bold text-ink-900">
            Vérifier une infraction
          </h2>
          <InfractionSearch authority={authority} onAuthorityChange={setAuthority} />
        </section>
      </div>
    </div>
  );
}
