import { initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";
import { getStorage } from "firebase-admin/storage";
import { setGlobalOptions, logger } from "firebase-functions/v2";
import { onDocumentCreated } from "firebase-functions/v2/firestore";
import { HttpsError, onCall, onRequest, type CallableRequest } from "firebase-functions/v2/https";
import { defineSecret, defineString } from "firebase-functions/params";
import { sendTelegram } from "./telegram.js";
import { runSosAlert } from "./sosAlert.js";
import { knownCity } from "./audience.js";
import { sanitizeInfraction } from "./infractions.js";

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

// ---------------------------------------------------------------------------
// SOS : alerte Telegram des avocats disponibles de la ville, puis de tout le Cameroun
// ---------------------------------------------------------------------------

export const sosNotify = onDocumentCreated(
  { document: "sos_alerts/{sosId}", secrets: [TELEGRAM_BOT_TOKEN], retry: false, timeoutSeconds: 120 },
  async (event) => {
    const snap = event.data;
    if (!snap) return;
    const token = TELEGRAM_BOT_TOKEN.value();
    const adminChat = ADMIN_TELEGRAM_CHAT_ID.value();
    // L'identifiant est créé sur le téléphone : il est encodé avant d'entrer dans le lien.
    const url = `${APP_URL.value()}/avocat/dossier/${encodeURIComponent(snap.id)}`;

    const result = await runSosAlert(snap.data(), {
      readSos: async () => (await snap.ref.get()).data(),
      findLawyers: async (city) => {
        let query = db.collection("lawyers").where("verifie", "==", true).where("disponible", "==", true);
        if (city) query = query.where("ville", "==", city);
        return (await query.get()).docs.map((d) => ({ id: d.id, telegramChatId: d.get("telegramChatId") }));
      },
      send: (chatId, message) => sendTelegram(token, chatId, message, { text: "Ouvrir le dossier", url }),
      sendAdmin: adminChat ? (message) => sendTelegram(token, adminChat, message, { text: "Voir", url }) : undefined,
      writeCountryScope: async () => {
        await snap.ref.update({ alertScope: "country" });
      },
      writeResult: async (alertScope, notifiedCount) => {
        await snap.ref.update({ alertScope, notifiedAt: FieldValue.serverTimestamp(), notifiedCount });
      },
      logError: (message, detail) => logger.warn(message, { sosId: snap.id, detail: String(detail) }),
    });

    if (result) logger.info("SOS notified", { sosId: snap.id, ...result });
  },
);

// ---------------------------------------------------------------------------
// Webhook Telegram : un avocat relie son compte via /start <code>
// ---------------------------------------------------------------------------

export const telegramWebhook = onRequest({ secrets: [TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET], cors: false }, async (req, res) => {
  if (req.method !== "POST" || req.get("X-Telegram-Bot-Api-Secret-Token") !== TELEGRAM_WEBHOOK_SECRET.value()) {
    res.status(403).send("forbidden");
    return;
  }
  const msg = req.body?.message;
  const chatId = msg?.chat?.id;
  const text: string = typeof msg?.text === "string" ? msg.text.trim() : "";
  const token = TELEGRAM_BOT_TOKEN.value();

  try {
    if (chatId && text.startsWith("/start")) {
      const code = text.split(/\s+/)[1] ?? "";
      if (!/^[A-Za-z0-9]{16,64}$/.test(code)) {
        await sendTelegram(token, String(chatId), "Bonjour ! Pour recevoir les SOS, ouvrez JASAM-ROUTE → Profil → « Relier Telegram ».");
      } else {
        const found = await db.collection("lawyers").where("telegramLinkCode", "==", code).limit(1).get();
        if (found.empty) {
          await sendTelegram(token, String(chatId), "Ce lien n'est plus valide. Recommencez depuis votre profil JASAM-ROUTE.");
        } else {
          const doc = found.docs[0];
          await doc.ref.update({
            telegramChatId: String(chatId),
            telegramLinkedAt: FieldValue.serverTimestamp(),
            telegramLinkCode: FieldValue.delete(),
          });
          // Message en Markdown : pas de caractère de mise en forme ou de lien venu du profil.
          const nom = String(doc.get("nom") ?? "").replace(/[_*`[\]]/g, "");
          const city = knownCity(doc.get("ville"));
          const scope = city ? `les SOS de ${city} et les alertes nationales` : "les alertes nationales";
          await sendTelegram(
            token,
            String(chatId),
            `✅ Compte relié, Maître ${nom}.\nVous recevrez ici ${scope} quand vous êtes « disponible » dans l'app.`,
          );
        }
      }
    }
  } catch (e) {
    logger.error("Webhook error", e);
  }
  res.status(200).send("ok"); // Telegram réessaie indéfiniment si on ne répond pas 200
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

export const verifyLawyer = onCall<{ uid?: string; approve?: boolean }>(async (req) => {
  const adminUid = requireAdmin(req);
  const uid = req.data?.uid;
  const approve = req.data?.approve === true;
  if (typeof uid !== "string" || !uid) throw new HttpsError("invalid-argument", "Identifiant manquant.");

  const ref = db.doc(`lawyers/${uid}`);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Demande introuvable.");

  const target = await getAuth().getUser(uid);
  const isAdmin = target.customClaims?.role === "admin";

  if (approve) {
    await ref.update({ verifie: true, verifiedAt: FieldValue.serverTimestamp() });
    if (!isAdmin) await setRole(uid, "lawyer");
  } else if (snap.get("verifie")) {
    await ref.update({ verifie: false, disponible: false });
    if (!isAdmin) await setRole(uid, "driver");
  } else {
    await ref.delete(); // demande refusée
  }
  logger.info("Lawyer verification", { uid, approve, by: adminUid });
  return { ok: true as const };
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

export const deleteMyAccount = onCall(async (req) => {
  if (!req.auth) throw new HttpsError("unauthenticated", "Connexion requise.");
  const uid = req.auth.uid;

  // Les SOS sont conservés comme preuve, mais détachés de l'identité du conducteur.
  const mySos = await db.collection("sos_alerts").where("driverId", "==", uid).get();
  for (let i = 0; i < mySos.docs.length; i += 400) {
    const batch = db.batch();
    mySos.docs.slice(i, i + 400).forEach((d) => batch.update(d.ref, { driverNom: "", driverTelephone: "", plaque: "" }));
    await batch.commit();
  }

  await db.doc(`users/${uid}`).delete();
  await db.doc(`lawyers/${uid}`).delete();
  await getAuth().deleteUser(uid);
  logger.info("Account deleted", { uid, anonymizedSos: mySos.size });
  return { ok: true as const };
});
