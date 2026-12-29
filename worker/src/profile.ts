import { z } from "zod";
import { knownCity } from "./audience";
import { ensureRegistered } from "./auth";
import type { Ctx } from "./env";
import { readBody } from "./http";

interface ProfileRow {
  nom: string | null; telephone: string | null; plaque: string | null; ville: string | null; ville_confirmee: string | null;
  consent_at: number | null; updated_at: number | null;
}

export async function me({ db, user }: Ctx) {
  const base = { uid: user.uid, anonymous: !user.telegramId, name: user.name, role: user.role };
  if (!user.registered) return { ...base, profile: null };
  const p = await db.prepare("SELECT nom, telephone, plaque, ville, ville_confirmee, consent_at, updated_at FROM users WHERE uid = ?")
    .bind(user.uid).first<ProfileRow>();
  if (!p?.updated_at) return { ...base, profile: null };
  const profile = Object.fromEntries(
    Object.entries({ nom: p.nom, telephone: p.telephone, plaque: p.plaque, ville: p.ville, villeConfirmee: p.ville_confirmee, consentAt: p.consent_at, updatedAt: p.updated_at })
      .filter(([, v]) => v !== null),
  );
  return { ...base, profile };
}

const city = z.string().max(40).refine((v) => v === "" || knownCity(v) !== null);
const ProfileBody = z.object({
  nom: z.string().max(80).optional(),
  telephone: z.string().max(20).optional(),
  plaque: z.string().max(16).optional(),
  ville: city.optional(),
  villeConfirmee: city.optional(),
  consent: z.boolean().optional(),
});

/** Un champ absent garde sa valeur. */
export async function saveProfile(c: Ctx) {
  const p = await readBody(c.req, ProfileBody);
  await ensureRegistered(c);
  await c.db.prepare(
    `UPDATE users SET nom = COALESCE(?, nom), telephone = COALESCE(?, telephone), plaque = COALESCE(?, plaque), ville = COALESCE(?, ville),
       ville_confirmee = COALESCE(?, ville_confirmee), consent_at = CASE WHEN ? THEN ? ELSE consent_at END, updated_at = ? WHERE uid = ?`,
  ).bind(p.nom ?? null, p.telephone ?? null, p.plaque ?? null, p.ville ?? null, p.villeConfirmee ?? null, p.consent ? 1 : 0, c.now, c.now, c.user.uid).run();
  c.publish(`user:${c.user.uid}`);
  return { ok: true };
}
