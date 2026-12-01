import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { firebaseConfigured } from "./config";
import type { Role, UserProfile } from "./types";
import type { SessionUser } from "./session";
import { reportError } from "./errors";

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
    if (!user) {
      setProfile(null);
      return;
    }
    let unsub: (() => void) | undefined;
    lastClaimsAt.current = null;
    loadSession().then((s) => {
      unsub = s.watchProfile(user.uid, (p) => {
        setProfile(p);
        // `role` et `claimsUpdatedAt` sont recopiés dans le profil par la Cloud Function setUserRole.
        const at = p?.claimsUpdatedAt?.toMillis() ?? 0;
        const mismatch = (p?.role ?? "driver") !== roleRef.current;
        if (at !== lastClaimsAt.current && (mismatch || lastClaimsAt.current !== null)) {
          s.refreshClaims().catch((e) => reportError(e, "refresh claims"));
        }
        lastClaimsAt.current = at;
      });
    });
    return () => unsub?.();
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
