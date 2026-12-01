import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import { reportError } from "@/lib/errors";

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
    const chunkError = /Loading chunk|dynamically imported module|Importing a module script failed/i.test(this.state.error.message);
    return (
      <div className="grid min-h-dvh place-items-center bg-ink-50 p-6">
        <div className="max-w-sm text-center">
          <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-sos-50 text-sos-600">
            <AlertTriangle className="h-7 w-7" />
          </div>
          <h1 className="text-xl font-bold text-ink-900">
            {chunkError ? "Cette page n'est pas encore disponible hors ligne" : "Quelque chose s'est mal passé"}
          </h1>
          <p className="mt-2 text-ink-500">
            {chunkError
              ? "Reconnectez-vous à internet une fois pour la télécharger."
              : "L'erreur a été enregistrée. Rechargez l'application pour continuer."}
          </p>
          <button
            onClick={() => window.location.assign("/")}
            className="mt-6 h-12 rounded-xl bg-ink-900 px-6 font-semibold text-white transition hover:bg-ink-800"
          >
            Revenir à l'accueil
          </button>
        </div>
      </div>
    );
  }
}
