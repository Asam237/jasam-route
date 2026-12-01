import { useCallback, useEffect, useRef, useState } from "react";
import { cx } from "./ui";

const HOLD_MS = 3000;
const R = 54;
const C = 2 * Math.PI * R;

/** Bouton SOS : appui long de 3 s pour éviter les déclenchements accidentels. */
export function SosButton({ onTrigger, disabled, label = "SOS" }: { onTrigger: () => void; disabled?: boolean; label?: string }) {
  const [progress, setProgress] = useState(0);
  const start = useRef<number | null>(null);
  const raf = useRef<number>();
  const lastBuzz = useRef(0);
  const fired = useRef(false);

  const reset = useCallback(() => {
    if (raf.current) cancelAnimationFrame(raf.current);
    start.current = null;
    fired.current = false;
    lastBuzz.current = 0;
    setProgress(0);
  }, []);

  const tick = useCallback(() => {
    if (start.current === null) return;
    const elapsed = performance.now() - start.current;
    const p = Math.min(1, elapsed / HOLD_MS);
    setProgress(p);
    const sec = Math.floor(elapsed / 1000);
    if (sec > lastBuzz.current && sec < 3) {
      lastBuzz.current = sec;
      navigator.vibrate?.(40);
    }
    if (p >= 1 && !fired.current) {
      fired.current = true;
      start.current = null;
      onTrigger();
      setTimeout(() => setProgress(0), 400);
      return;
    }
    raf.current = requestAnimationFrame(tick);
  }, [onTrigger]);

  const begin = useCallback(() => {
    if (disabled || start.current !== null) return;
    fired.current = false;
    start.current = performance.now();
    navigator.vibrate?.(30);
    raf.current = requestAnimationFrame(tick);
  }, [disabled, tick]);

  useEffect(() => () => reset(), [reset]);

  const remaining = Math.ceil((1 - progress) * (HOLD_MS / 1000));
  const holding = progress > 0 && progress < 1;

  return (
    <div className="flex flex-col items-center gap-3">
      <button
        type="button"
        disabled={disabled}
        aria-label="SOS : maintenir appuyé 3 secondes pour alerter un avocat"
        onPointerDown={(e) => {
          (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
          begin();
        }}
        onPointerUp={reset}
        onPointerCancel={reset}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          if ((e.key === " " || e.key === "Enter") && !e.repeat) {
            e.preventDefault();
            begin();
          }
        }}
        onKeyUp={(e) => (e.key === " " || e.key === "Enter") && reset()}
        className={cx(
          "relative grid h-40 w-40 touch-none select-none place-items-center rounded-full transition-transform duration-200",
          "focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-sos-400/60 disabled:opacity-40",
          holding ? "scale-95" : "scale-100",
        )}
        style={{ WebkitTouchCallout: "none", WebkitUserSelect: "none" }}
      >
        {!disabled && !holding && <span className="absolute inset-3 animate-pulse-ring rounded-full bg-sos-500/40" />}
        <svg className="absolute inset-0 h-full w-full -rotate-90" viewBox="0 0 120 120" aria-hidden>
          <circle cx="60" cy="60" r={R} fill="none" stroke="rgba(255,255,255,.12)" strokeWidth="6" />
          <circle
            cx="60"
            cy="60"
            r={R}
            fill="none"
            stroke="#fff"
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={C}
            strokeDashoffset={C * (1 - progress)}
          />
        </svg>
        <span className="relative grid h-[124px] w-[124px] place-items-center rounded-full bg-gradient-to-b from-sos-500 to-sos-700 shadow-[0_10px_40px_-10px_rgba(239,68,68,.8)]">
          <span className="text-center">
            <span className="block text-4xl font-black tracking-wider text-white">{holding ? remaining : label}</span>
          </span>
        </span>
      </button>
      <p className="text-sm font-medium text-white/60" aria-live="polite">
        {holding ? "Maintenez…" : "Maintenir 3 secondes"}
      </p>
    </div>
  );
}
