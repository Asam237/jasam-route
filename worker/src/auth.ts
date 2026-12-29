import { z } from "zod";
import { adminIds, type Ctx, type Env, type Role, type User } from "./env";
import { ApiError, readBody } from "./http";
import { randomCode, randomHex, sha256 } from "./crypto";

/** Jeton créé par le téléphone : le SOS part en une seule requête, sans inscription préalable. */
const ANONYMOUS = /^a[0-9a-f]{64}$/;
const SESSION = /^[at][0-9a-f]{64}$/;
export const LOGIN_CODE_TTL_MS = 10 * 60 * 1000;

const signedOut = () => new ApiError("unauthenticated", "Votre session n'est plus valable. Reconnectez-vous.");

/** Même calcul que le téléphone (src/lib/session.ts), qui connaît ainsi son identifiant hors ligne. */
export const anonymousUid = async (token: string) => (await sha256(`uid:${token}`)).slice(0, 28);

export function readToken(req: Request): string | null {
  const bearer = req.headers.get("Authorization")?.match(/^Bearer (.+)$/)?.[1];
  // Un navigateur ne peut pas ajouter d'en-tête à une WebSocket : le jeton passe par le sous-protocole.
  return bearer ?? req.headers.get("Sec-WebSocket-Protocol")?.split(",").map((s) => s.trim())[1] ?? null;
}

interface SessionRow {
  revoked: number;
  uid: string | null;
  telegram_id: string | null;
  telegram_name: string | null;
  is_admin: number | null;
  verifie: number | null;
}

/** Le rôle est relu en base à chaque requête : un retrait prend effet immédiatement. */
export async function authenticate(env: Env, token: string | null): Promise<User> {
  if (!token || !SESSION.test(token)) throw signedOut();
  const tokenHash = await sha256(token);
  const row = await env.DB.prepare(
    `SELECT s.revoked, u.uid, u.telegram_id, u.telegram_name, u.is_admin, l.verifie
     FROM sessions s LEFT JOIN users u ON u.uid = s.uid LEFT JOIN lawyers l ON l.uid = s.uid WHERE s.token_hash = ?`,
  ).bind(tokenHash).first<SessionRow>();
  if (!row) {
    if (!ANONYMOUS.test(token)) throw signedOut();
    return { uid: await anonymousUid(token), telegramId: null, name: null, role: "driver", registered: false, tokenHash };
  }
  if (row.revoked || !row.uid) throw signedOut();
  // Retiré de la configuration : plus admin, sans autre geste.
  const isAdmin = !!row.is_admin && !!row.telegram_id && adminIds(env).includes(row.telegram_id);
  const role: Role = isAdmin ? "admin" : row.verifie ? "lawyer" : "driver";
  return { uid: row.uid, telegramId: row.telegram_id, name: row.telegram_name, role, registered: true, tokenHash };
}

/** Écrit le compte anonyme à sa première écriture. Deux requêtes simultanées donnent le même compte. */
export async function ensureRegistered({ db, user, now }: Pick<Ctx, "db" | "user" | "now">): Promise<void> {
  if (user.registered) return;
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO users (uid, created_at) VALUES (?, ?)").bind(user.uid, now),
    db.prepare("INSERT OR IGNORE INTO sessions (token_hash, uid, created_at) VALUES (?, ?, ?)").bind(user.tokenHash, user.uid, now),
  ]);
  user.registered = true;
}

/** Code à usage unique, envoyé dans la conversation privée Telegram de la personne. Un seul actif à la fois. */
export async function createLoginCode(db: D1Database, telegramId: string, name: string, now: number): Promise<string> {
  const code = randomCode();
  await db.prepare(
    `INSERT INTO login_codes (code_hash, telegram_id, telegram_name, expires_at) VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT (telegram_id) DO UPDATE SET code_hash = ?1, telegram_name = ?3, expires_at = ?4`,
  ).bind(await sha256(code), telegramId, name.slice(0, 80), now + LOGIN_CODE_TTL_MS).run();
  return code;
}

const LoginBody = z.object({ code: z.string().max(40) });

/** Le compte anonyme garde ses SOS s'il est rattaché ; sinon, ouverture du compte existant. */
export async function login(c: Ctx) {
  const { code } = await readBody(c.req, LoginBody);
  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const used = await c.db.prepare("DELETE FROM login_codes WHERE code_hash = ? AND expires_at > ? RETURNING telegram_id, telegram_name")
    .bind(await sha256(clean), c.now).first<{ telegram_id: string; telegram_name: string | null }>();
  if (!used) throw new ApiError("invalid-argument", "Ce code n'est pas valable ou a expiré. Demandez-en un nouveau au bot.");

  const existing = await c.db.prepare("SELECT uid FROM users WHERE telegram_id = ?").bind(used.telegram_id).first<{ uid: string }>();
  if (!existing && !c.user.telegramId) {
    await ensureRegistered(c);
    await c.db.prepare("UPDATE users SET telegram_id = ?, telegram_name = ? WHERE uid = ?").bind(used.telegram_id, used.telegram_name, c.user.uid).run();
    return { uid: c.user.uid, token: null };
  }
  if (existing?.uid === c.user.uid) return { uid: c.user.uid, token: null };

  const uid = existing?.uid ?? randomHex(14);
  const token = `t${randomHex(32)}`;
  await c.db.batch([
    c.db.prepare("INSERT INTO users (uid, telegram_id, telegram_name, created_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (uid) DO UPDATE SET telegram_name = ?3")
      .bind(uid, used.telegram_id, used.telegram_name, c.now),
    c.db.prepare("INSERT INTO sessions (token_hash, uid, created_at) VALUES (?, ?, ?)").bind(await sha256(token), uid, c.now),
  ]);
  return { uid, token };
}

export async function logout(c: Ctx) {
  if (c.user.registered) await c.db.prepare("UPDATE sessions SET revoked = 1 WHERE token_hash = ?").bind(c.user.tokenHash).run();
  return { ok: true };
}

export async function claimAdmin(c: Ctx) {
  if (!c.user.telegramId || !adminIds(c.env).includes(c.user.telegramId)) {
    throw new ApiError("permission-denied", "Ce compte Telegram n'est pas autorisé comme administrateur.");
  }
  await c.db.prepare("UPDATE users SET is_admin = 1 WHERE uid = ?").bind(c.user.uid).run();
  c.publish(`user:${c.user.uid}`);
  return { ok: true };
}
