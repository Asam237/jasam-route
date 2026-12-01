import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { Lock, ServerOff } from "lucide-react";
import { useAuth } from "@/lib/auth";
import type { Role } from "@/lib/types";
import { EmptyState, Button } from "./ui";
import { PageLoader } from "./PageLoader";
import { Link } from "react-router-dom";

export function RequireRole({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const { ready, configured, hasAccount, role } = useAuth();
  const location = useLocation();

  if (!configured)
    return (
      <EmptyState icon={<ServerOff className="h-6 w-6" />} title="Serveur non configuré">
        Cet espace nécessite la connexion au serveur JASAM-ROUTE.
      </EmptyState>
    );
  if (!ready) return <PageLoader />;
  if (!hasAccount) return <Navigate to={`/connexion?next=${encodeURIComponent(location.pathname)}`} replace />;
  if (!roles.includes(role))
    return (
      <EmptyState
        icon={<Lock className="h-6 w-6" />}
        title="Accès réservé"
        action={
          <Link to="/profil">
            <Button variant="outline">Aller au profil</Button>
          </Link>
        }
      >
        {roles.includes("lawyer")
          ? "Cet espace est réservé aux avocats partenaires vérifiés. Vous pouvez faire une demande depuis votre profil."
          : "Cet espace est réservé à l'équipe JASAMTECH."}
      </EmptyState>
    );
  return <>{children}</>;
}
