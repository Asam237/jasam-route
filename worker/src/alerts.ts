/** Alerte des avocats, relance et surveillance. Rien ici ne précède ni ne conditionne l'enregistrement d'un SOS. */
import { adminIds, type Env } from "./env";
import { logError } from "./http";
import { SOS_PER_HOUR_ALERT, UNANSWERED_AFTER_MS, UNANSWERED_ALERT_THRESHOLD } from "./limits";
import { runSosAlert, withDeadline } from "./sosAlert";
import { sendTelegram } from "./telegram";

export type Publish = (...topics: (string | null | undefined | false)[]) => void;

/**
 * L'offre gratuite limite une exécution à 50 requêtes sortantes. Les disponibles sont pris au hasard :
 * personne n'est écarté systématiquement.
 */
export const MAX_CONTACTED = 20;
/** Une alerte commencée et sans résultat après ce délai a été interrompue : la tâche planifiée la reprend. */
const ALERT_STALE_MS = 90_000;

export const send = (env: Env, chatId: string, text: string, button?: { text: string; url: string }) =>
  sendTelegram(env.TELEGRAM_BOT_TOKEN, chatId, text, button, env.TELEGRAM_API);

export const dossierUrl = (env: Env, sosId: string) => `${env.APP_URL}/avocat/dossier/${encodeURIComponent(sosId)}`;

/** Chaque administrateur reçoit le message ; il suffit qu'un envoi réussisse. */
async function alertTeam(env: Env, text: string, url: string) {
  await Promise.any(adminIds(env).map((id) => withDeadline(send(env, id, text, { text: "Voir", url }))));
}

/** Sans effet si le SOS n'est plus libre, est déjà alerté, ou est en cours d'alerte ailleurs. */
export async function alertSos(env: Env, publish: Publish, sosId: string, now = Date.now()): Promise<void> {
  const db = env.DB;
  const claimed = await db.prepare(
    `UPDATE sos SET alert_started_at = ?1 WHERE id = ?2 AND status = 'open' AND notified_at IS NULL
       AND (alert_started_at IS NULL OR alert_started_at < ?1 - ${ALERT_STALE_MS}) RETURNING ville, authority, status`,
  ).bind(now, sosId).first<Record<string, unknown>>();
  if (!claimed) return;

  const url = dossierUrl(env, sosId);
  await runSosAlert(claimed, {
    readSos: async () => {
      const row = await db.prepare("SELECT status, ville, authority, alert_scope, notified_at FROM sos WHERE id = ?").bind(sosId).first<Record<string, unknown>>();
      return row ? { ...row, alertScope: row.alert_scope, notifiedAt: row.notified_at } : undefined;
    },
    findLawyers: async (city) => {
      const { results } = await db.prepare(
        `SELECT l.uid AS id, u.telegram_id AS telegramChatId FROM lawyers l JOIN users u ON u.uid = l.uid
         WHERE l.verifie = 1 AND l.disponible = 1 AND u.telegram_id IS NOT NULL AND (?1 IS NULL OR l.ville = ?1)
           AND NOT EXISTS (SELECT 1 FROM sos_excluded e WHERE e.sos_id = ?2 AND e.lawyer_id = l.uid)
         ORDER BY RANDOM() LIMIT ${MAX_CONTACTED}`,
      ).bind(city, sosId).all<{ id: string; telegramChatId: string }>();
      return results;
    },
    send: (chatId, text) => send(env, chatId, text, { text: "Ouvrir le dossier", url }),
    sendAdmin: adminIds(env).length ? (text) => alertTeam(env, text, url) : undefined,
    writeCountryScope: async () => {
      await db.prepare("UPDATE sos SET alert_scope = 'country' WHERE id = ?").bind(sosId).run();
      publish("board", `sos:${sosId}`);
    },
    writeResult: async (scope, count) => {
      await db.prepare("UPDATE sos SET alert_scope = ?, notified_at = ?, notified_count = ? WHERE id = ?").bind(scope, Date.now(), count, sosId).run();
      publish("board", `sos:${sosId}`);
    },
    logError,
  }, new Date(now));
}

/** Filet de sécurité : reprend une alerte interrompue avant sa fin. */
export async function resumeAlerts(env: Env, publish: Publish, now: number): Promise<void> {
  const { results } = await env.DB.prepare(
    `SELECT id FROM sos WHERE status = 'open' AND notified_at IS NULL AND COALESCE(alert_started_at, created_at) < ? ORDER BY created_at DESC LIMIT 1`,
  ).bind(now - ALERT_STALE_MS).all<{ id: string }>();
  for (const { id } of results) await alertSos(env, publish, id, now);
}

/** D4 : une alerte par avocat au seuil, puis seulement quand un nouveau dossier sans réponse s'ajoute. */
export async function checkUnanswered(env: Env, now: number): Promise<void> {
  const cutoff = now - UNANSWERED_AFTER_MS;
  const { results } = await env.DB.prepare(
    `SELECT lawyer_id, COUNT(*) AS total, MAX(CASE WHEN unanswered_alerted_at IS NULL THEN id END) AS fresh FROM sos
     WHERE status = 'taken' AND opened_at IS NULL AND taken_at <= ? GROUP BY lawyer_id HAVING total >= ? AND fresh IS NOT NULL LIMIT 3`,
  ).bind(cutoff, UNANSWERED_ALERT_THRESHOLD).all<{ lawyer_id: string; total: number; fresh: string }>();
  for (const r of results) {
    if (!adminIds(env).length) return logError("No admin for unanswered cases", r.total);
    const minutes = UNANSWERED_AFTER_MS / 60_000;
    await alertTeam(env, `⚠️ Un avocat a ${r.total} dossiers pris et non ouverts depuis plus de ${minutes} minutes.`, dossierUrl(env, r.fresh));
    await env.DB.prepare("UPDATE sos SET unanswered_alerted_at = ? WHERE lawyer_id = ? AND status = 'taken' AND opened_at IS NULL AND taken_at <= ?")
      .bind(now, r.lawyer_id, cutoff).run();
  }
}

/** D5 : une alerte par épisode, sans jamais bloquer un SOS. */
export async function checkFlood(env: Env, now: number): Promise<void> {
  const count = (await env.DB.prepare("SELECT COUNT(*) AS n FROM sos WHERE created_at > ?").bind(now - 3_600_000).first<{ n: number }>())?.n ?? 0;
  const active = !!(await env.DB.prepare("SELECT 1 FROM kv WHERE key = 'sos_flood'").first());
  if (count < SOS_PER_HOUR_ALERT) {
    if (active) await env.DB.prepare("DELETE FROM kv WHERE key = 'sos_flood'").run();
    return;
  }
  if (active) return;
  if (!adminIds(env).length) return logError("No admin for SOS flood", count);
  // Marqué après l'envoi : un échec est retenté au passage suivant.
  await alertTeam(env, `⚠️ Afflux de SOS : ${count} en une heure.`, env.APP_URL);
  await env.DB.prepare("INSERT OR REPLACE INTO kv (key, value) VALUES ('sos_flood', ?)").bind(String(now)).run();
}

export async function runScheduled(env: Env, publish: Publish, now: number): Promise<void> {
  const steps = [resumeAlerts(env, publish, now), env.DB.prepare("DELETE FROM login_codes WHERE expires_at < ?").bind(now).run()];
  if (Math.floor(now / 60_000) % 5 === 0) steps.push(checkUnanswered(env, now), checkFlood(env, now));
  for (const r of await Promise.allSettled(steps)) if (r.status === "rejected") logError("Scheduled step failed", r.reason);
}
