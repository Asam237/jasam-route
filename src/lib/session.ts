import { currentAccount, ensureAccount, onAccountChange, readAccount, setAccount, type Account } from "./account";
import { request } from "./api";
import { clearLiveCache, watch } from "./live";
import { clearAllControls } from "@/audio/controlBuffer";
import { clearQueue, listPendingChunks, listPendingSos } from "@/audio/queue";
import { clearPhones, listPhones } from "@/sos/phoneOutbox";
import { clearDriverInfo } from "./driverInfo";
import { reportError } from "./errors";
import { clearControls } from "./history";
import { toStamps, type Role, type UserProfile } from "./types";

export interface SessionUser {
  uid: string;
  /** Nom du compte Telegram. */
  name: string | null;
  isAnonymous: boolean;
}

/** Attente maximale d'une tentative d'envoi avant un changement de compte. */
const FLUSH_MS = 5_000;
const PURGE_STEP_MS = 5_000;

/** Attend `work` sans jamais rester bloqué ni rejeter. */
async function atMost(ms: number, label: string, work: () => Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([work(), new Promise<void>((resolve) => (timer = setTimeout(resolve, ms)))]);
  } catch (err) {
    reportError(err, label);
  } finally {
    clearTimeout(timer);
  }
}

// Import différé : uploader.ts importe ce module.
const sendPending = async () => (await import("@/sos/uploader")).flushUploads();

const toUser = (a: Account): SessionUser => ({ uid: a.uid, name: a.name, isAnonymous: a.anonymous });

/** Compte du téléphone et dernier rôle connu, sans attendre le réseau. */
export function watchSession(cb: (user: SessionUser | null, role: Role) => void): () => void {
  let stopped = false;
  const emit = () => {
    const a = currentAccount();
    if (!stopped) cb(a ? toUser(a) : null, a?.role ?? "driver");
  };
  const off = onAccountChange(emit);
  void readAccount().then(emit);
  return () => {
    stopped = true;
    off();
  };
}

interface Me {
  uid: string;
  anonymous: boolean;
  name: string | null;
  role: Role;
  profile: Record<string, unknown> | null;
}

async function remember(me: Me): Promise<void> {
  const a = currentAccount();
  if (!a || a.uid !== me.uid) return;
  if (a.role === me.role && a.anonymous === me.anonymous && a.name === me.name) return;
  await setAccount({ ...a, role: me.role, anonymous: me.anonymous, name: me.name }, a.token);
}

/** Profil enregistré sur le serveur ; met aussi à jour le rôle. Un compte anonyme n'a rien à suivre en direct. */
export function watchProfile(uid: string, cb: (p: UserProfile | null) => void): () => void {
  return watch<Me>(
    "me",
    currentAccount()?.anonymous ? [] : [`user:${uid}`],
    (me) => {
      void remember(me);
      cb(me.profile ? toStamps<UserProfile>(me.profile) : null);
    },
    () => cb(null),
    { keep: true },
  );
}

/** Garantit un compte, anonyme au besoin (le SOS ne doit jamais attendre une inscription). */
export async function ensureUser(): Promise<SessionUser> {
  return toUser(await ensureAccount());
}

export async function refreshRole(): Promise<void> {
  await remember(await request<Me>("GET", "me"));
}

/** Code donné par le bot Telegram. Les SOS du compte anonyme sont gardés, sauf si ce Telegram a déjà un compte. */
export async function completeLogin(code: string): Promise<void> {
  const before = await ensureAccount();
  // En cas de changement de compte, ce qui est lié à l'actuel ne pourra plus partir ensuite.
  await atMost(FLUSH_MS, "flush before login", sendPending);
  const { uid, token } = await request<{ uid: string; token: string | null }>("POST", "login", { json: { code } });
  await setAccount({ token: token ?? before.token, uid, anonymous: false, name: null, role: "driver" });
  await refreshRole().catch((e) => reportError(e, "role after login"));
  // Reprend ce qui attendait le retour de ce compte.
  void sendPending().catch((e) => reportError(e, "flush after login"));
}

export interface UnsentData {
  /** SOS pas encore arrivés sur le serveur : ils partiront même après un changement de compte. */
  sos: number;
  /** Segments audio en attente. */
  segments: number;
  /** Numéros ajoutés après un SOS et pas encore envoyés : effacés à la déconnexion. */
  phones: number;
  /** Parmi `segments`, ceux d'un autre compte : ils partiront après reconnexion à ce compte. */
  otherAccountSegments: number;
}

/** De quoi avertir avant une déconnexion, un changement de compte ou une suppression. */
export async function unsentData(): Promise<UnsentData> {
  const uid = (await readAccount())?.uid;
  const [sos, chunks, phones] = await Promise.all([listPendingSos(), listPendingChunks(), listPhones()]);
  const others = new Set(sos.filter((s) => s.synced && s.uid && s.uid !== uid).map((s) => s.sosId));
  return {
    sos: sos.filter((s) => !s.synced).length,
    segments: chunks.length,
    phones: phones.filter((p) => p.state === "pending").length,
    otherAccountSegments: chunks.filter((c) => others.has(c.sosId)).length,
  };
}

/** Au mieux côté serveur : hors ligne, le jeton est seulement effacé du téléphone. */
async function closeSession() {
  if (navigator.onLine && (await readAccount())) await atMost(PURGE_STEP_MS, "logout", () => request("POST", "logout"));
  await setAccount(null);
}

/**
 * Tente d'abord l'envoi, puis déconnecte. Efface le numéro jamais envoyé (Q7) et l'historique (D10) ; les SOS et l'audio
 * en attente restent sur le téléphone.
 */
export async function signOut(): Promise<void> {
  if (navigator.onLine) await atMost(FLUSH_MS, "flush before logout", sendPending);
  await closeSession();
  clearDriverInfo();
  await atMost(PURGE_STEP_MS, "clear phone outbox", clearPhones);
  await atMost(PURGE_STEP_MS, "clear history", clearControls); // D10
}

/**
 * Efface les dossiers gardés sur le téléphone (réponses du serveur et cartes), puis recharge l'application.
 * À appeler après `signOut`, jamais pendant un contrôle.
 */
export async function purgeDeviceCache(): Promise<void> {
  await atMost(PURGE_STEP_MS, "purge cache", clearLiveCache);
  await atMost(PURGE_STEP_MS, "purge map tiles", async () => {
    if (typeof caches !== "undefined") await caches.delete("osm-tiles");
  });
  window.location.replace("/");
}

/**
 * Purge complète, à appeler UNIQUEMENT après le succès de la suppression du compte sur le serveur.
 * `unsent` : choix explicite du conducteur pour les SOS jamais arrivés au serveur. Recharge l'application.
 */
export async function purgeLocalData({ unsent }: { unsent: "keep" | "discard" }): Promise<void> {
  // Liste figée avant tout : un SOS gardé peut partir pendant la purge, son audio doit rester.
  let keep = new Set<string>();
  if (unsent === "keep") {
    keep = new Set((await listPendingSos()).filter((s) => !s.synced).map((s) => s.sosId));
  }
  // Déconnexion d'abord : plus aucun envoi sous le compte supprimé.
  await atMost(PURGE_STEP_MS, "purge sign out", () => setAccount(null));
  await atMost(PURGE_STEP_MS, "purge controls", clearAllControls);
  await atMost(PURGE_STEP_MS, "purge queue", () => clearQueue(keep));
  await atMost(PURGE_STEP_MS, "purge phone outbox", clearPhones);
  await atMost(PURGE_STEP_MS, "purge history", clearControls);
  clearDriverInfo();
  await purgeDeviceCache();
}
