import {
  EmailAuthProvider,
  isSignInWithEmailLink,
  linkWithCredential,
  onIdTokenChanged,
  sendSignInLinkToEmail,
  signInAnonymously,
  signInWithEmailLink,
  signOut as fbSignOut,
  type User,
} from "firebase/auth";
import { clearIndexedDbPersistence, doc, onSnapshot, terminate } from "firebase/firestore";
import { clearAllControls } from "@/audio/controlBuffer";
import { clearQueue, listPendingChunks, listPendingSos, onQueueChange } from "@/audio/queue";
import { clearPhones, listPhones, onPhoneOutboxChange } from "@/sos/phoneOutbox";
import { clearDriverInfo } from "./driverInfo";
import { reportError } from "./errors";
import { clearControls } from "./history";
import { fb } from "./firebase";
import type { Role, UserProfile } from "./types";

export interface SessionUser {
  uid: string;
  email: string | null;
  isAnonymous: boolean;
}

const EMAIL_KEY = "jasam.loginEmail";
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

function forgetLoginEmail() {
  try {
    localStorage.removeItem(EMAIL_KEY);
  } catch {
    /* stockage indisponible */
  }
}

function readRole(claims: Record<string, unknown>): Role {
  const r = claims.role;
  return r === "admin" || r === "lawyer" ? r : "driver";
}

export function watchSession(cb: (user: SessionUser | null, role: Role) => void): () => void {
  const { auth } = fb();
  return onIdTokenChanged(auth, async (user) => {
    if (!user) return cb(null, "driver");
    try {
      const token = await user.getIdTokenResult();
      cb({ uid: user.uid, email: user.email, isAnonymous: user.isAnonymous }, readRole(token.claims));
    } catch {
      cb({ uid: user.uid, email: user.email, isAnonymous: user.isAnonymous }, "driver");
    }
  });
}

export function watchProfile(uid: string, cb: (p: UserProfile | null) => void): () => void {
  const { db } = fb();
  return onSnapshot(
    doc(db, "users", uid),
    (snap) => cb(snap.exists() ? (snap.data() as UserProfile) : null),
    () => cb(null),
  );
}

/** Garantit un utilisateur Firebase. Crée un compte anonyme si besoin (le SOS ne doit jamais attendre une inscription). */
export async function ensureUser(): Promise<User> {
  const { auth } = fb();
  await auth.authStateReady();
  if (auth.currentUser) return auth.currentUser;
  const cred = await signInAnonymously(auth);
  return cred.user;
}

export async function sendLoginLink(email: string): Promise<void> {
  const { auth } = fb();
  await sendSignInLinkToEmail(auth, email, {
    url: `${window.location.origin}/connexion/fin`,
    handleCodeInApp: true,
  });
  try {
    localStorage.setItem(EMAIL_KEY, email);
  } catch {
    /* stockage indisponible : l'e-mail sera redemandé */
  }
}

export function isLoginLink(url: string): boolean {
  return isSignInWithEmailLink(fb().auth, url);
}

export function rememberedEmail(): string | null {
  try {
    return localStorage.getItem(EMAIL_KEY);
  } catch {
    return null;
  }
}

export async function completeLogin(url: string, email: string): Promise<void> {
  const { auth } = fb();
  await auth.authStateReady();
  const current = auth.currentUser;

  if (current?.isAnonymous) {
    // On rattache l'e-mail au compte anonyme pour conserver l'historique des SOS.
    try {
      await linkWithCredential(current, EmailAuthProvider.credentialWithLink(email, url));
      forgetLoginEmail();
      return;
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code !== "auth/credential-already-in-use" && code !== "auth/email-already-in-use" && code !== "auth/provider-already-linked") {
        throw err;
      }
    }
  }
  // Changement de compte : ce qui est lié au compte actuel ne pourra plus partir ensuite.
  if (auth.currentUser) await atMost(FLUSH_MS, "flush before login", sendPending);
  await signInWithEmailLink(auth, email, url);
  forgetLoginEmail();
  // Reprend ce qui attendait le retour de ce compte.
  void sendPending().catch((e) => reportError(e, "flush after login"));
}

export async function refreshClaims(): Promise<void> {
  const user = fb().auth.currentUser;
  if (user) await user.getIdToken(true);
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
  const uid = fb().auth.currentUser?.uid;
  const [sos, chunks, phones] = await Promise.all([listPendingSos(), listPendingChunks(), listPhones()]);
  const others = new Set(sos.filter((s) => s.synced && s.uid && s.uid !== uid).map((s) => s.sosId));
  return {
    sos: sos.filter((s) => !s.synced).length,
    segments: chunks.length,
    phones: phones.filter((p) => p.state === "pending").length,
    otherAccountSegments: chunks.filter((c) => others.has(c.sosId)).length,
  };
}

/** Reste-t-il quelque chose que seul le compte `uid` peut envoyer ? */
async function waitingFor(uid: string): Promise<boolean> {
  const [sos, phones] = await Promise.all([listPendingSos(), listPhones()]);
  return (
    sos.some((s) => !s.uid || s.uid === uid) || phones.some((p) => p.state === "pending" && (!p.uid || p.uid === uid))
  );
}

/**
 * Retrait d'un avocat : le serveur révoque sa session, et rafraîchir le jeton la fermerait aussitôt.
 * On attend que ses propres envois soient partis (le jeton actuel reste accepté jusqu'à une heure, sans
 * aucun accès d'avocat : les règles lisent sa fiche). Rend la fonction d'annulation.
 */
export function refreshClaimsWhenSent(uid: string): () => void {
  let stopped = false;
  let stopQueue: (() => void) | undefined;
  let stopPhones: (() => void) | undefined;
  const stop = () => {
    stopped = true;
    stopQueue?.();
    stopPhones?.();
  };
  const check = async () => {
    try {
      if (stopped || (await waitingFor(uid)) || stopped) return;
      stop();
      await refreshClaims();
    } catch (err) {
      reportError(err, "refresh claims");
    }
  };
  stopQueue = onQueueChange(() => void check());
  stopPhones = onPhoneOutboxChange(() => void check());
  void sendPending().catch((e) => reportError(e, "flush before refresh"));
  void check();
  return stop;
}

/**
 * Tente d'abord l'envoi, puis déconnecte. Efface le numéro jamais envoyé (Q7) ; les SOS et l'audio
 * en attente restent sur le téléphone.
 */
export async function signOut(): Promise<void> {
  if (navigator.onLine) await atMost(FLUSH_MS, "flush before logout", sendPending);
  await fbSignOut(fb().auth);
  clearDriverInfo();
  forgetLoginEmail();
  await atMost(PURGE_STEP_MS, "clear phone outbox", clearPhones);
}

/**
 * Efface les dossiers gardés sur le téléphone (cache Firestore et cartes), puis recharge l'application :
 * Firestore est inutilisable après sa fermeture. À appeler après `signOut`, jamais pendant un contrôle.
 */
export async function purgeDeviceCache(): Promise<void> {
  const { db } = fb();
  await atMost(PURGE_STEP_MS, "purge firestore", async () => {
    await terminate(db);
    await clearIndexedDbPersistence(db);
  });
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
  await atMost(PURGE_STEP_MS, "purge sign out", () => fbSignOut(fb().auth));
  await atMost(PURGE_STEP_MS, "purge controls", clearAllControls);
  await atMost(PURGE_STEP_MS, "purge queue", () => clearQueue(keep));
  await atMost(PURGE_STEP_MS, "purge phone outbox", clearPhones);
  await atMost(PURGE_STEP_MS, "purge history", clearControls);
  clearDriverInfo();
  forgetLoginEmail();
  await purgeDeviceCache();
}
