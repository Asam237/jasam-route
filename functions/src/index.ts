import { initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore, type DocumentReference } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";
import { getStorage } from "firebase-admin/storage";
import { setGlobalOptions, logger } from "firebase-functions/v2";
import { onDocumentCreated, onDocumentUpdated, onDocumentWritten } from "firebase-functions/v2/firestore";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { HttpsError, onCall, onRequest, type CallableRequest } from "firebase-functions/v2/https";
import { defineSecret, defineString } from "firebase-functions/params";
import { sendTelegram } from "./telegram.js";
import { runSosAlert } from "./sosAlert.js";
import { sanitizeInfraction } from "./infractions.js";
import { backfillBoard, handleSosWrite } from "./board.js";
import { errorCode, guard, requireDocId } from "./guard.js";
import { approveLawyer, rejectLawyer } from "./verification.js";
import { closeFalseSos as closeAsFalse, releaseSos as release, runRealert, wasReleased } from "./release.js";
import { alertDeps } from "./alertDeps.js";
import { deleteAccount } from "./account.js";
import { lostApproval, releaseDossiers } from "./retirement.js";
import { runWatch } from "./watch.js";
import { WATCH_SCHEDULE } from "./limits.js";
import { createLinkCode, parseUpdate, registerClientCode, secretMatches, unlinkTelegram as unlink } from "./telegramLink.js";
import { answerTelegram } from "./telegramReply.js";

initializeApp();
const db = getFirestore();

setGlobalOptions({ region: "europe-west1", maxInstances: 10 });

const TELEGRAM_BOT_TOKEN = defineSecret("TELEGRAM_BOT_TOKEN");
const TELEGRAM_WEBHOOK_SECRET = defineSecret("TELEGRAM_WEBHOOK_SECRET");
const APP_URL = defineString("APP_URL", { default: "https://jasam-route.pages.dev" });
const ADMIN_EMAILS = defineString("ADMIN_EMAILS", { default: "" });
const ADMIN_TELEGRAM_CHAT_ID = defineString("ADMIN_TELEGRAM_CHAT_ID", { default: "" });

type Role = "driver" | "lawyer" | "admin";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function requireAdmin(req: CallableRequest): string {
  if (!req.auth) throw new HttpsError("unauthenticated", "Connexion requise.");
  if (req.auth.token.role !== "admin") throw new HttpsError("permission-denied", "Réservé aux administrateurs.");
  return req.auth.uid;
}

/** Pose le rôle (custom claim) et le recopie dans le profil pour que le client rafraîchisse son jeton. */
async function setRole(uid: string, role: Role) {
  const user = await getAuth().getUser(uid);
  const claims = { ...(user.customClaims ?? {}) };
  if (role === "driver") delete claims.role;
  else claims.role = role;
  await getAuth().setCustomUserClaims(uid, claims);
  await db.doc(`users/${uid}`).set({ role, claimsUpdatedAt: FieldValue.serverTimestamp() }, { merge: true });
}

/** L'identifiant du SOS est créé sur le téléphone : il est encodé avant d'entrer dans le lien. */
const dossierUrl = (sosId: string) => `${APP_URL.value()}/avocat/dossier/${encodeURIComponent(sosId)}`;

// ---------------------------------------------------------------------------
// SOS : alerte Telegram des avocats disponibles de la ville, puis de tout le Cameroun
// ---------------------------------------------------------------------------

export const sosNotify = onDocumentCreated(
  { document: "sos_alerts/{sosId}", secrets: [TELEGRAM_BOT_TOKEN], retry: false, timeoutSeconds: 120 },
  async (event) => {
    const snap = event.data;
    if (!snap) return;
    const result = await runSosAlert(snap.data(), sosAlertDeps(snap.ref));
    if (result) logger.info("SOS notified", { sosId: snap.id, ...result });
  },
);

/** Relance après une remise à disposition : `sosNotify` ne réagit qu'à la création. */
export const sosRealert = onDocumentUpdated(
  { document: "sos_alerts/{sosId}", secrets: [TELEGRAM_BOT_TOKEN], retry: true, timeoutSeconds: 120 },
  async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    if (!event.data || !after || !wasReleased(before, after)) return;
    const result = await runRealert(after, sosAlertDeps(event.data.after.ref));
    if (result) logger.info("SOS notified again", { sosId: event.params.sosId, ...result });
  },
);

const sosAlertDeps = (ref: DocumentReference) =>
  alertDeps(db, ref, {
    token: TELEGRAM_BOT_TOKEN.value(),
    adminChat: ADMIN_TELEGRAM_CHAT_ID.value(),
    url: dossierUrl(ref.id),
    logError: (message, detail) => logger.warn(message, { sosId: ref.id, detail: String(detail) }),
  });

// ---------------------------------------------------------------------------
// SOS : tableau sans donnée personnelle, trace des prises (ne précède jamais l'alerte)
// ---------------------------------------------------------------------------

export const sosBoardSync = onDocumentWritten({ document: "sos_alerts/{sosId}", retry: true }, async (event) => {
  const sosId = event.params.sosId;
  try {
    await handleSosWrite(
      db,
      { sosId, before: event.data?.before.data(), after: event.data?.after.data() },
      { logError: (message, detail) => logger.warn(message, { sosId, code: errorCode(detail) }) },
    );
  } catch (e) {
    throw new Error(`sos_board sync failed (${errorCode(e)})`); // livré à nouveau
  }
});

/** Dossiers sans réponse et afflux de SOS. Planifiée : rien n'est ajouté sur le chemin d'un SOS. */
export const sosWatch = onSchedule(
  { schedule: WATCH_SCHEDULE, secrets: [TELEGRAM_BOT_TOKEN], maxInstances: 1, timeoutSeconds: 120 },
  async () => {
    const adminChat = ADMIN_TELEGRAM_CHAT_ID.value();
    await runWatch(db, {
      alertTeam: adminChat
        ? (message, sosId) =>
            sendTelegram(TELEGRAM_BOT_TOKEN.value(), adminChat, message, { text: "Voir", url: sosId ? dossierUrl(sosId) : APP_URL.value() })
        : undefined,
      logError: (message, detail) => logger.warn(message, { code: errorCode(detail) }),
    });
  },
);

/** À lancer une fois après le déploiement : fiches des SOS déjà ouverts. */
export const rebuildSosBoard = onCall({ timeoutSeconds: 540 }, async (req) => {
  requireAdmin(req);
  return guard("rebuildSosBoard", async () => {
    const result = await backfillBoard(db);
    logger.info("sos_board rebuilt", result);
    return result;
  });
});

/** Conducteur du SOS, avocat assigné ou admin : remettre un dossier pris à disposition. */
export const releaseSos = onCall<{ sosId?: unknown }>(async (req) => {
  if (!req.auth) throw new HttpsError("unauthenticated", "Connexion requise.");
  const { uid, token } = req.auth;
  const sosId = requireDocId(req.data?.sosId);
  return guard("releaseSos", async () => {
    const result = await release(db, sosId, { kind: "user", uid, role: token.role });
    logger.info("SOS release", { sosId, ...result });
    return { ok: true as const, ...result };
  });
});

export const closeFalseSos = onCall<{ sosId?: unknown }>(async (req) => {
  const adminUid = requireAdmin(req);
  const sosId = requireDocId(req.data?.sosId);
  return guard("closeFalseSos", async () => {
    const result = await closeAsFalse(db, sosId, adminUid);
    logger.info("False SOS closed", { sosId, by: adminUid, ...result });
    return { ok: true as const, ...result };
  });
});

// ---------------------------------------------------------------------------
// Webhook Telegram : un avocat relie son compte via /start <code>
// ---------------------------------------------------------------------------

export const telegramWebhook = onRequest({ secrets: [TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET], cors: false }, async (req, res) => {
  if (req.method !== "POST" || !secretMatches(req.get("X-Telegram-Bot-Api-Secret-Token"), TELEGRAM_WEBHOOK_SECRET.value())) {
    res.status(403).send("forbidden");
    return;
  }
  try {
    await answerTelegram(db, parseUpdate(req.body), (chatId, message) => sendTelegram(TELEGRAM_BOT_TOKEN.value(), chatId, message));
  } catch (e) {
    logger.error("Webhook error", { code: errorCode(e) });
  }
  res.status(200).send("ok"); // Telegram réessaie indéfiniment si on ne répond pas 200
});

/** Nouveau code de liaison (« Relier Telegram » ou « Changer de Telegram »). */
export const createTelegramLink = onCall(async (req) => {
  if (!req.auth) throw new HttpsError("unauthenticated", "Connexion requise.");
  const uid = req.auth.uid;
  return guard("createTelegramLink", () => createLinkCode(db, uid));
});

export const unlinkTelegram = onCall(async (req) => {
  if (!req.auth) throw new HttpsError("unauthenticated", "Connexion requise.");
  const uid = req.auth.uid;
  return guard("unlinkTelegram", async () => {
    await unlink(db, uid);
    return { ok: true as const };
  });
});

/** Date les codes que les anciens clients écrivent sur leur fiche. */
export const telegramCodeRegistry = onDocumentWritten({ document: "lawyers/{uid}", retry: true }, async (event) => {
  try {
    await registerClientCode(
      db,
      event.params.uid,
      event.data?.before.get("telegramLinkCode"),
      event.data?.after.get("telegramLinkCode"),
      Date.parse(event.time),
    );
  } catch (e) {
    throw new Error(`Telegram code registration failed (${errorCode(e)})`); // livré à nouveau
  }
});

// ---------------------------------------------------------------------------
// Admin : publication de la base d'infractions (fichier JSON public mis en cache par les téléphones)
// ---------------------------------------------------------------------------

export const publishInfractions = onCall(async (req) => {
  requireAdmin(req);
  const snap = await db.collection("infractions").get();
  const infractions = snap.docs.map((d) => sanitizeInfraction(d.id, d.data())).filter((x) => x !== null);
  if (infractions.length === 0) throw new HttpsError("failed-precondition", "Aucune infraction valide à publier.");

  const metaRef = db.doc("meta/infractions");
  const version = await db.runTransaction(async (tx) => {
    const cur = await tx.get(metaRef);
    const next = ((cur.get("version") as number | undefined) ?? 0) + 1;
    tx.set(metaRef, { version: next, count: infractions.length, publishedAt: FieldValue.serverTimestamp(), publishedBy: req.auth!.uid });
    return next;
  });

  const file = getStorage().bucket().file("public/infractions.json");
  await file.save(JSON.stringify({ version, publishedAt: new Date().toISOString(), infractions }), {
    contentType: "application/json; charset=utf-8",
    resumable: false,
    metadata: { cacheControl: "no-cache, max-age=0" },
  });

  logger.info("Infractions published", { version, count: infractions.length });
  return { version, count: infractions.length };
});

// ---------------------------------------------------------------------------
// Admin : validation / retrait d'un avocat
// ---------------------------------------------------------------------------

export const verifyLawyer = onCall<{ uid?: unknown; approve?: unknown }>(async (req) => {
  const adminUid = requireAdmin(req);
  const uid = requireDocId(req.data?.uid);
  const approve = req.data?.approve;
  if (typeof approve !== "boolean") throw new HttpsError("invalid-argument", "Décision manquante.");

  return guard("verifyLawyer", async () => {
    await (approve ? approveLawyer : rejectLawyer)(db, getAuth(), uid);
    logger.info("Lawyer verification", { uid, approve, by: adminUid });
    return { ok: true as const };
  });
});

/**
 * D1 : déclenchée par la fiche, donc aussi après un retrait fait hors de `verifyLawyer`, et relivrée
 * après une interruption. La remise au tableau relance l'alerte (`sosRealert`).
 */
export const lawyerRetired = onDocumentWritten({ document: "lawyers/{uid}", retry: true, timeoutSeconds: 300 }, async (event) => {
  if (!lostApproval(event.data?.before.data(), event.data?.after.data())) return;
  try {
    const released = await releaseDossiers(db, event.params.uid, "retirement");
    logger.info("Retired lawyer cases released", { released });
  } catch (e) {
    throw new Error(`Case release failed (${errorCode(e)})`); // livré à nouveau
  }
});

// ---------------------------------------------------------------------------
// Bootstrap : un e-mail listé dans ADMIN_EMAILS devient administrateur
// ---------------------------------------------------------------------------

export const claimAdmin = onCall(async (req) => {
  if (!req.auth) throw new HttpsError("unauthenticated", "Connexion requise.");
  const email = (req.auth.token.email ?? "").toLowerCase();
  const allowed = ADMIN_EMAILS.value()
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (!email || !req.auth.token.email_verified || !allowed.includes(email)) {
    throw new HttpsError("permission-denied", "Cette adresse n'est pas autorisée comme administrateur.");
  }
  await setRole(req.auth.uid, "admin");
  logger.info("Admin claimed", { uid: req.auth.uid });
  return { ok: true as const };
});

// ---------------------------------------------------------------------------
// Droit à l'effacement (loi n° 2024/017)
// ---------------------------------------------------------------------------

export const deleteMyAccount = onCall({ secrets: [TELEGRAM_BOT_TOKEN], timeoutSeconds: 300 }, async (req) => {
  if (!req.auth) throw new HttpsError("unauthenticated", "Connexion requise.");
  const uid = req.auth.uid;
  return guard("deleteMyAccount", async () => {
    const counts = await deleteAccount(db, getAuth(), uid, {
      notifyLawyer: async (lawyerId, sosId) => {
        const chatId = (await db.doc(`lawyers/${lawyerId}`).get()).get("telegramChatId");
        if (typeof chatId !== "string" || !chatId) return;
        await sendTelegram(TELEGRAM_BOT_TOKEN.value(), chatId, "Le conducteur d'un de vos dossiers a supprimé son compte.", {
          text: "Ouvrir le dossier",
          url: dossierUrl(sosId),
        });
      },
      logError: (message, detail) => logger.warn(message, { code: errorCode(detail) }),
    });
    logger.info("Account deleted", counts); // compteurs seulement, sans identifiant
    return { ok: true as const };
  });
});
