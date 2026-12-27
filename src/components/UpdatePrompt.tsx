import { useEffect, useState } from "react";
import { useRegisterSW } from "virtual:pwa-register/react";
import { RefreshCw } from "lucide-react";
import { Button, cx } from "./ui";
import { controlBarStatus } from "./ControlBar";
import { hasControlLock, useVigilance } from "@/sos/vigilance";

const LOCK_CHECK_MS = 3_000;

/**
 * Recharger ne doit ni interrompre un contrôle (ici ou dans un autre onglet), ni perdre de l'audio.
 * Un contrôle interrompu (`recovered`) est sur le téléphone : il sera retrouvé après le rechargement,
 * sauf si la sauvegarde est indisponible (`protection` « off »).
 */
export function canOfferUpdate(v: { phase: string; protection?: string }, lockHeld: boolean): boolean {
  return (v.phase === "idle" || v.phase === "recovered") && v.protection !== "off" && !lockHeld;
}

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

  // `null` : pas encore vérifié, rien n'est proposé.
  const [lockHeld, setLockHeld] = useState<boolean | null>(null);
  useEffect(() => {
    if (!needRefresh) return;
    let alive = true;
    const check = () => void hasControlLock().then((held) => alive && setLockHeld(held));
    check();
    const timer = setInterval(check, LOCK_CHECK_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [needRefresh]);

  // Vérifié de nouveau à l'appui : un contrôle a pu démarrer ailleurs depuis.
  const update = async () => {
    if (await hasControlLock()) return setLockHeld(true);
    await updateServiceWorker(true);
  };

  if (!needRefresh || lockHeld === null || !canOfferUpdate(v, lockHeld)) return null;
  // Au-dessus de la barre de contrôle mobile quand elle est là.
  const raised = controlBarStatus(v, null) !== null;
  return (
    <div
      role="status"
      className={cx(
        "fixed inset-x-3 z-40 mx-auto flex max-w-md animate-fade-up flex-col gap-2 rounded-2xl bg-ink-900 p-3 pl-4 text-white shadow-lift sm:flex-row sm:items-center sm:gap-3 md:bottom-6",
        raised ? "bottom-[calc(132px+env(safe-area-inset-bottom))]" : "bottom-[calc(84px+env(safe-area-inset-bottom))]",
      )}
    >
      <div className="flex flex-1 items-center gap-3">
        <RefreshCw className="h-5 w-5 shrink-0 text-brand-400" aria-hidden />
        <p className="text-sm font-medium">Une nouvelle version est disponible.</p>
      </div>
      <div className="flex justify-end gap-2">
        <Button dark variant="ghost" className="text-white/70 hover:bg-white/10" onClick={() => setNeedRefresh(false)}>
          Plus tard
        </Button>
        <Button dark variant="brand" onClick={() => void update()}>
          Mettre à jour
        </Button>
      </div>
    </div>
  );
}
