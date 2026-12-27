import { useEffect } from "react";
import { useToast } from "./toast";

/** Message affiché après le rechargement qui suit une déconnexion ou une suppression de compte. */
const NOTICE_KEY = "jasam.notice";

export function setNotice(text: string) {
  try {
    sessionStorage.setItem(NOTICE_KEY, text);
  } catch {
    /* stockage indisponible : pas de message */
  }
}

export function useNotice() {
  const toast = useToast();
  useEffect(() => {
    try {
      const text = sessionStorage.getItem(NOTICE_KEY);
      if (!text) return;
      sessionStorage.removeItem(NOTICE_KEY);
      toast.success(text);
    } catch {
      /* stockage indisponible */
    }
  }, [toast]);
}
