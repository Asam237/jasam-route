import { useEffect, useState } from "react";
import { onQueueChange, queueStatus, type QueueStatus } from "@/audio/queue";
import { useAuth } from "@/lib/auth";
import { useNow, useOnline } from "@/lib/hooks";
import { reportError } from "@/lib/errors";
import type { WatchedSos } from "@/lib/db";
import { deriveSosState, type SosLocal, type SosView } from "./sosState";

/**
 * `null` : SOS inconnu de la file, à ne jamais lire comme « envoyé » (X9).
 * Les champs facultatifs absents le restent : rien n'est supposé.
 */
export function toSosLocal(status: QueueStatus): SosLocal | null {
  if (!status.known) return null;
  const { synced, total, pending, ville, confirmedAt, positionStatus, positionSynced } = status;
  return { synced, total, pending, ville, confirmedAt, positionStatus, positionSynced };
}

export interface SosProgress {
  /** `null` : rien ne permet encore de dire où en est le SOS. */
  view: SosView | null;
  /** `undefined` : lecture en cours ; `null` : inconnu de la file. */
  local: SosLocal | null | undefined;
  /** `undefined` : réponse attendue ; `null` : pas de document lisible sur le serveur. */
  remote: WatchedSos | null | undefined;
  error: unknown;
}

/** Réunit la file du téléphone et le document du serveur. L'état local n'attend jamais le réseau. */
export function useSosProgress(sosId: string | null): SosProgress {
  const { configured, ready, user } = useAuth();
  const online = useOnline();
  const now = useNow(5000);
  const [localState, setLocal] = useState<{ id: string; value: SosLocal | null }>();
  const [remoteState, setRemote] = useState<{ id: string; value: WatchedSos | null; releasedAt?: number }>();
  const [errorState, setError] = useState<{ id: string; value: unknown }>();

  const local = localState && localState.id === sosId ? localState.value : undefined;
  const remote = remoteState && remoteState.id === sosId ? remoteState.value : undefined;
  const error = errorState && errorState.id === sosId ? errorState.value : null;
  const releasedAt = remoteState && remoteState.id === sosId ? remoteState.releasedAt : undefined;

  useEffect(() => {
    if (!sosId) return;
    let alive = true;
    let latest = 0;
    const refresh = () => {
      const turn = ++latest;
      queueStatus(sosId)
        .then((status) => alive && turn === latest && setLocal({ id: sosId, value: toSosLocal(status) }))
        .catch((e) => {
          reportError(e, "sos progress");
          if (alive) setLocal((s) => (s?.id === sosId ? s : { id: sosId, value: null }));
        });
    };
    refresh();
    const off = onQueueChange(refresh);
    return () => {
      alive = false;
      off();
    };
  }, [sosId]);

  // X8 : tant que le SOS n'est pas sur le serveur, les règles refusent la lecture et l'écoute s'arrête.
  // Elle est donc relancée quand la file le déclare envoyé, ou ne le connaît plus.
  const waiting = local === undefined ? undefined : !!local && !local.synced;
  const uid = user?.uid;

  useEffect(() => {
    if (!sosId || !configured || !uid || waiting === undefined) return;
    let off: (() => void) | undefined;
    let cancelled = false;
    const fail = (e: unknown) => {
      if ((e as { code?: string }).code === "permission-denied") {
        setRemote((s) => (s?.id === sosId ? s : { id: sosId, value: null }));
      } else setError({ id: sosId, value: e });
    };
    // Chargé à la demande : l'écran de démarrage du contrôle n'embarque pas Firestore.
    import("@/lib/db")
      .then((db) => {
        if (cancelled) return;
        off = db.watchSos(
          sosId,
          (value) => {
            setError(undefined);
            // Remis à disposition et pas encore réalerté : on retient quand ce téléphone l'a vu.
            const waitingAlert = value?.status === "open" && !!value.excludedLawyerIds?.length && !value.notifiedAt;
            setRemote((s) => ({
              id: sosId,
              value,
              releasedAt: waitingAlert ? ((s?.id === sosId ? s.releasedAt : undefined) ?? Date.now()) : undefined,
            }));
          },
          fail,
          { metadata: true },
        );
      })
      .catch((e) => !cancelled && fail(e));
    return () => {
      cancelled = true;
      off?.();
    };
  }, [sosId, configured, uid, waiting]);

  return {
    view: sosId ? deriveSosState({ local, remote, online, now, releasedAt }) : null,
    local,
    // Sans utilisateur, aucune réponse ne viendra.
    remote: ready && !uid ? null : remote,
    error,
  };
}
