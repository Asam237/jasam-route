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
import { doc, onSnapshot } from "firebase/firestore";
import { fb } from "./firebase";
import type { Role, UserProfile } from "./types";

export interface SessionUser {
  uid: string;
  email: string | null;
  isAnonymous: boolean;
}

const EMAIL_KEY = "jasam.loginEmail";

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
      cleanup();
      return;
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code !== "auth/credential-already-in-use" && code !== "auth/email-already-in-use" && code !== "auth/provider-already-linked") {
        throw err;
      }
    }
  }
  await signInWithEmailLink(auth, email, url);
  cleanup();

  function cleanup() {
    try {
      localStorage.removeItem(EMAIL_KEY);
    } catch {
      /* ignore */
    }
  }
}

export async function refreshClaims(): Promise<void> {
  const user = fb().auth.currentUser;
  if (user) await user.getIdToken(true);
}

export async function signOut(): Promise<void> {
  await fbSignOut(fb().auth);
}
