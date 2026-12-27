import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { firebaseConfigured } from "./config";
import type { Role, UserProfile } from "./types";
import type { SessionUser } from "./session";
import { reportError } from "./errors";
import { bindDriverInfo, cacheProfile, forgetAccountCopy, subscribeDriverInfo } from "./driverInfo";

type SessionModule = typeof import("./session");

interface AuthState {
  ready: boolean;
  configured: boolean;
  user: SessionUser | null;
  role: Role;
  profile: UserProfile | null;
  /** true si l'utilisateur a un compte e-mail (pas seulement anonyme). */
  hasAccount: boolean;
  session: () => Promise<SessionModule>;
}

const AuthContext = createContext<AuthState | null>(null);

let sessionPromise: Promise<SessionModule> | null = null;
const loadSession = () => (sessionPromise ??= import("./session"));

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(!firebaseConfigured);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [role, setRole] = useState<Role>("driver");
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const lastClaimsAt = useRef<number | null>(null);
  const roleRef = useRef(role);
  roleRef.current = role;
  const lastUid = useRef<string | null>(null);

  useEffect(() => {
    if (!firebaseConfigured) return;
    let unsubSession: (() => void) | undefined;
    let cancelled = false;

    // On laisse d'abord le premier écran s'afficher, puis on charge Firebase.
    const start = () =>
      loadSession()
        .then((s) => {
          if (cancelled) return;
          unsubSession = s.watchSession((u, r) => {
            setUser(u);
            setRole(r);
            setReady(true);
          });
        })
        .catch((err) => {
          reportError(err, "auth init");
          setReady(true);
        });

    const idle = (window as Window & { requestIdleCallback?: (cb: () => void) => number }).requestIdleCallback;
    if (idle) idle(start);
    else setTimeout(start, 50);

    return () => {
      cancelled = true;
      unsubSession?.();
    };
  }, []);

  // Profil Firestore + rafraîchissement des droits quand un admin change le rôle.
  useEffect(() => {
    // Jamais le profil d'un compte précédent sous le compte courant.
    setProfile(null);
    if (!user) {
      // Ne vaut pas au démarrage : seulement après un compte connecté dans cette session.
      if (lastUid.current) forgetAccountCopy(lastUid.current);
      lastUid.current = null;
      return;
    }
    const uid = user.uid;
    lastUid.current = uid;
    bindDriverInfo(uid);

    let unsub: (() => void) | undefined;
    let unsubInfo: (() => void) | undefined;
    let cancelled = false;
    let cancelRefresh: (() => void) | undefined;
    let latest: UserProfile | null = null;
    const sync = () =>
      void import("./db")
        .then((db) => (cancelled ? undefined : db.syncDriverInfo(uid, latest)))
        .catch((e) => reportError(e, "sync driver info"));

    lastClaimsAt.current = null;
    loadSession().then((s) => {
      if (cancelled) return;
      unsubInfo = subscribeDriverInfo(() => {
        bindDriverInfo(uid);
        if (latest) sync();
      });
      unsub = s.watchProfile(uid, (p) => {
        latest = p;
        setProfile(p);
        cacheProfile(uid, p);
        if (p) sync();
        // `role` et `claimsUpdatedAt` sont recopiés dans le profil par la Cloud Function setUserRole.
        const at = p?.claimsUpdatedAt?.toMillis() ?? 0;
        const mismatch = (p?.role ?? "driver") !== roleRef.current;
        if (at !== lastClaimsAt.current && (mismatch || lastClaimsAt.current !== null)) {
          cancelRefresh?.();
          // Retrait d'un avocat : la session est révoquée, ses envois en attente passent d'abord.
          if (roleRef.current === "lawyer" && (p?.role ?? "driver") === "driver") cancelRefresh = s.refreshClaimsWhenSent(uid);
          else s.refreshClaims().catch((e) => reportError(e, "refresh claims"));
        }
        lastClaimsAt.current = at;
      });
    });
    return () => {
      cancelled = true;
      unsub?.();
      unsubInfo?.();
      cancelRefresh?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid]);

  const session = useCallback(() => loadSession(), []);

  const value = useMemo<AuthState>(
    () => ({
      ready,
      configured: firebaseConfigured,
      user,
      role,
      profile,
      hasAccount: Boolean(user && !user.isAnonymous),
      session,
    }),
    [ready, user, role, profile, session],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth doit être utilisé dans <AuthProvider>");
  return ctx;
}
