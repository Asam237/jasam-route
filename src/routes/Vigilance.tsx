import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, ArrowLeft, CheckCircle2, EyeOff, Lock, Mic, MicOff, Radio } from "lucide-react";
import {
  endVigilance,
  resumeVigilance,
  startVigilance,
  triggerSos,
  useVigilance,
  type RecoveredControl,
} from "@/sos/vigilance";
import { formatClock } from "@/components/ControlBar";
import { deriveSosState } from "@/sos/sosState";
import { useSosProgress } from "@/sos/useSosProgress";
import { AuthorityPicker, InfractionSearch } from "@/components/Search";
import { InfractionDetail } from "@/components/InfractionDetail";
import { micErrorMessage } from "@/components/MicTest";
import { SosDock } from "@/components/SosDock";
import { Button, Modal, cx } from "@/components/ui";
import { useToast } from "@/components/toast";
import { useAuthority } from "@/legal/useAuthority";
import { useInfractionBase } from "@/legal/store";
import { enrich } from "@/legal/resolve";
import { useAuth } from "@/lib/auth";
import { formatDuration, useNow, useOnline } from "@/lib/hooks";
import { humanError } from "@/lib/errors";
import { isRecordingSupported } from "@/audio/recorder";

const BUFFER_MS = 5 * 60_000;

/**
 * Zone visible quand le clavier virtuel est ouvert, `null` sinon.
 * Safari ne redimensionne pas la page : on suit `visualViewport`.
 */
function useKeyboard() {
  const [box, setBox] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    let width = vv.width;
    let full = vv.height;
    const update = () => {
      if (vv.width !== width) [width, full] = [vv.width, vv.height];
      full = Math.max(full, vv.height);
      const el = document.activeElement;
      const typing = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
      setBox(typing && full - vv.height > 150 ? { top: vv.offsetTop, height: vv.height } : null);
    };
    // Après `focusout`, l'élément actif n'est connu qu'au tour suivant.
    const later = () => setTimeout(update, 0);
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    document.addEventListener("focusout", later);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
      document.removeEventListener("focusout", later);
    };
  }, []);
  return box;
}

const NOT_ERASED = "L'audio n'a pas pu être effacé de votre téléphone.";

/** Message de fin sans SOS : « effacé » n'est affirmé que si c'est le cas. */
export function endMessage(erased: boolean, recovered: boolean): string {
  if (erased) return "Contrôle terminé. L'audio a été effacé.";
  // Contrôle interrompu : il peut être tenu par un autre onglet, aucun nouvel essai n'est alors promis.
  return recovered ? NOT_ERASED : `Contrôle terminé. ${NOT_ERASED} Un nouvel essai sera fait automatiquement.`;
}

/** La sauvegarde sur le téléphone ne fonctionne pas : ce qui est en mémoire serait perdu. */
function KeepOpenWarning() {
  return (
    <p role="alert" className="mx-auto w-full max-w-xl shrink-0 px-4 pt-2">
      <span className="block rounded-2xl bg-amber-400/15 p-3 text-sm font-bold text-amber-100">
        Ne fermez pas l'application : la sauvegarde sur le téléphone est indisponible.
      </span>
    </p>
  );
}

interface RecoveredViewProps {
  recovered: RecoveredControl;
  resuming: boolean;
  /** SOS en cours d'enregistrement : la reprise attend. */
  sending: boolean;
  error: unknown;
  /** Tout l'audio de la file est parti. */
  audioSent: boolean;
  onResume: () => void;
}

/** Contrôle interrompu (direction artistique §4.7). Rien n'enregistre tant que « Reprendre » n'est pas appuyé. */
function RecoveredView({ recovered, resuming, sending, error, audioSent, onResume }: RecoveredViewProps) {
  const { durationMs, lastSoundAt, sosId } = recovered;
  const supported = isRecordingSupported();
  const audio = durationMs >= 1000;
  const message = !supported ? humanError({ name: "NotSupportedError" }) : !resuming && error ? micErrorMessage(error) : null;

  return (
    <div className="mx-auto max-w-xl space-y-4 px-5 py-4">
      <h1 className="text-2xl font-extrabold leading-tight text-white">Enregistrement interrompu</h1>
      <div className="space-y-1 text-[15px] text-white/70">
        <p>L'application a été fermée ou rechargée.</p>
        {audio ? (
          <p className="font-semibold tabular-nums text-white">
            Audio récupéré : {formatDuration(durationMs)}
            {lastSoundAt !== null && `, jusqu'à ${formatClock(lastSoundAt)}`}
          </p>
        ) : lastSoundAt !== null ? (
          <p className="font-semibold tabular-nums text-white">Dernier son à {formatClock(lastSoundAt)}</p>
        ) : (
          !sosId && <p>Aucun son n'a été retrouvé.</p>
        )}
        <p>Rien n'est capté depuis.</p>
      </div>

      {sosId && (
        <p className="rounded-2xl bg-white/10 p-3 text-[15px] text-white">
          Le SOS est déclenché, mais le micro est arrêté.
          {(audio || lastSoundAt !== null) &&
            (audioSent ? " L'audio capté avant a été envoyé." : " L'audio capté avant est conservé et sera envoyé.")}
        </p>
      )}

      {message && (
        <p role="alert" className="rounded-2xl bg-amber-400/15 p-4 text-sm text-amber-100">
          {message}
          {audio && !sosId && <span className="mt-1 block">L'audio récupéré est conservé.</span>}
        </p>
      )}

      <Button
        size="xl"
        variant="brand"
        dark
        block
        loading={resuming}
        disabled={!supported || sending}
        onClick={onResume}
        icon={<Mic className="h-6 w-6" aria-hidden />}
      >
        {resuming ? "Démarrage…" : message && supported ? "Réessayer" : "Reprendre"}
      </Button>

      {!sosId && <p className="text-center text-sm text-white/70">Terminer efface l'audio récupéré.</p>}
    </div>
  );
}

function StartScreen({ lost }: { lost?: boolean }) {
  const navigate = useNavigate();
  const v = useVigilance();
  const [authority, setAuthority] = useAuthority();
  const supported = isRecordingSupported();
  const starting = v.phase === "starting";
  const error = !starting && v.error ? micErrorMessage(v.error) : null;

  // L'erreur reste dans l'état de la session : elle est affichée tant qu'un essai n'a pas réussi.
  const start = () =>
    startVigilance(authority).then(
      () => navigator.vibrate?.(50),
      () => undefined,
    );

  return (
    <div className="mx-auto flex h-dvh max-w-md flex-col px-5 pt-[max(.5rem,env(safe-area-inset-top))]">
      <button
        type="button"
        onClick={() => navigate("/")}
        className="flex min-h-12 items-center gap-1.5 self-start rounded-lg text-sm font-semibold text-white/70 hover:text-white focus-visible:outline-brand-400"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden /> Accueil
      </button>
      <div className="min-h-0 flex-1 animate-fade-up overflow-y-auto py-3">
        <h1 className="text-2xl font-extrabold leading-tight text-white">Début de contrôle</h1>
        <ul className="mt-4 space-y-3 text-[15px] text-white/70">
          <li className="flex gap-3">
            <Radio className="mt-0.5 h-5 w-5 shrink-0 text-brand-400" aria-hidden /> L'app garde en permanence les 5 dernières minutes d'audio.
          </li>
          <li className="flex gap-3">
            <Lock className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" aria-hidden />
            <span>
              <strong className="text-white">Ne verrouillez pas votre téléphone</strong> : l'écran reste allumé.
            </span>
          </li>
          <li className="flex gap-3">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-brand-400" aria-hidden /> Sans SOS, l'audio est effacé à la fin.
          </li>
        </ul>
        <div className="mt-6">
          <p className="mb-2 text-sm font-semibold text-white/70">Qui vous contrôle ? (facultatif)</p>
          <AuthorityPicker value={authority} onChange={setAuthority} dark />
        </div>
      </div>
      <div className="shrink-0 space-y-3 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
        {lost && (
          <p role="alert" className="rounded-2xl bg-amber-400/15 p-4 text-sm text-amber-100">
            L'audio n'a pas pu être récupéré.
          </p>
        )}
        {!supported ? (
          <p role="alert" className="rounded-2xl bg-amber-400/15 p-4 text-sm text-amber-100">
            Ce navigateur ne permet pas d'enregistrer. Utilisez Chrome (Android) ou Safari (iPhone, iOS 16.4+).
          </p>
        ) : (
          error && (
            <p role="alert" className="rounded-2xl bg-amber-400/15 p-4 text-sm text-amber-100">
              {error}
            </p>
          )
        )}
        <Button size="xl" variant="danger" dark block loading={starting} disabled={!supported} onClick={start} icon={<Mic className="h-6 w-6" aria-hidden />}>
          {starting ? "Démarrage…" : error ? "Réessayer" : "Démarrer l'enregistrement"}
        </Button>
      </div>
    </div>
  );
}

export default function Vigilance() {
  const v = useVigilance();
  const navigate = useNavigate();
  const toast = useToast();
  const now = useNow();
  const online = useOnline();
  const keyboard = useKeyboard();
  const { profile } = useAuth();
  const base = useInfractionBase();
  const [authority, setAuthority] = useAuthority();
  const [openSlug, setOpenSlug] = useState<string | null>(null);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [ending, setEnding] = useState(false);
  const [discreet, setDiscreet] = useState(false);
  const [failure, setFailure] = useState<{ error: unknown } | null>(null);
  const { recovered } = v;
  // Contrôle interrompu : l'identifiant du SOS n'est que dans `recovered`.
  const sosId = v.sosId ?? recovered?.sosId ?? null;
  const progress = useSosProgress(sosId);
  /** Un contrôle interrompu a été proposé, puis a disparu sans reprise ni fin : on le dit. */
  const hadRecovered = useRef(false);
  if (recovered) hadRecovered.current = true;
  else if (v.phase !== "idle") hadRecovered.current = false;

  const scroller = useRef<HTMLDivElement>(null);
  const fiche = useRef<HTMLDivElement>(null);
  const eye = useRef<HTMLButtonElement>(null);
  const origin = useRef<{ element: Element | null; scroll: number } | null>(null);
  const wasDiscreet = useRef(false);

  useEffect(() => {
    document.documentElement.style.backgroundColor = "#000";
    const meta = document.querySelector('meta[name="theme-color"]');
    const prev = meta?.getAttribute("content");
    meta?.setAttribute("content", "#000000");
    return () => {
      document.documentElement.style.backgroundColor = "";
      if (prev) meta?.setAttribute("content", prev);
    };
  }, []);

  // Première visite : la page de suivi est chargée tant que le réseau est là (A3).
  useEffect(() => {
    if (online) void import("./SosStatus").catch(() => undefined); // réessayé au prochain retour du réseau
  }, [online]);

  const opened = openSlug ? base.bySlug.get(openSlug) : null;

  // La fiche remplace la recherche dans la zone défilante : focus et position sont rendus au retour.
  useLayoutEffect(() => {
    const zone = scroller.current;
    if (!zone) return;
    if (openSlug) {
      zone.scrollTop = 0;
      fiche.current?.querySelector("h1")?.focus({ preventScroll: true });
    } else if (origin.current) {
      zone.scrollTop = origin.current.scroll;
      if (origin.current.element instanceof HTMLElement) origin.current.element.focus({ preventScroll: true });
      origin.current = null;
    }
  }, [openSlug]);

  useEffect(() => {
    if (!openSlug || confirmEnd) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpenSlug(null);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [openSlug, confirmEnd]);

  useEffect(() => {
    if (wasDiscreet.current && !discreet) eye.current?.focus();
    wasDiscreet.current = discreet;
  }, [discreet]);

  if (!recovered && (v.phase === "idle" || v.phase === "starting")) {
    return (
      <div className="min-h-dvh bg-black">
        <StartScreen lost={hadRecovered.current && !ending} />
      </div>
    );
  }

  const elapsed = now - (v.startedAt ?? now);
  const buffered = Math.min(elapsed, BUFFER_MS);
  const paused = v.recorderState === "interrupted";
  const silent = v.recorderState === "error";
  const recording = !paused && !silent;
  // Le SOS est enregistré dès que `sosId` existe, même avant la première lecture de la file.
  const sos = sosId
    ? (progress.view ?? deriveSosState({ local: { synced: false, total: 0, pending: 0 }, online, now }))
    : null;
  const waiting = progress.local?.pending ?? 0;

  const openFiche = (slug: string) => {
    origin.current = { element: document.activeElement, scroll: scroller.current?.scrollTop ?? 0 };
    setOpenSlug(slug);
  };

  const onSos = async () => {
    setFailure(null);
    try {
      await triggerSos(profile);
    } catch (error) {
      setFailure({ error });
    }
  };

  const onResume = () =>
    void resumeVigilance().then(
      () => navigator.vibrate?.(50),
      () => undefined, // l'erreur est dans l'état de la session, affichée sur l'écran
    );

  const onEnd = async () => {
    const wasRecovered = !!recovered;
    setEnding(true);
    try {
      const { sosId, erased } = await endVigilance();
      setFailure(null);
      setOpenSlug(null);
      navigate(sosId ? `/sos/${sosId}` : "/", { replace: true });
      if (!sosId) toast[erased ? "info" : "error"](endMessage(erased, wasRecovered));
    } catch (err) {
      toast.error(humanError(err));
    } finally {
      setEnding(false);
      setConfirmEnd(false);
    }
  };

  const indicator = (
    <span
      className={cx(
        "flex items-center gap-2 rounded-full px-3 py-1.5 text-sm font-bold",
        recording ? "bg-sos-500/15 text-sos-400" : "bg-amber-400/15 text-amber-100",
      )}
    >
      {recording ? (
        <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-sos-500" aria-hidden />
      ) : (
        <MicOff className="h-4 w-4" aria-hidden />
      )}
      {silent ? "PAS DE SON" : paused ? "PAUSE" : v.sosId ? "SOS" : "REC"}
      <span className="tabular-nums text-white">{formatDuration(elapsed)}</span>
    </span>
  );

  return (
    <>
      {discreet && (
        <button
          type="button"
          autoFocus
          className="fixed inset-0 flex items-end justify-center bg-black pb-[max(2rem,env(safe-area-inset-bottom))] focus-visible:outline-brand-400"
          onClick={() => setDiscreet(false)}
          aria-label={recording ? "Afficher l'écran de contrôle" : "Son interrompu : afficher l'écran de contrôle"}
        >
          <span className="text-sm tabular-nums text-[#767676]">
            {recording ? formatDuration(elapsed) : "son interrompu"} · toucher pour afficher
          </span>
        </button>
      )}

      {/* Masqué et non démonté en mode discret : la recherche et la fiche sont conservées. */}
      <div
        className={cx("fixed inset-0 flex-col bg-black text-white", discreet ? "hidden" : "flex")}
        style={keyboard ? { top: keyboard.top, height: keyboard.height, bottom: "auto" } : undefined}
      >
        {recovered ? (
          <header className="shrink-0 border-b border-white/10 pt-[env(safe-area-inset-top)]">
            <div className="mx-auto flex min-h-14 max-w-xl items-center gap-2 px-4">
              <button
                type="button"
                onClick={() => navigate("/")}
                className="-ml-2 grid h-12 w-12 place-items-center rounded-full text-white/70 hover:bg-white/10 focus-visible:outline-brand-400"
                aria-label="Accueil"
              >
                <ArrowLeft className="h-5 w-5" aria-hidden />
              </button>
              <span className="flex items-center gap-2 rounded-full bg-amber-400/15 px-3 py-1.5 text-sm font-bold text-amber-100">
                <AlertTriangle className="h-4 w-4" aria-hidden /> INTERROMPU
              </span>
              <Button variant="ghost" dark className="ml-auto !text-white hover:!bg-white/10" onClick={() => setConfirmEnd(true)}>
                Terminer
              </Button>
            </div>
          </header>
        ) : (
          <header className="shrink-0 border-b border-white/10 pt-[env(safe-area-inset-top)]">
            <div className="mx-auto flex min-h-14 max-w-xl items-center gap-2 px-4">
              <p className="sr-only" role="status">
                {recording ? "Enregistrement en cours" : ""}
              </p>
              {openSlug ? (
                <>
                  <button
                    type="button"
                    onClick={() => setOpenSlug(null)}
                    className="flex min-h-12 items-center gap-1.5 rounded-lg pr-3 text-sm font-semibold text-white focus-visible:outline-brand-400"
                  >
                    <ArrowLeft className="h-4 w-4" aria-hidden /> Retour
                  </button>
                  <span className="ml-auto">{indicator}</span>
                </>
              ) : (
                <>
                  {indicator}
                  <div className="ml-auto flex items-center gap-2">
                    <button
                      ref={eye}
                      type="button"
                      onClick={() => setDiscreet(true)}
                      className="grid h-12 w-12 place-items-center rounded-full text-white/70 hover:bg-white/10 focus-visible:outline-brand-400"
                      aria-label="Mode discret"
                    >
                      <EyeOff className="h-5 w-5" aria-hidden />
                    </button>
                    <Button variant="ghost" dark className="!text-white hover:!bg-white/10" onClick={() => setConfirmEnd(true)}>
                      Terminer
                    </Button>
                  </div>
                </>
              )}
            </div>
            <p className="flex items-center justify-center gap-2 px-4 pb-2 text-center text-sm text-amber-100">
              <Lock className="h-4 w-4 shrink-0" aria-hidden /> Ne verrouillez pas le téléphone
            </p>
          </header>
        )}

        {v.protection === "off" && <KeepOpenWarning />}

        {!recovered && !recording && (
          <div role="alert" className="mx-auto w-full max-w-xl shrink-0 px-4 pt-2">
            <div className="rounded-2xl bg-amber-400/15 p-3 text-amber-100">
              <p className="flex items-center gap-2 font-bold">
                <MicOff className="h-5 w-5 shrink-0" aria-hidden />
                {silent ? "Aucun son capté" : "Enregistrement interrompu"}
              </p>
              <p className="mt-1 text-sm">
                {silent
                  ? "Aucun nouveau son n'est capté. Le SOS reste disponible avec l'audio déjà capté."
                  : "Le micro a été coupé (appel, autre app). Il reprend automatiquement dès que l'écran est actif."}
              </p>
            </div>
          </div>
        )}

        <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {recovered ? (
            <RecoveredView
              recovered={recovered}
              resuming={v.phase === "starting"}
              sending={v.phase === "sending"}
              error={v.error}
              audioSent={!!progress.local && progress.local.total > 0 && progress.local.pending === 0}
              onResume={onResume}
            />
          ) : (
            <>
              <div className={cx("mx-auto max-w-xl space-y-4 px-4", keyboard ? "py-2" : "py-4", openSlug && "hidden")}>
                {!v.sosId && recording && !keyboard && (
                  <div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-white/10" aria-hidden>
                      <div className="h-full rounded-full bg-brand-400" style={{ width: `${(buffered / BUFFER_MS) * 100}%` }} />
                    </div>
                    <p className="mt-2 text-sm tabular-nums text-white/70">
                      {formatDuration(buffered)} en mémoire sur 05:00 · {online ? "en ligne" : "hors ligne"}
                    </p>
                  </div>
                )}
                <section className="space-y-3">
                  <h2 className={cx("text-sm font-bold uppercase tracking-wider text-white/70", keyboard && "sr-only")}>Vérifier le motif</h2>
                  <InfractionSearch dark authority={authority} onAuthorityChange={setAuthority} onSelect={openFiche} />
                </section>
              </div>
              {opened && (
                <div ref={fiche} className="mx-auto max-w-xl px-4 py-4">
                  <InfractionDetail inf={enrich(opened, authority)} dark compact />
                </div>
              )}
            </>
          )}
        </div>

        <SosDock
          onTrigger={onSos}
          online={online}
          processing={v.phase === "sending"}
          failed={!!failure}
          failedDetail={(failure?.error as Error | undefined)?.name === "ServerNotConfiguredError" ? humanError(failure!.error) : null}
          compact={!!keyboard}
          sos={sos}
          followTo={sosId ? `/sos/${sosId}` : undefined}
        />
      </div>

      <Modal
        open={confirmEnd}
        onClose={() => setConfirmEnd(false)}
        title="Terminer le contrôle ?"
        footer={
          <>
            <Button variant="outline" block onClick={() => setConfirmEnd(false)}>
              Continuer
            </Button>
            {/* Jamais pendant que le SOS s'enregistre : il serait perdu. */}
            <Button variant="primary" block loading={ending} disabled={v.phase === "sending"} onClick={onEnd}>
              Terminer
            </Button>
          </>
        }
      >
        <p className="text-ink-600">
          {recovered
            ? !sosId
              ? "L'audio récupéré sera effacé de votre téléphone. Rien n'a été envoyé."
              : "Le contrôle sera clos. L'audio capté avant la coupure reste joint au SOS."
            : !v.sosId
            ? "L'enregistrement sera effacé de votre téléphone. Rien n'a été envoyé."
            : waiting > 0
              ? `L'enregistrement s'arrête. ${waiting > 1 ? `Les ${waiting} segments en attente seront envoyés` : "Le segment en attente sera envoyé"}${online ? "." : " au retour du réseau."}`
              : "L'envoi en direct s'arrête. Ce qui a déjà été enregistré reste dans le dossier de l'avocat."}
        </p>
      </Modal>
    </>
  );
}
