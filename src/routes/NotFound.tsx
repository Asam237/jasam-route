import { Link } from "react-router-dom";
import { Compass } from "lucide-react";
import { Button, EmptyState } from "@/components/ui";

export default function NotFound() {
  return (
    <EmptyState
      icon={<Compass className="h-6 w-6" />}
      title="Page introuvable"
      action={
        <Link to="/">
          <Button>Retour à l'accueil</Button>
        </Link>
      }
    >
      Le lien est peut-être incomplet.
    </EmptyState>
  );
}
