/** Accès Firestore et Telegram de l'alerte d'un SOS, communs à la première alerte et à la relance. */
import { FieldValue, type DocumentReference, type Firestore } from "firebase-admin/firestore";
import type { AlertDeps } from "./sosAlert.js";
import { sendTelegram } from "./telegram.js";

export function alertDeps(
  db: Firestore,
  ref: DocumentReference,
  p: { token: string; adminChat: string; url: string; logError: AlertDeps["logError"] },
): AlertDeps {
  return {
    readSos: async () => (await ref.get()).data(),
    findLawyers: async (city) => {
      let query = db.collection("lawyers").where("verifie", "==", true).where("disponible", "==", true);
      if (city) query = query.where("ville", "==", city);
      return (await query.get()).docs.map((d) => ({ id: d.id, telegramChatId: d.get("telegramChatId") }));
    },
    send: (chatId, message) => sendTelegram(p.token, chatId, message, { text: "Ouvrir le dossier", url: p.url }),
    sendAdmin: p.adminChat ? (message) => sendTelegram(p.token, p.adminChat, message, { text: "Voir", url: p.url }) : undefined,
    writeCountryScope: async () => {
      await ref.update({ alertScope: "country" });
    },
    writeResult: async (alertScope, notifiedCount) => {
      await ref.update({ alertScope, notifiedAt: FieldValue.serverTimestamp(), notifiedCount });
    },
    logError: p.logError,
  };
}
