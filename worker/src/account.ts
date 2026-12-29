/** Suppression d'un compte, option B (décision du 2026-12-27) : SOS détachés, ouverts clos, audio conservé. */
import { dossierUrl, send } from "./alerts";
import type { Ctx } from "./env";
import { logError } from "./http";
import { putBackAll } from "./sos";
import { withDeadline } from "./sosAlert";

export async function deleteAccount(c: Ctx) {
  const { db, user } = c;
  // Avocat : plus d'accès ni d'alerte, puis ses dossiers en cours retournent au tableau.
  await db.prepare("UPDATE lawyers SET verifie = 0, disponible = 0 WHERE uid = ?").bind(user.uid).run();
  await putBackAll(c, user.uid, "account_deletion");

  const { results: taken } = await db.prepare(
    "SELECT s.id, u.telegram_id FROM sos s JOIN users u ON u.uid = s.lawyer_id WHERE s.driver_id = ? AND s.status = 'taken' AND s.lawyer_id <> ?1 LIMIT 20",
  ).bind(user.uid).all<{ id: string; telegram_id: string | null }>();

  await db.batch([
    db.prepare(
      `UPDATE sos SET driver_id = '', driver_nom = '', driver_telephone = '', plaque = '', lat = NULL, lng = NULL, accuracy = NULL,
         closed_at = CASE WHEN status = 'open' THEN ?2 ELSE closed_at END, status = CASE WHEN status = 'open' THEN 'closed' ELSE status END
       WHERE driver_id = ?1`,
    ).bind(user.uid, c.now),
    db.prepare("DELETE FROM lawyers WHERE uid = ?").bind(user.uid),
    db.prepare("DELETE FROM users WHERE uid = ?").bind(user.uid),
    // Compte jamais écrit : son jeton est tout de même fermé.
    db.prepare("INSERT INTO sessions (token_hash, uid, created_at, revoked) VALUES (?, ?, ?, 1) ON CONFLICT DO NOTHING").bind(user.tokenHash, user.uid, c.now),
    db.prepare("UPDATE sessions SET revoked = 1 WHERE uid = ?").bind(user.uid),
  ]);
  c.publish("board", "admin", ...taken.map((t) => `sos:${t.id}`));
  // Au mieux : un message perdu n'annule pas la suppression.
  c.later(Promise.all(taken.map((t) => t.telegram_id && withDeadline(
    send(c.env, t.telegram_id, "Le conducteur d'un de vos dossiers a supprimé son compte.", { text: "Ouvrir le dossier", url: dossierUrl(c.env, t.id) }),
  ).catch((e) => logError("Lawyer notice failed", e)))));
  return { ok: true };
}
