import { useEffect, useRef, useState } from "react";
import { Siren } from "lucide-react";
import { cancel, HOLD_MS, IDLE_HOLD, isHoldKey, press, progressOf, release, tick, type HoldResult, type HoldSource } from "@/sos/holdToTrigger";
import type { SosView } from "@/sos/sosState";
import { SosState } from "./SosState";
import { cx } from "./ui";

export interface SosDockProps {
  onTrigger: () => void;
  online: boolean;
  /** Le SOS est en cours d'enregistrement sur le téléphone. */
  processing?: boolean;
  /** Le dernier déclenchement a échoué : message persistant. */
  failed?: boolean;
  /** Cause connue de l'échec, affichée à la suite. */
  failedDetail?: string | null;
  /** Clavier virtuel ouvert : 56 px. */
  compact?: boolean;
  /** Dès qu'il existe, l'état du SOS remplace la commande. */
  sos?: SosView | null;
  followTo?: string;
}

/**
 * Commande SOS de l'écran de contrôle : élément du flex (jamais en surimpression).
 * Une seule instance, montée en permanence, pour ne pas perdre un appui au changement de vue.
 */
export function SosDock({ onTrigger, online, processing, failed, failedDetail, compact, sos, followTo }: SosDockProps) {
  const hold = useRef(IDLE_HOLD);
  const frame = useRef<number>();
  const [progress, setProgress] = useState(0);
  const [aborted, setAborted] = useState(false);
  const trigger = useRef(onTrigger);
  trigger.current = onTrigger;
  const hadFocus = useRef(false);
  const stateRef = useRef<HTMLDivElement>(null);

  const apply = (r: HoldResult) => {
    hold.current = r.state;
    if (r.vibrate) navigator.vibrate?.(r.vibrate);
    if (r.aborted) setAborted(true);
    if (r.state.startedAt === null) {
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
      setProgress(0);
    }
    if (r.fire) trigger.current();
  };

  const loop = () => {
    const now = performance.now();
    apply(tick(hold.current, now));
    if (hold.current.startedAt === null) return;
    setProgress(progressOf(hold.current, now));
    frame.current = requestAnimationFrame(loop);
  };

  const begin = (source: HoldSource, repeat = false) => {
    if (processing) return;
    const r = press(hold.current, source, performance.now(), repeat);
    if (r.state === hold.current) return;
    setAborted(false);
    apply(r);
    frame.current = requestAnimationFrame(loop);
  };

  const end = (source: HoldSource) => apply(release(hold.current, source, performance.now()));
  const abort = () => apply(cancel(hold.current));

  // Page masquée : les images s'arrêtent, l'appui ne doit pas aboutir au retour.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") {
        if (frame.current !== undefined) cancelAnimationFrame(frame.current);
        hold.current = IDLE_HOLD;
        setProgress(0);
      }
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
      hold.current = IDLE_HOLD;
    };
  }, []);

  // La commande disparaît : le focus passe à l'état qui la remplace.
  const triggered = !!sos;
  useEffect(() => {
    if (triggered && hadFocus.current) stateRef.current?.focus();
  }, [triggered]);

  const holding = hold.current.startedAt !== null;
  const announcement = sos ? sos.title : processing ? "Enregistrement du SOS…" : holding ? "Maintenez…" : aborted ? "Maintenez 3 secondes pour envoyer" : "";

  return (
    <div
      className="w-full shrink-0 bg-black px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2"
      onFocus={() => (hadFocus.current = true)}
      onBlur={() => (hadFocus.current = false)}
    >
      <div className="mx-auto max-w-xl space-y-2">
        <p className="sr-only" role="status">
          {announcement}
        </p>

        {sos ? (
          <div ref={stateRef} tabIndex={-1} className="rounded-2xl focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400">
            <SosState view={sos} variant="bar" followTo={followTo} announce={false} />
          </div>
        ) : (
          <>
            {failed && !processing && !holding && (
              <p role="alert" className="rounded-xl bg-sos-50 p-3 text-sm font-semibold text-sos-700">
                Le SOS n'a pas été enregistré. Maintenez de nouveau.
                {failedDetail && <span className="mt-1 block font-normal">{failedDetail}</span>}
              </p>
            )}
            {!online && <p className="text-center text-sm text-amber-100">Hors ligne : le SOS partira au retour du réseau</p>}
            {aborted && !holding && !processing && (
              <p className="text-center text-sm text-white/70" aria-hidden>
                Maintenez 3 secondes pour envoyer
              </p>
            )}
            <button
              type="button"
              aria-label={processing ? "Enregistrement du SOS…" : "SOS : maintenir appuyé 3 secondes pour alerter un avocat"}
              aria-disabled={processing || undefined}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.currentTarget.setPointerCapture?.(e.pointerId);
                begin("pointer");
              }}
              onPointerUp={() => end("pointer")}
              onPointerCancel={abort}
              onLostPointerCapture={() => hold.current.source === "pointer" && abort()}
              onBlur={abort}
              onContextMenu={(e) => e.preventDefault()}
              onKeyDown={(e) => {
                if (!isHoldKey(e.key)) return;
                e.preventDefault();
                begin("key", e.repeat);
              }}
              onKeyUp={(e) => {
                if (!isHoldKey(e.key)) return;
                e.preventDefault();
                end("key");
              }}
              className={cx(
                "relative flex w-full touch-none select-none items-center justify-center gap-3 overflow-hidden rounded-3xl bg-sos-700 px-4 py-2 text-white",
                "focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-400 focus-visible:ring-offset-2 focus-visible:ring-offset-black",
                compact ? "min-h-14" : "min-h-[72px] [@media(max-height:480px)]:min-h-14",
              )}
              style={{ WebkitTouchCallout: "none", WebkitUserSelect: "none" }}
            >
              {holding ? (
                <>
                  <span className="text-4xl font-extrabold tabular-nums" aria-hidden>
                    {Math.ceil(((1 - progress) * HOLD_MS) / 1000)}
                  </span>
                  <span className="text-lg font-bold">Maintenez…</span>
                  <span className="absolute inset-x-0 bottom-0 h-2 bg-white/20" aria-hidden>
                    <span className="block h-full bg-white" style={{ width: `${progress * 100}%` }} />
                  </span>
                </>
              ) : (
                <>
                  <Siren className="h-6 w-6 shrink-0" aria-hidden />
                  <span className="text-lg font-extrabold">
                    {processing ? "Enregistrement du SOS…" : compact ? "SOS · 3 s" : "SOS · maintenir 3 secondes"}
                  </span>
                </>
              )}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
