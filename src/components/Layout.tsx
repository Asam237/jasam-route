import { NavLink, Link, Outlet } from "react-router-dom";
import { Home, History, Scale, ShieldCheck, User, WifiOff } from "lucide-react";
import { Logo } from "./Logo";
import { cx } from "./ui";
import { useAuth } from "@/lib/auth";
import { useOnline, useNow } from "@/lib/hooks";
import { useVigilance } from "@/sos/vigilance";
import { useSosProgress } from "@/sos/useSosProgress";
import { ControlBar, controlBarStatus } from "./ControlBar";
import { UpdatePrompt } from "./UpdatePrompt";
import { Suspense, useSyncExternalStore } from "react";
import { useNotice } from "./notice";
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

/** Rappel permanent hors de l'écran de contrôle (Layout n'habille pas `/vigilance`). */
function ActiveControlBar() {
  const v = useVigilance();
  const now = useNow();
  const { view } = useSosProgress(v.sosId);
  const status = controlBarStatus(v, view?.state);
  if (!status) return null;
  return <ControlBar status={status} elapsedMs={v.startedAt === null ? undefined : now - v.startedAt} />;
}

/** Point de rupture `md` : la barre n'est montée qu'à un seul des deux emplacements. */
const DESKTOP = "(min-width: 768px)";
const subscribeDesktop = (onChange: () => void) => {
  const query = window.matchMedia(DESKTOP);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};
const useDesktop = () => useSyncExternalStore(subscribeDesktop, () => window.matchMedia(DESKTOP).matches);

export function Layout() {
  const items = useNavItems();
  // La barre est aussi affichée pour un contrôle interrompu : sa place est réservée de même.
  const barShown = controlBarStatus(useVigilance(), null) !== null;
  const desktop = useDesktop();
  useNotice();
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
        {barShown && desktop && <ActiveControlBar />}
      </header>

      {/* La barre de contrôle mobile est fixe : sa hauteur (48 px) est ajoutée en bas du contenu. */}
      <main className={cx("mx-auto w-full max-w-5xl flex-1 px-4 pt-5 sm:px-6 sm:pt-8 md:pb-12", barShown ? "pb-40" : "pb-28")}>
        <Suspense fallback={<PageLoader />}>
          <Outlet />
        </Suspense>
      </main>

      <div className="fixed inset-x-0 bottom-0 z-30 md:hidden">
        {barShown && !desktop && <ActiveControlBar />}
        <nav
          className="border-t border-ink-100 bg-white pb-[env(safe-area-inset-bottom)]"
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
      </div>

      <UpdatePrompt />
    </div>
  );
}
