import { useCallback, useState } from "react";
import { isAuthorityKey, type AuthorityKey } from "./authorities";
import { setAuthority as setVigilanceAuthority, useVigilance } from "@/sos/vigilance";

const KEY = "jasam.authority";

function read(): AuthorityKey | null {
  try {
    const v = sessionStorage.getItem(KEY);
    return isAuthorityKey(v) ? v : null;
  } catch {
    return null;
  }
}

/** Autorité qui contrôle (Police, Gendarmerie, Municipale), partagée entre l'accueil et le contrôle en cours. */
export function useAuthority(): [AuthorityKey | null, (k: AuthorityKey | null) => void] {
  const v = useVigilance();
  const [local, setLocal] = useState<AuthorityKey | null>(read);
  const active = v.phase !== "idle";

  const set = useCallback(
    (k: AuthorityKey | null) => {
      setLocal(k);
      try {
        if (k) sessionStorage.setItem(KEY, k);
        else sessionStorage.removeItem(KEY);
      } catch {
        /* ignore */
      }
      if (active) setVigilanceAuthority(k);
    },
    [active],
  );

  return [active ? v.authority : local, set];
}
