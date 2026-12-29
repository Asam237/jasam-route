import { useEffect, useState } from "react";
import { useToast } from "@/components/toast";
import { useAuth } from "@/lib/auth";
import { takeSos, watchLawyer } from "@/lib/db";
import { humanError } from "@/lib/errors";
import type { LawyerProfile } from "@/lib/types";
import { canTake } from "./view";

/** Fiche de l'avocat connecté : `undefined` tant qu'elle n'est pas chargée. */
export function useLawyerFiche() {
  const { user } = useAuth();
  const [lawyer, setLawyer] = useState<LawyerProfile | null | undefined>(undefined);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    if (!user) return;
    return watchLawyer(user.uid, (l) => (setLawyer(l), setError(null)), (e) => {
      setError(e);
      setLawyer(null);
    });
  }, [user]);
  return { lawyer, error };
}

export function useTake(lawyer: LawyerProfile | null | undefined) {
  const { user, role } = useAuth();
  const toast = useToast();
  const [taking, setTaking] = useState<string | null>(null);
  const allowed = canTake(lawyer, role, user);

  const take = async (sosId: string): Promise<boolean> => {
    if (!allowed) return false;
    setTaking(sosId);
    try {
      await takeSos(sosId);
      toast.success("Dossier pris. Écoutez l'audio puis appelez le conducteur.");
      return true;
    } catch (err) {
      toast.error(humanError(err));
      return false;
    } finally {
      setTaking(null);
    }
  };

  /** Pourquoi le bouton est inactif, à afficher près de lui. */
  const blocked = allowed ? null : lawyer === undefined ? "Chargement de votre fiche…" : "Votre fiche avocat validée est nécessaire pour prendre un SOS.";

  return { take, taking, blocked };
}
