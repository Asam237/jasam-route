/** Base d'infractions : modification par l'admin, publication vers les téléphones. */
import { z } from "zod";
import type { Ctx } from "./env";
import { ApiError, readBody } from "./http";
import { sanitizeInfraction } from "./infractions";
import { requireAdmin } from "./lawyers";

const Infraction = z.looseObject({ slug: z.string().regex(/^[a-z0-9-]{1,120}$/), libelle: z.string().min(1).max(200) });
type Row = { slug: string; data: string };
const parse = (r: Row) => ({ ...(JSON.parse(r.data) as Record<string, unknown>), slug: r.slug });

export async function listInfractions(c: Ctx) {
  requireAdmin(c);
  return (await c.db.prepare("SELECT slug, data FROM infractions ORDER BY libelle").all<Row>()).results.map(parse);
}

export async function saveInfractions(c: Ctx) {
  requireAdmin(c);
  const { list } = await readBody(c.req, z.strictObject({ list: z.array(Infraction).min(1).max(500) }));
  const clean = list.map((i) => sanitizeInfraction(i.slug, i));
  if (clean.includes(null)) throw new ApiError("invalid-argument", "Une fiche est incomplète : libellé, domaine et amende sont obligatoires.");
  // Une seule requête pour toute la liste : l'offre gratuite limite leur nombre.
  await c.db.prepare(
    `INSERT INTO infractions (slug, libelle, data, updated_at) SELECT value ->> 'slug', value ->> 'libelle', value, ?2 FROM json_each(?1) WHERE true
     ON CONFLICT (slug) DO UPDATE SET libelle = excluded.libelle, data = excluded.data, updated_at = excluded.updated_at`,
  ).bind(JSON.stringify(clean), c.now).run();
  c.publish("admin");
  return { ok: true };
}

export async function deleteInfraction(c: Ctx) {
  requireAdmin(c);
  await c.db.prepare("DELETE FROM infractions WHERE slug = ?").bind(c.params[0]).run();
  c.publish("admin");
  return { ok: true };
}

interface Published {
  version: number;
  publishedAt: string;
  infractions: unknown[];
}
const readPublished = async (db: D1Database) => (await db.prepare("SELECT value FROM kv WHERE key = 'published'").first<{ value: string }>())?.value ?? null;

export async function publishInfractions(c: Ctx) {
  requireAdmin(c);
  const infractions = (await c.db.prepare("SELECT slug, data FROM infractions ORDER BY slug").all<Row>()).results.map(parse);
  if (!infractions.length) throw new ApiError("failed-precondition", "Aucune infraction valide à publier.");
  const previous = await readPublished(c.db);
  const file: Published = { version: (previous ? (JSON.parse(previous) as Published).version : 0) + 1, publishedAt: new Date(c.now).toISOString(), infractions };
  await c.db.prepare("INSERT OR REPLACE INTO kv (key, value) VALUES ('published', ?)").bind(JSON.stringify(file)).run();
  c.publish("admin");
  return { version: file.version, count: infractions.length };
}

export async function publishMeta(c: Ctx) {
  requireAdmin(c);
  const text = await readPublished(c.db);
  if (!text) return null;
  const file = JSON.parse(text) as Published;
  return { version: file.version, count: file.infractions.length, publishedAt: Date.parse(file.publishedAt) };
}

/** Lecture publique, gardée quelques minutes par les téléphones. */
export async function publicInfractions(db: D1Database): Promise<Response> {
  const text = await readPublished(db);
  return new Response(text ?? "null", {
    status: text ? 200 : 404,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff" },
  });
}
