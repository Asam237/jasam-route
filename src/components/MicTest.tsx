import { useEffect, useRef, useState } from "react";
import { Mic, Play, CheckCircle2, AlertCircle } from "lucide-react";
import { Button } from "./ui";
import { pickMimeType, isRecordingSupported } from "@/audio/recorder";
import { humanError } from "@/lib/errors";
import { useVigilance } from "@/sos/vigilance";

/** Messages micro persistants (direction artistique §4.9). « Non compatible » vient de humanError. */
export function micErrorMessage(err: unknown): string {
  const name = (err as { name?: string } | null)?.name;
  if (name === "NotAllowedError" || name === "SecurityError")
    return "Micro refusé : aucun contrôle ne peut être enregistré. Autorisez le micro dans les réglages du navigateur pour ce site, puis réessayez.";
  if (name === "NotFoundError") return "Aucun micro détecté sur cet appareil.";
  if (name === "NotReadableError") return "Le micro est déjà utilisé par une autre application.";
  return humanError(err);
}

interface MicTestProps {
  /** Appelé quand le test a enregistré : le micro est autorisé. */
  onSuccess?: () => void;
}

/** « Tester le micro » : on obtient l'autorisation à l'avance, pas devant l'agent. */
export function MicTest({ onSuccess }: MicTestProps) {
  // Un second accès au micro pourrait couper l'enregistrement du contrôle en cours.
  // Contrôle interrompu (`recovered`) : rien n'enregistre, le test reste disponible.
  const { phase: control } = useVigilance();
  const busy = control !== "idle" && control !== "recovered";
  const [phase, setPhase] = useState<"idle" | "asking" | "recording" | "done" | "error">("idle");
  const [level, setLevel] = useState(0);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cleanup = useRef<(() => void) | null>(null);
  const alive = useRef(true);

  const release = () => {
    cleanup.current?.();
    cleanup.current = null;
  };

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      release();
    };
  }, []);

  useEffect(() => {
    if (!busy) return;
    release();
    setPhase("idle");
  }, [busy]);

  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );

  const fail = (err: unknown) => {
    release();
    if (!alive.current) return;
    setPhase("error");
    setError(micErrorMessage(err));
  };

  const run = async () => {
    setError(null);
    if (!isRecordingSupported()) return fail({ name: "NotSupportedError" });
    setPhase("asking");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const stopTracks = () => stream.getTracks().forEach((t) => t.stop());
      // La feuille a pu être fermée pendant la demande d'autorisation.
      if (!alive.current) return stopTracks();
      cleanup.current = stopTracks;

      const ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      let raf = 0;
      const loop = () => {
        analyser.getByteTimeDomainData(data);
        let peak = 0;
        for (const v of data) peak = Math.max(peak, Math.abs(v - 128));
        setLevel(Math.min(1, peak / 64));
        raf = requestAnimationFrame(loop);
      };
      loop();
      let timer: ReturnType<typeof setTimeout> | undefined;
      let rec: MediaRecorder | null = null;
      cleanup.current = () => {
        clearTimeout(timer);
        cancelAnimationFrame(raf);
        if (rec) rec.onstop = null;
        stopTracks();
        void ctx.close();
      };

      const mime = pickMimeType();
      rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      const recorder = rec;
      const parts: Blob[] = [];
      recorder.ondataavailable = (e) => e.data.size && parts.push(e.data);
      recorder.onstop = () => {
        release();
        setLevel(0);
        setUrl(URL.createObjectURL(new Blob(parts, { type: recorder.mimeType || mime })));
        setPhase("done");
        onSuccess?.();
      };
      setPhase("recording");
      recorder.start();
      timer = setTimeout(() => recorder.state === "recording" && recorder.stop(), 3000);
    } catch (err) {
      fail(err);
    }
  };

  if (busy) return <p className="text-sm text-ink-500">Le test du micro n'est pas disponible pendant un contrôle.</p>;

  const label = { idle: "Tester le micro", asking: "Autorisation…", recording: "Parlez…", done: "Refaire le test", error: "Réessayer" }[phase];

  return (
    <div className="space-y-3">
      {phase === "error" && error && (
        <p role="alert" className="flex items-start gap-2 rounded-xl bg-sos-50 p-3 text-sm text-sos-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          {error}
        </p>
      )}
      <div className="flex items-center gap-3">
        <Button
          variant={phase === "done" ? "outline" : "primary"}
          onClick={run}
          disabled={phase === "asking" || phase === "recording"}
          icon={<Mic className="h-4 w-4" />}
        >
          {label}
        </Button>
        {phase === "recording" && (
          <div className="flex h-8 flex-1 items-center gap-1" aria-hidden>
            {Array.from({ length: 16 }, (_, i) => (
              <span
                key={i}
                className="w-1.5 rounded-full bg-brand-500 transition-[height] duration-75"
                style={{ height: `${Math.max(12, level * 100 * (0.5 + Math.abs(Math.sin(i * 1.7)) * 0.5))}%` }}
              />
            ))}
          </div>
        )}
      </div>
      <div aria-live="polite">
        {phase === "recording" && <p className="sr-only">Parlez…</p>}
        {phase === "done" && url && (
          <div className="animate-fade-up space-y-2">
            <p className="flex items-center gap-1.5 text-sm font-semibold text-brand-700">
              <CheckCircle2 className="h-4 w-4" aria-hidden /> Micro autorisé. Écoutez le résultat :
            </p>
            <audio src={url} controls className="w-full" />
          </div>
        )}
      </div>
      {phase === "idle" && (
        <p className="flex items-center gap-1.5 text-sm text-ink-500">
          <Play className="h-3.5 w-3.5" aria-hidden /> Enregistre 3 secondes pour accorder l'autorisation à l'avance.
        </p>
      )}
    </div>
  );
}
