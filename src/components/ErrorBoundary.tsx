import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import { reportError } from "@/lib/errors";
import { useVigilance } from "@/sos/vigilance";
import { isControlRunning } from "./ControlBar";

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    reportError(error, info.componentStack ?? "render");
  }

  render() {
    if (!this.state.error) return this.props.children;
    return <ErrorFallback error={this.state.error} onResume={() => this.setState({ error: null })} />;
  }
}

/** Pendant un contrôle, l'enregistrement vit hors de React : on revient à l'écran sans recharger la page. */
export function ErrorFallback({ error, onResume }: { error: Error; onResume: () => void }) {
  const v = useVigilance();
  const running = isControlRunning(v.phase, v.recovered);
  const chunkError = /Loading chunk|dynamically imported module|Importing a module script failed/i.test(error.message);

  const resume = () => {
    // Si l'écran de contrôle est lui-même en cause, revenir par l'accueil évite de retomber sur l'erreur.
    const target = chunkError || window.location.pathname === "/vigilance" ? "/" : "/vigilance";
    window.history.replaceState(null, "", target);
    onResume();
  };
  const reload = () => window.location.assign("/");
  const primary = "mt-6 min-h-12 rounded-xl bg-ink-900 px-6 py-2 font-semibold text-white transition hover:bg-ink-800";

  return (
    <div className="grid min-h-dvh place-items-center bg-ink-50 p-6">
      <div className="max-w-sm text-center">
        <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-sos-50 text-sos-600">
          <AlertTriangle className="h-7 w-7" aria-hidden />
        </div>
        <h1 className="text-xl font-bold text-ink-900">
          {chunkError ? "Cette page n'est pas encore disponible hors ligne" : "Quelque chose s'est mal passé"}
        </h1>
        {running ? (
          <>
            <p role="alert" className="mt-2 rounded-2xl bg-amber-50 p-3 text-amber-900">
              Un contrôle est en cours. Recharger l'application interrompra l'enregistrement.
            </p>
            <button onClick={resume} className={primary}>
              Continuer sans recharger
            </button>
            <button onClick={reload} className="mx-auto mt-3 block min-h-11 px-3 text-sm font-semibold text-ink-600 underline underline-offset-4">
              Recharger et interrompre l'enregistrement
            </button>
          </>
        ) : (
          <>
            <p className="mt-2 text-ink-500">
              {chunkError
                ? "Reconnectez-vous à internet une fois pour la télécharger."
                : "L'erreur a été enregistrée. Rechargez l'application pour continuer."}
            </p>
            <button onClick={reload} className={primary}>
              Revenir à l'accueil
            </button>
          </>
        )}
      </div>
    </div>
  );
}
