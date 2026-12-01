import { useEffect, useRef, useState } from "react";
import { Mic, Play, CheckCircle2 } from "lucide-react";
import { Button } from "./ui";
import { pickMimeType, isRecordingSupported } from "@/audio/recorder";
import { humanError } from "@/lib/errors";

/** « Tester le micro » : on obtient l'autorisation à l'avance, pas devant l'agent. */
export function MicTest() {
  const [phase, setPhase] = useState<"idle" | "recording" | "done" | "error">("idle");
  const [level, setLevel] = useState(0);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cleanup = useRef<() => void>();

  useEffect(() => () => {
    cleanup.current?.();
    if (url) URL.revokeObjectURL(url);
  }, [url]);

  const run = async () => {
    setError(null);
    if (!isRecordingSupported()) {
      setPhase("error");
      setError("Ce navigateur ne permet pas d'enregistrer.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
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

      const mime = pickMimeType();
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      const parts: Blob[] = [];
      rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
      cleanup.current = () => {
        cancelAnimationFrame(raf);
        stream.getTracks().forEach((t) => t.stop());
        void ctx.close();
      };
      rec.onstop = () => {
        cleanup.current?.();
        setLevel(0);
        setUrl(URL.createObjectURL(new Blob(parts, { type: rec.mimeType || mime })));
        setPhase("done");
      };
      setPhase("recording");
      rec.start();
      setTimeout(() => rec.state === "recording" && rec.stop(), 3000);
    } catch (err) {
      setPhase("error");
      setError(humanError(err));
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <Button variant={phase === "done" ? "outline" : "primary"} onClick={run} disabled={phase === "recording"} icon={<Mic className="h-4 w-4" />}>
          {phase === "recording" ? "Parlez…" : phase === "done" ? "Refaire le test" : "Tester le micro"}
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
      {phase === "done" && url && (
        <div className="animate-fade-up space-y-2">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-brand-700">
            <CheckCircle2 className="h-4 w-4" /> Micro autorisé. Écoutez le résultat :
          </p>
          <audio src={url} controls className="w-full" />
        </div>
      )}
      {phase === "error" && error && <p className="text-sm text-sos-600">{error}</p>}
      {phase === "idle" && (
        <p className="flex items-center gap-1.5 text-sm text-ink-500">
          <Play className="h-3.5 w-3.5" /> Enregistre 3 secondes pour accorder l'autorisation à l'avance.
        </p>
      )}
    </div>
  );
}
