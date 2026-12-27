import type { ReactNode } from "react";
import { Siren } from "lucide-react";
import type { BoardSos, SosAlert } from "@/lib/types";
import { Badge, Card, cx } from "@/components/ui";
import { timeAgo, useNow } from "@/lib/hooks";
import { asDate, authorityLabel, boardTitle } from "./view";

export function CardShell({ tone, isNew, children }: { tone: SosAlert["status"]; isNew?: boolean; children: ReactNode }) {
  return (
    <Card className={cx("flex items-center gap-3 p-4 transition sm:gap-4", isNew && "animate-highlight")}>
      <span
        aria-hidden
        className={cx(
          "grid h-11 w-11 shrink-0 place-items-center rounded-xl",
          tone === "open" ? "bg-sos-50 text-sos-600" : tone === "taken" ? "bg-brand-50 text-brand-700" : "bg-ink-100 text-ink-500",
        )}
      >
        <Siren className="h-5 w-5" />
      </span>
      {children}
    </Card>
  );
}

export const since = (v: unknown) => {
  const at = asDate(v);
  return at ? timeAgo(at) : "à l'instant";
};

/** SOS libre : ville, heure, corps de contrôle et portée. Aucune donnée personnelle. */
export function BoardCard({ sos, isNew, action }: { sos: BoardSos; isNew?: boolean; action: ReactNode }) {
  useNow(30_000); // rafraîchit « il y a x min »
  const authority = authorityLabel(sos.authority);
  return (
    <CardShell tone="open" isNew={isNew}>
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-ink-900">{boardTitle(sos.ville)}</p>
        <p className="text-sm text-ink-500">
          {since(sos.createdAt)}
          {authority ? ` · ${authority}` : ""}
        </p>
        {sos.alertScope === "country" && (
          <Badge tone="warning" className="mt-1.5">
            Alerte nationale
          </Badge>
        )}
      </div>
      {action}
    </CardShell>
  );
}
