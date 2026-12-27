/** Réponses du bot. */
import type { Firestore } from "firebase-admin/firestore";
import { knownCity } from "./audience.js";
import { consumeLinkCode, type WebhookRequest } from "./telegramLink.js";

export async function answerTelegram(
  db: Firestore,
  request: WebhookRequest,
  send: (chatId: string, message: string) => Promise<void>,
): Promise<void> {
  if (request.kind === "ignore") return;
  const { chatId } = request;
  if (request.kind === "not_private") {
    return send(chatId, "Pour recevoir les SOS, ouvrez le lien dans une conversation privée avec ce bot.");
  }
  if (request.kind === "help") {
    return send(chatId, "Bonjour ! Pour recevoir les SOS, ouvrez JASAM-ROUTE → Profil → « Relier Telegram ».");
  }
  const result = await consumeLinkCode(db, request.code, chatId);
  if (result.status !== "linked") {
    return send(chatId, "Ce lien n'est plus valide. Recommencez depuis votre profil JASAM-ROUTE.");
  }
  // Message en Markdown : pas de caractère de mise en forme ou de lien venu du profil.
  const nom = result.nom.replace(/[_*`[\]]/g, "");
  const city = knownCity(result.ville);
  const scope = city ? `les SOS de ${city} et les alertes nationales` : "les alertes nationales";
  await send(chatId, `✅ Compte relié, Maître ${nom}.\nVous recevrez ici ${scope} quand vous êtes « disponible » dans l'app.`);
}
