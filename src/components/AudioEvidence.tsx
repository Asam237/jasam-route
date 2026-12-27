import { useEffect, useMemo, useRef, useState } from "react";
import { Download, Pause, Play, ShieldAlert, ShieldCheck, Loader2, Scissors } from "lucide-react";
import type { AudioChunkDoc } from "@/lib/types";
import { fetchChunkBlob } from "@/lib/db";
import { findGaps, sha256Hex, verifyChain, type AudioGap } from "@/audio/hash";
import { formatDuration, formatTime } from "@/lib/hooks";
import { Alert, Badge, Button, cx } from "./ui";
import { reportError } from "@/lib/errors";

interface Loaded {
  url: string;
  hash: string;
}

const time = (ms: number | null) => formatTime(ms);

function gapText({ fromMs, toMs, cause }: AudioGap): string {
  const why = cause === "reload" ? " (rechargement)" : "";
  if (fromMs === null) return `Début manquant : enregistrement interrompu avant ${time(toMs)}${why}`;
  if (toMs === null) return `Enregistrement interrompu à ${time(fromMs)}, non repris${why}`;
  return `Interrompu de ${time(fromMs)} à ${time(toMs)}${why}`;
}

/** Coupures de l'enregistrement. Un segment sans heure ne permet pas de les situer : il est ignoré. */
function audioGaps(chunks: AudioChunkDoc[]): AudioGap[] {
  return findGaps(
    chunks.flatMap((c) => {
      const recordedAt = c.recordedAt?.toMillis?.();
      if (typeof recordedAt !== "number") return [];
      const { seq, interruptedBefore, interruptedAfter } = c;
      return [{ seq, recordedAt, durationMs: Number(c.durationMs) || 0, interruptedBefore, interruptedAfter }];
    }),
  );
}

export function AudioEvidence({ chunks, sosId }: { chunks: AudioChunkDoc[]; sosId: string }) {
  const [loaded, setLoaded] = useState<Map<number, Loaded>>(new Map());
  const [failed, setFailed] = useState<Set<number>>(new Set());
  const [current, setCurrent] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  const urls = useRef<string[]>([]);

  // Téléchargement séquentiel + vérification du hash de chaque segment.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      for (const c of chunks) {
        if (cancelled) return;
        if (loaded.has(c.seq) || failed.has(c.seq)) continue;
        try {
          const blob = await fetchChunkBlob(c.storagePath);
          const hash = await sha256Hex(blob);
          const url = URL.createObjectURL(blob);
          urls.current.push(url);
          if (!cancelled) setLoaded((m) => new Map(m).set(c.seq, { url, hash }));
        } catch (err) {
          reportError(err, "chunk download");
          if (!cancelled) setFailed((s) => new Set(s).add(c.seq));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chunks]);

  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const integrity = useMemo(() => {
    const recomputed = new Map([...loaded].map(([seq, l]) => [seq, l.hash]));
    const problems = verifyChain(chunks, recomputed);
    const complete = loaded.size === chunks.length;
    return { problems, complete };
  }, [chunks, loaded]);

  const totalMs = chunks.reduce((a, c) => a + (Number(c.durationMs) || 0), 0);
  const gaps = audioGaps(chunks);

  const play = (seq: number) => {
    const l = loaded.get(seq);
    if (!l || !audio.current) return;
    if (current === seq && !audio.current.paused) {
      audio.current.pause();
      return;
    }
    if (current !== seq) audio.current.src = l.url;
    setCurrent(seq);
    void audio.current.play().catch(() => undefined);
  };

  const onEnded = () => {
    const idx = chunks.findIndex((c) => c.seq === current);
    const next = chunks[idx + 1];
    if (next && loaded.has(next.seq)) play(next.seq);
    else setPlaying(false);
  };

  if (chunks.length === 0) {
    return <p className="rounded-2xl bg-ink-50 p-4 text-ink-500">Aucun segment reçu pour l'instant. Ils apparaîtront ici dès leur arrivée.</p>;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="primary"
          icon={playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          disabled={!loaded.has(chunks[0].seq)}
          onClick={() => (playing ? audio.current?.pause() : play(current ?? chunks[0].seq))}
        >
          {playing ? "Pause" : current === null ? "Tout écouter" : "Reprendre"}
        </Button>
        <span className="text-sm text-ink-500">
          {chunks.length} segments · {formatDuration(totalMs)}
        </span>
        <span className="ml-auto">
          {!integrity.complete ? (
            <Badge>
              <Loader2 className="h-3 w-3 animate-spin" /> Vérification {loaded.size}/{chunks.length}
            </Badge>
          ) : integrity.problems.length === 0 ? (
            <Badge tone="success">
              <ShieldCheck className="h-3.5 w-3.5" /> Intégrité vérifiée
            </Badge>
          ) : (
            <Badge tone="danger">
              <ShieldAlert className="h-3.5 w-3.5" /> {integrity.problems.length} anomalie(s)
            </Badge>
          )}
        </span>
      </div>

      {integrity.complete && integrity.problems.length > 0 && (
        <Alert tone="warning" icon={<ShieldAlert className="h-5 w-5" />}>
          {integrity.problems.map((p) => (
            <span key={`${p.kind}-${p.seq}`} className="block text-sm">
              Segment {p.seq + 1} :{" "}
              {p.kind === "gap" ? "manquant (peut-être encore en cours d'envoi)" : p.kind === "bad-hash" ? "contenu modifié" : "chaîne rompue"}
            </span>
          ))}
        </Alert>
      )}

      {gaps.length > 0 && (
        <Alert tone="warning" icon={<Scissors className="h-5 w-5" aria-hidden />} title="Coupures dans l'enregistrement">
          <ul>
            {gaps.map((g) => (
              <li key={`${g.afterSeq}-${g.beforeSeq}`} className="text-sm">
                {gapText(g)}
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs">Heures déclarées par le téléphone du conducteur.</p>
        </Alert>
      )}

      <audio
        ref={audio}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={onEnded}
        className="hidden"
        preload="auto"
      />

      <ol className="divide-y divide-ink-100 overflow-hidden rounded-2xl border border-ink-100">
        {chunks.map((c) => {
          const l = loaded.get(c.seq);
          const isCur = current === c.seq;
          const hashOk = l ? l.hash === c.sha256 : null;
          return (
            <li key={c.id} className={cx("flex items-center gap-3 px-3 py-2.5 transition-colors", isCur ? "bg-brand-50" : "bg-white")}>
              <button
                onClick={() => play(c.seq)}
                disabled={!l}
                className={cx(
                  "grid h-11 w-11 shrink-0 place-items-center rounded-full transition",
                  isCur && playing ? "bg-brand-600 text-white" : "bg-ink-100 text-ink-700 hover:bg-ink-200",
                  "disabled:opacity-40",
                )}
                aria-label={`Écouter le segment ${c.seq + 1}`}
              >
                {!l && !failed.has(c.seq) ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : isCur && playing ? (
                  <Pause className="h-4 w-4" />
                ) : (
                  <Play className="h-4 w-4" />
                )}
              </button>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink-900">
                  Segment {c.seq + 1} · {formatTime(c.recordedAt?.toDate?.())}
                </p>
                <p className="truncate font-mono text-[11px] text-ink-500" title={c.sha256}>
                  {formatDuration(c.durationMs)} · sha256 {String(c.sha256 ?? "").slice(0, 16)}…
                  {c.uploadedAt && ` · reçu ${formatTime(c.uploadedAt.toDate?.())}`}
                </p>
              </div>
              {failed.has(c.seq) && <Badge tone="danger">Erreur</Badge>}
              {hashOk === false && <Badge tone="danger">Altéré</Badge>}
              {l && (
                <a
                  href={l.url}
                  download={`jasam-${sosId}-${String(c.seq + 1).padStart(3, "0")}.${String(c.storagePath ?? "").split(".").pop()}`}
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-ink-500 transition hover:bg-ink-100 hover:text-ink-700"
                  aria-label={`Télécharger le segment ${c.seq + 1}`}
                >
                  <Download className="h-4 w-4" />
                </a>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
