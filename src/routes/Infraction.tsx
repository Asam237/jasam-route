import { useMemo } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, FileQuestion } from "lucide-react";
import { useInfractionBase } from "@/legal/store";
import { enrich } from "@/legal/resolve";
import { isAuthorityKey } from "@/legal/authorities";
import { InfractionDetail } from "@/components/InfractionDetail";
import { AuthorityPicker } from "@/components/Search";
import { Button, EmptyState } from "@/components/ui";
import { useAuthority } from "@/legal/useAuthority";

export default function InfractionPage() {
  const { slug = "" } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const base = useInfractionBase();
  const [stored, setAuthority] = useAuthority();
  const fromUrl = params.get("agent");
  const authority = isAuthorityKey(fromUrl) && !stored ? fromUrl : stored;

  const inf = base.bySlug.get(slug);
  const resolved = useMemo(() => (inf ? enrich(inf, authority) : null), [inf, authority]);

  const back = () => (window.history.length > 1 ? navigate(-1) : navigate("/"));

  if (!resolved)
    return (
      <EmptyState
        icon={<FileQuestion className="h-6 w-6" />}
        title="Infraction introuvable"
        action={
          <Link to="/" className="inline-block rounded-xl">
            <Button tabIndex={-1}>Rechercher une infraction</Button>
          </Link>
        }
      >
        Elle a peut-être été renommée dans la dernière mise à jour.
      </EmptyState>
    );

  return (
    <div className="mx-auto max-w-2xl">
      <button type="button" onClick={back} className="mb-4 inline-flex min-h-11 items-center gap-1.5 rounded-lg pr-3 text-sm font-semibold text-ink-500 transition hover:text-ink-900">
        <ArrowLeft className="h-4 w-4" /> Retour
      </button>
      <div className="mb-5 rounded-2xl bg-white p-4 shadow-card">
        <p className="mb-2 text-sm font-semibold text-ink-500">Qui vous contrôle ? (pour vérifier sa compétence)</p>
        <AuthorityPicker value={authority} onChange={setAuthority} />
      </div>
      <InfractionDetail inf={resolved} />
    </div>
  );
}
