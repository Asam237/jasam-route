import { z } from "zod";
import { alertSos } from "./alerts";
import { getAudio, maxAudioBytes, putAudio } from "./audio";
import { knownCity } from "./audience";
import { ensureRegistered } from "./auth";
import { sha256 } from "./crypto";
import type { Ctx, User } from "./env";
import { ApiError, denied, missing, readBody } from "./http";
import { DRIVER_RELEASE_COOLDOWN_MS } from "./limits";

const AUTHORITIES = ["POLICE", "GENDARMERIE", "POLICE_MUNI"] as const;
export const PHONE = /^\+?[0-9]{8,15}$/;

export interface SosRow {
  id: string; driver_id: string; driver_nom: string; driver_telephone: string; plaque: string; ville: string; authority: string | null;
  status: "open" | "taken" | "closed"; lawyer_id: string | null; lawyer_nom: string | null; lawyer_telephone: string | null;
  lat: number | null; lng: number | null; accuracy: number | null; created_at: number; client_created_at: number | null;
  alert_scope: string | null; notified_at: number | null; notified_count: number | null; taken_at: number | null; opened_at: number | null;
  closed_at: number | null; live_ended_at: number | null; last_driver_release_at: number | null; excluded?: string | null;
}

const SELECT = `SELECT s.*, (SELECT GROUP_CONCAT(e.lawyer_id) FROM sos_excluded e WHERE e.sos_id = s.id) AS excluded FROM sos s`;

/** Mêmes noms que `SosAlert` (src/lib/types.ts). */
export const toSos = (r: SosRow) => ({
  id: r.id, driverId: r.driver_id, driverNom: r.driver_nom, driverTelephone: r.driver_telephone, plaque: r.plaque, ville: r.ville,
  authority: r.authority, status: r.status, lawyerId: r.lawyer_id, lawyerNom: r.lawyer_nom, lawyerTelephone: r.lawyer_telephone,
  position: r.lat === null || r.lng === null ? null : { latitude: r.lat, longitude: r.lng }, positionAccuracy: r.accuracy,
  createdAt: r.created_at, clientCreatedAt: r.client_created_at, notifiedAt: r.notified_at, notifiedCount: r.notified_count, alertScope: r.alert_scope,
  takenAt: r.taken_at, openedAt: r.opened_at, closedAt: r.closed_at, liveEndedAt: r.live_ended_at,
  excludedLawyerIds: r.excluded ? r.excluded.split(",") : [], lastDriverReleaseAt: r.last_driver_release_at,
});

export const readSos = (db: D1Database, id: string) => db.prepare(`${SELECT} WHERE s.id = ?`).bind(id).first<SosRow>();

const isDriver = (u: User, s: SosRow) => s.driver_id !== "" && s.driver_id === u.uid;
const isAssigned = (u: User, s: SosRow) => s.lawyer_id === u.uid && u.role !== "driver";
export const sosTopics = (s: Pick<SosRow, "id" | "driver_id" | "lawyer_id">) => [`sos:${s.id}`, s.driver_id && `user:${s.driver_id}`, s.lawyer_id && `user:${s.lawyer_id}`];

async function load(c: Ctx, allowed: (u: User, s: SosRow) => boolean): Promise<SosRow> {
  const sos = await readSos(c.db, c.params[0]);
  // Même réponse pour « absent » et « interdit » : l'existence d'un dossier n'est pas révélée.
  if (!sos || !allowed(c.user, sos)) throw denied("Ce dossier n'est pas le vôtre ou n'existe pas.");
  return sos;
}

/** Relit puis renvoie le dossier, et prévient les écrans concernés. */
async function changed(c: Ctx, id: string, ...topics: string[]) {
  const sos = (await readSos(c.db, id))!;
  c.publish(...sosTopics(sos), ...topics);
  return toSos(sos);
}

// ---------- Conducteur ----------
const clipped = (max: number) => z.string().transform((s) => s.slice(0, max)).catch("");
const Position = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracy: z.number().min(0).max(10_000_000).nullable().catch(null) });

/** Un champ mal formé est vidé, jamais refusé : rien ne doit empêcher un SOS de partir. */
const CreateBody = z.object({
  driverNom: clipped(80), driverTelephone: clipped(20), plaque: clipped(16), ville: clipped(40),
  authority: z.enum(AUTHORITIES).nullable().catch(null),
  position: Position.nullable().catch(null),
  clientCreatedAt: z.number().int().nullable().catch(null),
});

/** Rejouable : l'identifiant vient du téléphone, une réponse perdue ne crée pas de doublon. */
export async function createSos(c: Ctx) {
  const id = c.params[0];
  const b = await readBody(c.req, CreateBody);
  await ensureRegistered(c);
  const inserted = await c.db.prepare(
    `INSERT INTO sos (id, driver_id, driver_nom, driver_telephone, plaque, ville, authority, lat, lng, accuracy, created_at, client_created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
  ).bind(id, c.user.uid, b.driverNom, b.driverTelephone, b.plaque, knownCity(b.ville) ?? "", b.authority,
    b.position?.lat ?? null, b.position?.lng ?? null, b.position?.accuracy ?? null, c.now, b.clientCreatedAt).run();
  const sos = await readSos(c.db, id);
  if (!sos || sos.driver_id !== c.user.uid) throw denied();
  if (inserted.meta.changes > 0) {
    c.publish(...sosTopics(sos), "board");
    c.later(alertSos(c.env, c.publish, id, c.now));
  }
  return toSos(sos);
}

const PatchBody = z.strictObject({
  position: Position.optional(),
  driverTelephone: z.string().regex(PHONE).optional(),
  liveEnded: z.literal(true).optional(),
});

/** Position et fin du direct : acceptées même après clôture. Numéro : tant que le dossier n'est pas clos (Q6). */
export async function patchSos(c: Ctx) {
  const b = await readBody(c.req, PatchBody);
  const sos = await load(c, isDriver);
  if (b.driverTelephone && b.driverTelephone !== sos.driver_telephone) {
    const r = await c.db.prepare("UPDATE sos SET driver_telephone = ? WHERE id = ? AND driver_id = ? AND status <> 'closed'")
      .bind(b.driverTelephone, sos.id, c.user.uid).run();
    if (!r.meta.changes) throw new ApiError("failed-precondition", "Ce dossier est clos.");
  }
  if (b.position) {
    await c.db.prepare("UPDATE sos SET lat = ?, lng = ?, accuracy = ? WHERE id = ? AND driver_id = ?")
      .bind(b.position.lat, b.position.lng, b.position.accuracy, sos.id, c.user.uid).run();
  }
  if (b.liveEnded) await c.db.prepare("UPDATE sos SET live_ended_at = ? WHERE id = ? AND live_ended_at IS NULL").bind(c.now, sos.id).run();
  return changed(c, sos.id);
}

const HASH = /^[0-9a-f]{64}$/;
const ChunkMeta = z.object({
  sha256: z.string().regex(HASH), prevSha256: z.string().regex(HASH).nullable(),
  recordedAt: z.number().int().positive(), durationMs: z.number().int().min(0).max(3_600_000),
  mimeType: z.string().regex(/^audio\/[a-z0-9.+-]+(;.*)?$/i).max(80), ext: z.string().regex(/^[a-z0-9]{1,8}$/),
  interruptedAfter: z.literal("reload").nullish(),
});

/** Audio et fiche en une requête. L'empreinte est recalculée ici ; un segment enregistré ne change plus. */
export async function putChunk(c: Ctx) {
  const seq = Number(c.params[1]);
  let meta: z.infer<typeof ChunkMeta>;
  try {
    meta = ChunkMeta.parse(JSON.parse(c.req.headers.get("X-Segment") ?? ""));
  } catch {
    throw new ApiError("invalid-argument", "Segment mal décrit.");
  }
  // Refuser sans lire coupe la connexion : le téléphone croirait à une panne. Réservé aux envois démesurés.
  if (Number(c.req.headers.get("Content-Length") ?? 0) > 20_000_000) throw new ApiError("invalid-argument", "Segment trop volumineux.");
  const sos = await load(c, isDriver);
  const existing = () => c.db.prepare("SELECT sha256 FROM chunks WHERE sos_id = ? AND seq = ?").bind(sos.id, seq).first<{ sha256: string }>();
  const same = (row: { sha256: string } | null) => {
    if (row && row.sha256 !== meta.sha256) throw new ApiError("conflict", "Un autre segment porte déjà ce numéro.");
    return !!row;
  };
  if (same(await existing())) return { ok: true };

  const data = await c.req.arrayBuffer();
  if (!data.byteLength || data.byteLength > maxAudioBytes(c.env)) throw new ApiError("invalid-argument", "Segment vide ou trop volumineux.");
  if ((await sha256(data)) !== meta.sha256) throw new ApiError("invalid-argument", "Segment altéré pendant l'envoi.");
  const path = `audio/${sos.id}/${String(seq).padStart(5, "0")}-${meta.sha256.slice(0, 16)}.${meta.ext}`;
  // Le fichier d'abord : une fiche ne désigne jamais un audio absent.
  await putAudio(c.env, path, data, meta.mimeType);
  await c.db.prepare(
    `INSERT INTO chunks (sos_id, seq, sha256, prev_sha256, recorded_at, uploaded_at, size, mime, path, duration_ms, interrupted_after)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
  ).bind(sos.id, seq, meta.sha256, meta.prevSha256, meta.recordedAt, c.now, data.byteLength, meta.mimeType, path, meta.durationMs, meta.interruptedAfter ?? null).run();
  same(await existing());
  c.publish(`sos:${sos.id}`);
  return { ok: true };
}

export async function mySos(c: Ctx) {
  const { results } = await c.db.prepare(`${SELECT} WHERE s.driver_id = ? ORDER BY s.created_at DESC LIMIT 50`).bind(c.user.uid).all<SosRow>();
  return results.map(toSos);
}

// ---------- Lecture partagée ----------
export const getSos = async (c: Ctx) => toSos(await load(c, (u, s) => isDriver(u, s) || isAssigned(u, s) || u.role === "admin"));

/** L'audio reste réservé au conducteur et à la personne qui a pris le dossier (Q3, Q4). */
const mayListen = (u: User, s: SosRow) => isDriver(u, s) || isAssigned(u, s);

interface ChunkRow {
  seq: number; sha256: string; prev_sha256: string | null; recorded_at: number; uploaded_at: number; size: number; mime: string; path: string;
  duration_ms: number; interrupted_after: string | null;
}

export async function listChunks(c: Ctx) {
  const sos = await load(c, mayListen);
  const { results } = await c.db.prepare("SELECT * FROM chunks WHERE sos_id = ? ORDER BY seq").bind(sos.id).all<ChunkRow>();
  return results.map((r) => ({
    id: String(r.seq).padStart(5, "0"), seq: r.seq, storagePath: r.path, sha256: r.sha256, prevSha256: r.prev_sha256, recordedAt: r.recorded_at,
    uploadedAt: r.uploaded_at, size: r.size, mimeType: r.mime, durationMs: r.duration_ms, interruptedAfter: r.interrupted_after,
  }));
}

export async function chunkAudio(c: Ctx) {
  const sos = await load(c, mayListen);
  const row = await c.db.prepare("SELECT path, mime FROM chunks WHERE sos_id = ? AND seq = ?").bind(sos.id, Number(c.params[1])).first<{ path: string; mime: string }>();
  const body = row && (await getAudio(c.env, row.path));
  if (!body) throw missing("Fichier introuvable.");
  return new Response(body, { headers: { "Content-Type": row.mime, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Disposition": "attachment" } });
}

// ---------- Avocat ----------
function requireLawyer(c: Ctx) {
  if (c.user.role === "driver") throw denied("Votre compte avocat n'est pas validé.");
}

/** Avant la prise : quatre champs, aucune donnée personnelle. */
const toBoard = (r: Pick<SosRow, "id" | "ville" | "authority" | "alert_scope" | "created_at">) => ({
  id: r.id, ville: r.ville, authority: r.authority, alertScope: r.alert_scope, createdAt: r.created_at,
});
const BOARD = "SELECT id, ville, authority, alert_scope, created_at FROM sos WHERE status = 'open'";

export async function board(c: Ctx) {
  requireLawyer(c);
  const size = Math.min(Math.max(Number(c.url.searchParams.get("size")) || 30, 1), 300);
  const { results } = await c.db.prepare(`${BOARD} AND (ville = ?1 OR ville = '' OR alert_scope = 'country') ORDER BY created_at DESC LIMIT ?2`)
    .bind(c.url.searchParams.get("ville") ?? "", size + 1).all<SosRow>();
  return { list: results.slice(0, size).map(toBoard), hasMore: results.length > size };
}

export async function boardEntry(c: Ctx) {
  requireLawyer(c);
  const row = await c.db.prepare(`${BOARD} AND id = ?`).bind(c.params[0]).first<SosRow>();
  return row ? toBoard(row) : null;
}

export async function assigned(c: Ctx) {
  requireLawyer(c);
  const { results } = await c.db.prepare(`${SELECT} WHERE s.lawyer_id = ? ORDER BY s.created_at DESC LIMIT 50`).bind(c.user.uid).all<SosRow>();
  return results.map(toSos);
}

/** Une seule écriture conditionnelle : le premier gagne. L'identité vient de la fiche, jamais du téléphone. */
export async function takeSos(c: Ctx) {
  requireLawyer(c);
  const id = c.params[0];
  const fiche = await c.db.prepare("SELECT nom, telephone, verifie FROM lawyers WHERE uid = ?").bind(c.user.uid).first<{ nom: string; telephone: string }>();
  const taken = await c.db.prepare(
    `UPDATE sos SET status = 'taken', lawyer_id = ?1, lawyer_nom = ?2, lawyer_telephone = ?3, taken_at = ?4, opened_at = NULL, unanswered_alerted_at = NULL
     WHERE id = ?5 AND status = 'open' AND lawyer_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM sos_excluded e WHERE e.sos_id = ?5 AND e.lawyer_id = ?1)
       AND (?6 = 1 OR EXISTS (SELECT 1 FROM lawyers l WHERE l.uid = ?1 AND l.verifie = 1))`,
  ).bind(c.user.uid, fiche?.nom ?? c.user.name ?? "Administrateur", fiche?.telephone ?? "", c.now, id, c.user.role === "admin" ? 1 : 0).run();
  if (!taken.meta.changes) {
    throw new ApiError("already-taken", "Vous ne pouvez pas prendre ce SOS : un autre avocat l'a pris ou il a été clos, ou bien ce dossier vous a été retiré et vous ne pouvez plus le reprendre.");
  }
  await c.db.prepare("INSERT INTO audit (type, sos_id, actor, lawyer_id, at) VALUES ('take', ?, ?, ?, ?)").bind(id, c.user.role, c.user.uid, c.now).run();
  return changed(c, id, "board");
}

export async function openSos(c: Ctx) {
  const sos = await load(c, isAssigned);
  await c.db.prepare("UPDATE sos SET opened_at = ? WHERE id = ? AND lawyer_id = ? AND opened_at IS NULL").bind(c.now, sos.id, c.user.uid).run();
  return changed(c, sos.id);
}

export async function closeSos(c: Ctx) {
  const sos = await load(c, (u, s) => isDriver(u, s) || (isAssigned(u, s) && s.status !== "open"));
  await c.db.prepare("UPDATE sos SET status = 'closed', closed_at = ? WHERE id = ? AND status <> 'closed' AND (driver_id = ?3 OR lawyer_id = ?3)")
    .bind(c.now, sos.id, c.user.uid).run();
  return changed(c, sos.id, "board");
}

/** Clôture par un admin d'un SOS manifestement faux, après vérification humaine. */
export async function closeFalseSos(c: Ctx) {
  if (c.user.role !== "admin") throw denied("Réservé aux administrateurs.");
  const id = c.params[0];
  if (!(await readSos(c.db, id))) throw missing("SOS introuvable.");
  const r = await c.db.prepare("UPDATE sos SET status = 'closed', closed_at = ? WHERE id = ? AND status <> 'closed'").bind(c.now, id).run();
  if (!r.meta.changes) return { closed: false };
  await c.db.prepare("INSERT INTO audit (type, sos_id, actor, actor_uid, at) VALUES ('close_false', ?, 'admin', ?, ?)").bind(id, c.user.uid, c.now).run();
  await changed(c, id, "board");
  return { closed: true };
}

const timeInCameroon = (ms: number) => new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Douala" }).format(ms);

/**
 * Le dossier redevient libre, sans son avocat, et l'alerte repart. Tout est écrit ensemble ou pas du tout.
 * false : le dossier avait déjà changé.
 */
export async function putBack(c: Ctx, sos: SosRow, by: "driver" | "lawyer" | "admin" | "retirement" | "account_deletion"): Promise<boolean> {
  const still = "EXISTS (SELECT 1 FROM sos WHERE id = ?1 AND status = 'taken' AND lawyer_id = ?2)";
  const results = await c.db.batch([
    c.db.prepare(`INSERT OR IGNORE INTO sos_excluded (sos_id, lawyer_id) SELECT ?1, ?2 WHERE ${still}`).bind(sos.id, sos.lawyer_id),
    // Le conducteur est déjà désigné par le SOS : son identifiant n'est pas recopié.
    c.db.prepare(`INSERT INTO audit (type, sos_id, actor, actor_uid, lawyer_id, at) SELECT 'release', ?1, ?3, ?4, ?2, ?5 WHERE ${still}`)
      .bind(sos.id, sos.lawyer_id, by, by === "admin" ? c.user.uid : null, c.now),
    c.db.prepare(
      `UPDATE sos SET status = 'open', lawyer_id = NULL, lawyer_nom = NULL, lawyer_telephone = NULL, taken_at = NULL, opened_at = NULL,
         notified_at = NULL, notified_count = NULL, alert_started_at = NULL, unanswered_alerted_at = NULL,
         last_driver_release_at = COALESCE(?3, last_driver_release_at) WHERE id = ?1 AND status = 'taken' AND lawyer_id = ?2`,
    ).bind(sos.id, sos.lawyer_id, by === "driver" ? c.now : null),
  ]);
  if (!results[2].meta.changes) return false;
  c.publish(...sosTopics(sos), "board");
  c.later(alertSos(c.env, c.publish, sos.id, c.now));
  return true;
}

export async function releaseSos(c: Ctx) {
  const sos = await load(c, (u, s) => isDriver(u, s) || isAssigned(u, s) || u.role === "admin");
  if (sos.status === "open") return { released: false };
  if (sos.status !== "taken" || !sos.lawyer_id) throw new ApiError("failed-precondition", "Ce dossier est clos.");
  const by = c.user.role === "admin" ? "admin" : isDriver(c.user, sos) ? "driver" : "lawyer";
  // D3 : seul le conducteur est limité.
  if (by === "driver" && sos.last_driver_release_at) {
    const retryAt = sos.last_driver_release_at + DRIVER_RELEASE_COOLDOWN_MS;
    if (c.now < retryAt) {
      // Minute supérieure : à l'heure affichée, la demande passe.
      const shown = timeInCameroon(Math.ceil(retryAt / 60_000) * 60_000);
      throw new ApiError("resource-exhausted", `Vous pourrez demander un autre avocat à partir de ${shown}.`, { retryAt });
    }
  }
  return { released: await putBack(c, sos, by) };
}

/** Dossiers en cours d'un avocat écarté ou qui supprime son compte (D1). */
export async function putBackAll(c: Ctx, lawyerId: string, by: "retirement" | "account_deletion") {
  const { results } = await c.db.prepare("SELECT * FROM sos WHERE lawyer_id = ? AND status = 'taken'").bind(lawyerId).all<SosRow>();
  for (const sos of results) await putBack(c, sos, by);
}

// ---------- Notes : lisibles et modifiables par leur seul auteur, assigné au dossier ----------
export async function getNote(c: Ctx) {
  const sos = await load(c, isAssigned);
  const row = await c.db.prepare("SELECT text FROM notes WHERE sos_id = ? AND lawyer_id = ?").bind(sos.id, c.user.uid).first<{ text: string }>();
  return { text: row?.text ?? null };
}

export async function putNote(c: Ctx) {
  const { text } = await readBody(c.req, z.strictObject({ text: z.string().max(4000) }));
  const sos = await load(c, isAssigned);
  await c.db.prepare("INSERT INTO notes (sos_id, lawyer_id, text, updated_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT DO UPDATE SET text = ?3, updated_at = ?4")
    .bind(sos.id, c.user.uid, text, c.now).run();
  return { ok: true };
}
