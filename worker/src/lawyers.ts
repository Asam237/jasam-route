import { z } from "zod";
import { CITIES } from "./audience";
import type { Ctx } from "./env";
import { ApiError, denied, missing, readBody } from "./http";
import { PHONE, putBackAll } from "./sos";

interface LawyerRow {
  uid: string; nom: string; telephone: string; ville: string; barreau: string; verifie: number; disponible: number;
  created_at: number; verified_at: number | null;
}

const toLawyer = (r: LawyerRow) => ({
  uid: r.uid, nom: r.nom, telephone: r.telephone, ville: r.ville, barreau: r.barreau, verifie: !!r.verifie, disponible: !!r.disponible,
  createdAt: r.created_at, verifiedAt: r.verified_at,
});

export async function myFiche(c: Ctx) {
  const row = await c.db.prepare("SELECT * FROM lawyers WHERE uid = ?").bind(c.user.uid).first<LawyerRow>();
  return row ? toLawyer(row) : null;
}

const phone = z.string().regex(PHONE);
const ApplyBody = z.strictObject({ nom: z.string().trim().min(2).max(80), telephone: phone, ville: z.enum(CITIES), barreau: z.string().trim().min(1).max(40) });

export async function apply(c: Ctx) {
  // Les alertes arrivent sur ce compte Telegram.
  if (!c.user.telegramId) throw denied("Connectez-vous avec Telegram pour faire une demande.");
  const b = await readBody(c.req, ApplyBody);
  const r = await c.db.prepare("INSERT INTO lawyers (uid, nom, telephone, ville, barreau, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
    .bind(c.user.uid, b.nom, b.telephone, b.ville, b.barreau, c.now).run();
  if (!r.meta.changes) throw new ApiError("failed-precondition", "Une demande existe déjà pour ce compte.");
  c.publish(`user:${c.user.uid}`, "admin");
  return { ok: true };
}

/** Nom et numéro au barreau : vérifiés par l'équipe, non modifiables par l'intéressé. */
const UpdateBody = z.strictObject({ telephone: phone.optional(), ville: z.enum(CITIES).optional(), disponible: z.boolean().optional() });

export async function updateFiche(c: Ctx) {
  const b = await readBody(c.req, UpdateBody);
  const r = await c.db.prepare(
    `UPDATE lawyers SET telephone = COALESCE(?1, telephone), ville = COALESCE(?2, ville), disponible = COALESCE(?3, disponible)
     WHERE uid = ?4 AND (verifie = 1 OR COALESCE(?3, 0) = 0)`,
  ).bind(b.telephone ?? null, b.ville ?? null, b.disponible === undefined ? null : Number(b.disponible), c.user.uid).run();
  if (!r.meta.changes) throw new ApiError("failed-precondition", "Votre compte avocat n'est pas validé.");
  c.publish(`user:${c.user.uid}`, "admin");
  return { ok: true };
}

// ---------- Admin ----------
export function requireAdmin(c: Ctx) {
  if (c.user.role !== "admin") throw denied("Réservé aux administrateurs.");
}

export async function listLawyers(c: Ctx) {
  requireAdmin(c);
  const { results } = await c.db.prepare("SELECT * FROM lawyers ORDER BY created_at DESC LIMIT 200").all<LawyerRow>();
  return results.map(toLawyer);
}

export async function verifyLawyer(c: Ctx) {
  requireAdmin(c);
  const { approve } = await readBody(c.req, z.strictObject({ approve: z.boolean() }));
  const uid = c.params[0];
  const row = await c.db.prepare("SELECT * FROM lawyers WHERE uid = ?").bind(uid).first<LawyerRow>();
  if (!row) throw missing("Demande introuvable.");
  if (approve) await c.db.prepare("UPDATE lawyers SET verifie = 1, verified_at = ? WHERE uid = ?").bind(c.now, uid).run();
  // Jamais validé : la demande est retirée. Validé : l'accès est coupé d'abord, puis ses dossiers sont rendus.
  else if (!row.verified_at) await c.db.prepare("DELETE FROM lawyers WHERE uid = ?").bind(uid).run();
  else {
    await c.db.prepare("UPDATE lawyers SET verifie = 0, disponible = 0 WHERE uid = ?").bind(uid).run();
    await putBackAll(c, uid, "retirement");
  }
  await c.db.prepare("INSERT INTO audit (type, actor, actor_uid, lawyer_id, at) VALUES (?, 'admin', ?, ?, ?)").bind(approve ? "verify" : "retire", c.user.uid, uid, c.now).run();
  c.publish(`user:${uid}`, "admin");
  return { ok: true };
}
