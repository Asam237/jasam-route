/** Bot Telegram : codes de connexion en conversation privée. */
import { createLoginCode } from "./auth";
import { send } from "./alerts";
import { sameSecret } from "./crypto";
import type { Env } from "./env";
import { logError } from "./http";

export type BotRequest = { kind: "ignore" } | { kind: "not_private"; chatId: string } | { kind: "login"; chatId: string; name: string };

export function parseUpdate(body: unknown): BotRequest {
  const msg = (body as { message?: { chat?: { id?: unknown; type?: unknown; first_name?: unknown; last_name?: unknown }; text?: unknown } } | null)?.message;
  const id = msg?.chat?.id;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || typeof msg?.text !== "string") return { kind: "ignore" };
  const chatId = String(id);
  // Dans un groupe, un code serait visible par tous.
  if (msg.chat?.type !== "private") return msg.text.startsWith("/start") ? { kind: "not_private", chatId } : { kind: "ignore" };
  const name = [msg.chat.first_name, msg.chat.last_name].filter((s) => typeof s === "string").join(" ").trim();
  return { kind: "login", chatId, name };
}

export async function telegramWebhook(env: Env, req: Request, now: number): Promise<Response> {
  if (!(await sameSecret(req.headers.get("X-Telegram-Bot-Api-Secret-Token"), env.TELEGRAM_WEBHOOK_SECRET))) return new Response("forbidden", { status: 403 });
  try {
    const update = parseUpdate(await req.json());
    if (update.kind === "not_private") await send(env, update.chatId, "Écrivez-moi en conversation privée pour vous connecter à JASAM-ROUTE.");
    if (update.kind === "login") {
      const code = await createLoginCode(env.DB, update.chatId, update.name, now);
      await send(env, update.chatId,
        `Votre code JASAM-ROUTE : \`${code.slice(0, 4)}-${code.slice(4)}\`\n\nValable 10 minutes, une seule fois. Ne le donnez à personne : l'équipe ne vous le demandera jamais.\n\nIdentifiant Telegram : \`${update.chatId}\``);
    }
  } catch (e) {
    logError("Webhook error", e);
  }
  return new Response("ok"); // Telegram réessaie indéfiniment sans réponse 200
}
