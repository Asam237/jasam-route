import { NavLink, Link, Outlet, useLocation } from "react-router-dom";
import { Home, History, Scale, ShieldCheck, User, WifiOff, Mic } from "lucide-react";
import { Logo } from "./Logo";
import { cx } from "./ui";
import { useAuth } from "@/lib/auth";
import { useOnline, useNow, formatDuration } from "@/lib/hooks";
import { useVigilance } from "@/sos/vigilance";
import { UpdatePrompt } from "./UpdatePrompt";
import { Suspense } from "react";
import { PageLoader } from "./PageLoader";

interface NavItem {
  to: string;
  label: string;
  icon: typeof Home;
  end?: boolean;
}

function useNavItems(): NavItem[] {
  const { role } = useAuth();
  const items: NavItem[] = [
    { to: "/", label: "Accueil", icon: Home, end: true },
    { to: "/historique", label: "Historique", icon: History },
  ];
  if (role === "lawyer" || role === "admin") items.push({ to: "/avocat", label: "SOS", icon: Scale });
  if (role === "admin") items.push({ to: "/admin", label: "Admin", icon: ShieldCheck });
  items.push({ to: "/profil", label: "Profil", icon: User });
  return items;
}

function OfflineBanner() {
  const online = useOnline();
  if (online) return null;
  return (
    <div className="animate-fade-in bg-ink-900 px-4 py-2 text-center text-sm font-medium text-white">
      <WifiOff className="mr-1.5 inline h-4 w-4 align-[-3px]" />
      Hors ligne · la recherche fonctionne, les envois partiront au retour du réseau
    </div>
  );
}

/** Rappel permanent quand un contrôle tourne et que l'on a quitté l'écran Vigilance. */
function ActiveControlPill() {
  const v = useVigilance();
  const now = useNow();
  const { pathname } = useLocation();
  if (v.phase === "idle" || v.phase === "starting" || pathname === "/vigilance") return null;
  return (
    <Link
      to="/vigilance"
      className={cx(
        "fixed left-1/2 z-40 flex min-h-12 -translate-x-1/2 animate-fade-up items-center gap-2 whitespace-nowrap rounded-full px-4 py-2.5 text-sm font-bold text-white shadow-lift",
        "bottom-[calc(76px+env(safe-area-inset-bottom))] md:bottom-6",
        v.sosId ? "bg-sos-700" : "bg-ink-900",
      )}
    >
      <span className={cx("h-2.5 w-2.5 animate-pulse rounded-full", v.sosId ? "bg-white" : "bg-sos-400")} aria-hidden />
      <Mic className="h-4 w-4" />
      {v.sosId ? "SOS en direct" : "Contrôle en cours"} · {formatDuration(now - (v.startedAt ?? now))}
    </Link>
  );
}

export function Layout() {
  const items = useNavItems();
  return (
    <div className="flex min-h-dvh flex-col bg-ink-50">
      <OfflineBanner />
      <header className="sticky top-0 z-30 border-b border-ink-100 bg-white pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4 sm:h-16 sm:px-6">
          <Link to="/" aria-label="Accueil JASAM-ROUTE" className="flex min-h-12 items-center rounded-xl">
            <Logo />
          </Link>
          <nav className="hidden items-center gap-1 md:flex" aria-label="Navigation principale">
            {items.map((it) => (
              <NavLink
                key={it.to}
                to={it.to}
                end={it.end}
                className={({ isActive }) =>
                  cx(
                    "flex min-h-11 items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-semibold transition-colors",
                    isActive ? "bg-ink-900 text-white" : "text-ink-600 hover:bg-ink-100 hover:text-ink-900",
                  )
                }
              >
                <it.icon className="h-4 w-4" />
                {it.label}
              </NavLink>
            ))}
          </nav>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 pb-28 pt-5 sm:px-6 sm:pt-8 md:pb-12">
        <Suspense fallback={<PageLoader />}>
          <Outlet />
        </Suspense>
      </main>

      <nav
        className="fixed inset-x-0 bottom-0 z-30 border-t border-ink-100 bg-white pb-[env(safe-area-inset-bottom)] md:hidden"
        aria-label="Navigation principale"
      >
        <div className="mx-auto flex max-w-md">
          {items.map((it) => (
            <NavLink
              key={it.to}
              to={it.to}
              end={it.end}
              className={({ isActive }) =>
                cx(
                  "flex min-h-12 flex-1 flex-col items-center gap-0.5 rounded-lg py-2.5 text-xs font-semibold transition-colors focus-visible:-outline-offset-2",
                  isActive ? "text-ink-900" : "text-ink-600",
                )
              }
            >
              {({ isActive }) => (
                <>
                  <span className={cx("rounded-full px-4 py-1 transition-colors duration-200", isActive && "bg-brand-100")}>
                    <it.icon className={cx("h-5 w-5", isActive && "text-brand-700")} />
                  </span>
                  {it.label}
                </>
              )}
            </NavLink>
          ))}
        </div>
      </nav>

      <ActiveControlPill />
      <UpdatePrompt />
    </div>
  );
}
