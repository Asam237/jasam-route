import { useRegisterSW } from "virtual:pwa-register/react";
import { RefreshCw } from "lucide-react";
import { Button } from "./ui";
import { useVigilance } from "@/sos/vigilance";

/** Nouvelle version disponible : on propose de recharger, jamais pendant un contrôle. */
export function UpdatePrompt() {
  const v = useVigilance();
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, reg) {
      if (reg) setInterval(() => void reg.update(), 60 * 60 * 1000);
    },
  });

  if (!needRefresh || v.phase !== "idle") return null;
  return (
    <div
      role="status"
      className="fixed inset-x-3 bottom-[calc(84px+env(safe-area-inset-bottom))] z-40 mx-auto flex max-w-md animate-fade-up flex-col gap-2 rounded-2xl bg-ink-900 p-3 pl-4 text-white shadow-lift sm:flex-row sm:items-center sm:gap-3 md:bottom-6"
    >
      <div className="flex flex-1 items-center gap-3">
        <RefreshCw className="h-5 w-5 shrink-0 text-brand-400" aria-hidden />
        <p className="text-sm font-medium">Une nouvelle version est disponible.</p>
      </div>
      <div className="flex justify-end gap-2">
        <Button dark variant="ghost" className="text-white/70 hover:bg-white/10" onClick={() => setNeedRefresh(false)}>
          Plus tard
        </Button>
        <Button dark variant="brand" onClick={() => void updateServiceWorker(true)}>
          Mettre à jour
        </Button>
      </div>
    </div>
  );
}
