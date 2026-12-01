import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, EyeOff, Lock, Mic, MicOff, Radio, Sun, CloudUpload, ChevronRight, CheckCircle2 } from "lucide-react";
import { endVigilance, startVigilance, triggerSos, useVigilance } from "@/sos/vigilance";
import { AuthorityPicker, InfractionSearch } from "@/components/Search";
import { InfractionDetail } from "@/components/InfractionDetail";
import { SosButton } from "@/components/SosButton";
import { Button, Modal, cx } from "@/components/ui";
import { useToast } from "@/components/toast";
import { useAuthority } from "@/legal/useAuthority";
import { useInfractionBase } from "@/legal/store";
import { enrich } from "@/legal/resolve";
import { useAuth } from "@/lib/auth";
import { formatDuration, useNow, useOnline } from "@/lib/hooks";
import { humanError } from "@/lib/errors";
import { onQueueChange, queueStatus } from "@/audio/queue";
import { isRecordingSupported } from "@/audio/recorder";

function useUploadStatus(sosId: string | null) {
  const [s, setS] = useState<{ total: number; pending: number; synced: boolean } | null>(null);
  useEffect(() => {
    if (!sosId) return setS(null);
    let alive = true;
    const refresh = () => queueStatus(sosId).then((q) => alive && setS(q));
    refresh();
    const off = onQueueChange(refresh);
    return () => {
      alive = false;
      off();
    };
  }, [sosId]);
  return s;
}

function StartScreen() {
  const navigate = useNavigate();
  const toast = useToast();
  const [authority, setAuthority] = useAuthority();
  const { profile } = useAuth();
  const [loading, setLoading] = useState(false);
  const supported = isRecordingSupported();

  const start = async () => {
    setLoading(true);
    try {
      await startVigilance(authority);
      navigator.vibrate?.(50);
    } catch (err) {
      toast.error(humanError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))]">
      <button onClick={() => navigate("/")} className="flex items-center gap-1.5 self-start py-2 text-sm font-semibold text-white/60 hover:text-white">
        <ArrowLeft className="h-4 w-4" /> Accueil
      </button>
      <div className="flex flex-1 animate-fade-up flex-col justify-center py-8">
        <div className="mb-6 grid h-16 w-16 place-items-center rounded-2xl bg-white/10">
          <Mic className="h-8 w-8 text-white" />
        </div>
        <h1 className="text-3xl font-extrabold tracking-tight text-white">Début de contrôle</h1>
        <ul className="mt-5 space-y-3 text-[15px] text-white/70">
          <li className="flex gap-3">
            <Radio className="mt-0.5 h-5 w-5 shrink-0 text-brand-400" /> L'app garde en permanence les 5 dernières minutes d'audio.
          </li>
          <li className="flex gap-3">
            <Lock className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
            <span>
              <strong className="text-white">Ne verrouillez pas votre téléphone</strong> : l'écran reste allumé et passe en noir.
            </span>
          </li>
          <li className="flex gap-3">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-brand-400" /> Sans SOS, l'audio est effacé à la fin.
          </li>
        </ul>
        <div className="mt-8">
          <p className="mb-2 text-sm font-semibold text-white/60">Qui vous contrôle ? (facultatif)</p>
          <AuthorityPicker value={authority} onChange={setAuthority} dark />
        </div>
        {!profile?.telephone && (
          <p className="mt-6 rounded-2xl bg-white/5 p-4 text-sm text-white/70">
            Astuce : ajoutez votre numéro dans le{" "}
            <Link to="/profil" className="font-semibold text-white underline underline-offset-2">
              profil
            </Link>{" "}
            pour que l'avocat puisse vous rappeler.
          </p>
        )}
      </div>
      {!supported && (
        <p className="mb-3 rounded-2xl bg-sos-500/15 p-4 text-sm text-sos-100">
          Ce navigateur ne permet pas d'enregistrer. Utilisez Chrome (Android) ou Safari (iPhone, iOS 16.4+).
        </p>
      )}
      <Button size="xl" variant="danger" block loading={loading} disabled={!supported} onClick={start} icon={<Mic className="h-6 w-6" />}>
        Démarrer l'enregistrement
      </Button>
    </div>
  );
}

export default function Vigilance() {
  const v = useVigilance();
  const navigate = useNavigate();
  const toast = useToast();
  const now = useNow();
  const online = useOnline();
  const { profile } = useAuth();
  const base = useInfractionBase();
  const [authority, setAuthority] = useAuthority();
  const [openSlug, setOpenSlug] = useState<string | null>(null);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [ending, setEnding] = useState(false);
  const [discreet, setDiscreet] = useState(false);
  const upload = useUploadStatus(v.sosId);

  // Empêche de quitter la page par erreur pendant l'enregistrement.
  useEffect(() => {
    if (v.phase === "idle") return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [v.phase]);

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

  if (v.phase === "idle" || v.phase === "starting") {
    return (
      <div className="min-h-dvh bg-black">
        <StartScreen />
      </div>
    );
  }

  const elapsed = now - (v.startedAt ?? now);
  const buffered = Math.min(elapsed, 5 * 60_000);
  const isLive = v.phase === "live" && !!v.sosId;
  const opened = openSlug ? base.bySlug.get(openSlug) : null;

  const onSos = async () => {
    try {
      await triggerSos(profile);
      toast.success(online ? "SOS envoyé. Un avocat va être alerté." : "SOS enregistré. Il partira dès le retour du réseau.");
    } catch (err) {
      toast.error(humanError(err));
    }
  };

  const onEnd = async () => {
    setEnding(true);
    try {
      const { sosId } = await endVigilance();
      navigate(sosId ? `/sos/${sosId}` : "/", { replace: true });
      if (!sosId) toast.info("Contrôle terminé. L'audio a été effacé.");
    } finally {
      setEnding(false);
      setConfirmEnd(false);
    }
  };

  if (discreet) {
    return (
      <button
        className="fixed inset-0 flex items-end justify-center bg-black pb-[max(2rem,env(safe-area-inset-bottom))]"
        onClick={() => setDiscreet(false)}
        aria-label="Afficher l'écran de contrôle"
      >
        <span className="flex items-center gap-2 text-xs text-white/25">
          <span className="h-1.5 w-1.5 rounded-full bg-sos-500/60" />
          {formatDuration(elapsed)} · toucher pour afficher
        </span>
      </button>
    );
  }

  return (
    <div className="min-h-dvh bg-black text-white">
      {/* Barre d'état */}
      <header className="sticky top-0 z-20 border-b border-white/5 bg-black/90 pt-[env(safe-area-inset-top)] backdrop-blur">
        <div className="mx-auto flex h-14 max-w-xl items-center gap-3 px-4">
          <span className="flex items-center gap-2 rounded-full bg-sos-500/15 px-3 py-1.5 text-sm font-bold text-sos-400">
            <span className="relative flex h-2.5 w-2.5">
              {v.recorderState === "recording" && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-sos-400 opacity-75" />}
              <span className={cx("relative inline-flex h-2.5 w-2.5 rounded-full", v.recorderState === "recording" ? "bg-sos-500" : "bg-amber-400")} />
            </span>
            {isLive ? "EN DIRECT" : "REC"}
            <span className="tabular-nums text-white/80">{formatDuration(elapsed)}</span>
          </span>
          <span className="hidden items-center gap-1 text-xs text-white/40 sm:flex">
            <Sun className="h-3.5 w-3.5" /> Écran maintenu
          </span>
          <div className="ml-auto flex items-center gap-1">
            <button onClick={() => setDiscreet(true)} className="rounded-full p-2.5 text-white/60 transition hover:bg-white/10" aria-label="Mode discret">
              <EyeOff className="h-5 w-5" />
            </button>
            <Button size="sm" variant="ghost" className="text-white/80 hover:bg-white/10" onClick={() => setConfirmEnd(true)}>
              Terminer
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-xl space-y-6 px-4 pb-[max(2rem,env(safe-area-inset-bottom))] pt-5">
        {v.recorderState === "interrupted" && (
          <div className="animate-fade-up rounded-2xl bg-amber-400/15 p-4 text-amber-100" role="alert">
            <p className="flex items-center gap-2 font-bold">
              <MicOff className="h-5 w-5" /> Enregistrement interrompu
            </p>
            <p className="mt-1 text-sm">Le micro a été coupé (appel, autre app). Il reprend automatiquement dès que l'écran est actif.</p>
          </div>
        )}

        {isLive ? (
          <section className="animate-scale-in rounded-3xl bg-sos-600 p-5 shadow-[0_20px_60px_-20px_rgba(239,68,68,.6)]">
            <p className="text-sm font-bold uppercase tracking-wider text-white/70">SOS déclenché</p>
            <p className="mt-1 text-2xl font-extrabold">L'audio part en direct</p>
            <div className="mt-4 flex items-center gap-3 rounded-2xl bg-black/20 p-3 text-sm">
              <CloudUpload className="h-5 w-5 shrink-0" />
              {upload && upload.total > 0 ? (
                upload.pending === 0 ? (
                  <span>Tous les segments sont envoyés ({upload.total})</span>
                ) : (
                  <span>
                    {upload.total - upload.pending}/{upload.total} segments envoyés
                    {!online && " · en attente de réseau"}
                  </span>
                )
              ) : (
                <span>Préparation de l'envoi…</span>
              )}
            </div>
            <Link
              to={`/sos/${v.sosId}`}
              className="mt-3 flex items-center justify-between rounded-2xl bg-white px-4 py-3 font-bold text-sos-700 transition active:scale-[.98]"
            >
              Suivre l'avocat <ChevronRight className="h-5 w-5" />
            </Link>
          </section>
        ) : (
          <section className="flex animate-fade-up flex-col items-center pt-2">
            <SosButton onTrigger={onSos} disabled={v.phase === "sending"} label={v.phase === "sending" ? "…" : "SOS"} />
            <div className="mt-4 w-full max-w-xs">
              <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
                <div className="h-full rounded-full bg-brand-400 transition-[width] duration-1000" style={{ width: `${(buffered / 300_000) * 100}%` }} />
              </div>
              <p className="mt-2 text-center text-xs text-white/40">
                {formatDuration(buffered)} en mémoire sur 05:00 · {online ? "en ligne" : "hors ligne"}
              </p>
            </div>
          </section>
        )}

        <section>
          <h2 className="mb-3 text-sm font-bold uppercase tracking-wider text-white/40">Vérifier le motif</h2>
          <InfractionSearch dark authority={authority} onAuthorityChange={setAuthority} onSelect={setOpenSlug} />
        </section>

        <p className="flex items-center justify-center gap-2 pb-4 text-center text-xs text-white/30">
          <Lock className="h-3.5 w-3.5" /> Ne verrouillez pas le téléphone pendant le contrôle
        </p>
      </main>

      {/* Fiche infraction sans quitter l'enregistrement */}
      {opened && (
        <div className="fixed inset-0 z-40 flex flex-col bg-black" role="dialog" aria-modal="true" aria-label={opened.libelle}>
          <div className="sticky top-0 border-b border-white/5 bg-black/90 pt-[env(safe-area-inset-top)] backdrop-blur">
            <div className="mx-auto flex h-14 max-w-xl items-center gap-3 px-4">
              <button onClick={() => setOpenSlug(null)} className="flex items-center gap-1.5 py-2 text-sm font-semibold text-white/70">
                <ArrowLeft className="h-4 w-4" /> Retour
              </button>
              <span className="ml-auto flex items-center gap-1.5 text-xs font-bold text-sos-400">
                <span className="h-2 w-2 rounded-full bg-sos-500" /> REC {formatDuration(elapsed)}
              </span>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto">
            <div className="mx-auto max-w-xl px-4 py-5 pb-28">
              <InfractionDetail inf={enrich(opened, authority)} dark />
            </div>
          </div>
          {!isLive && (
            <div className="fixed inset-x-0 bottom-0 bg-gradient-to-t from-black via-black/90 to-transparent px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-6">
              <p className="mx-auto max-w-xl text-center text-sm text-white/50">
                Besoin d'aide ?{" "}
                <button className="font-bold text-sos-400 underline underline-offset-2" onClick={() => setOpenSlug(null)}>
                  Revenir au bouton SOS
                </button>
              </p>
            </div>
          )}
        </div>
      )}

      <Modal
        open={confirmEnd}
        onClose={() => setConfirmEnd(false)}
        title="Terminer le contrôle ?"
        footer={
          <>
            <Button variant="outline" block onClick={() => setConfirmEnd(false)}>
              Continuer
            </Button>
            <Button variant="primary" block loading={ending} onClick={onEnd}>
              Terminer
            </Button>
          </>
        }
      >
        <p className="text-ink-600">
          {isLive
            ? "L'envoi en direct s'arrête. Ce qui a déjà été enregistré reste dans le dossier de l'avocat."
            : "L'enregistrement sera effacé de votre téléphone. Rien n'a été envoyé."}
        </p>
      </Modal>
    </div>
  );
}
