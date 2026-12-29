import { deleteAccount } from "./account";
import { runScheduled, type Publish } from "./alerts";
import { authenticate, claimAdmin, login, logout, readToken } from "./auth";
import { telegramWebhook } from "./bot";
import type { Ctx, Env } from "./env";
import { ApiError, errorName, errorResponse, json, missing } from "./http";
import * as lawyers from "./lawyers";
import * as legal from "./legal";
import { me, saveProfile } from "./profile";
import * as sos from "./sos";

export { Hub } from "./hub";

const ID = "([A-Za-z0-9_-]{1,64})";
const SLUG = "([a-z0-9-]{1,120})";
const SEQ = "(\\d{1,6})";

type Handler = (c: Ctx) => Promise<unknown>;
const route = (method: string, path: string, handler: Handler) => ({ method, pattern: new RegExp(`^/api/${path}$`), handler });

const ROUTES = [
  route("GET", "me", me),
  route("PUT", "profile", saveProfile),
  route("POST", "login", login),
  route("POST", "logout", logout),
  route("DELETE", "account", deleteAccount),
  route("POST", "admin/claim", claimAdmin),

  route("GET", "sos", sos.mySos),
  route("PUT", `sos/${ID}`, sos.createSos),
  route("PATCH", `sos/${ID}`, sos.patchSos),
  route("GET", `sos/${ID}`, sos.getSos),
  route("GET", `sos/${ID}/chunks`, sos.listChunks),
  route("PUT", `sos/${ID}/chunks/${SEQ}`, sos.putChunk),
  route("GET", `sos/${ID}/chunks/${SEQ}`, sos.chunkAudio),
  route("POST", `sos/${ID}/take`, sos.takeSos),
  route("POST", `sos/${ID}/open`, sos.openSos),
  route("POST", `sos/${ID}/close`, sos.closeSos),
  route("POST", `sos/${ID}/release`, sos.releaseSos),
  route("POST", `sos/${ID}/close-false`, sos.closeFalseSos),
  route("GET", `sos/${ID}/note`, sos.getNote),
  route("PUT", `sos/${ID}/note`, sos.putNote),
  route("GET", "board", sos.board),
  route("GET", `board/${ID}`, sos.boardEntry),
  route("GET", "assigned", sos.assigned),

  route("GET", "lawyer", lawyers.myFiche),
  route("POST", "lawyer", lawyers.apply),
  route("PATCH", "lawyer", lawyers.updateFiche),
  route("GET", "admin/lawyers", lawyers.listLawyers),
  route("POST", `admin/lawyers/${ID}/verify`, lawyers.verifyLawyer),

  route("GET", "admin/infractions", legal.listInfractions),
  route("POST", "admin/infractions", legal.saveInfractions),
  route("DELETE", `admin/infractions/${SLUG}`, legal.deleteInfraction),
  route("POST", "admin/publish", legal.publishInfractions),
  route("GET", "admin/publish", legal.publishMeta),
];

const hub = (env: Env) => env.HUB.get(env.HUB.idFromName("main"));

const publisher = (env: Env, later: (p: Promise<unknown>) => void): Publish => (...topics) => {
  const list = [...new Set(topics.filter((t): t is string => !!t))];
  // Au mieux : sans ce signal, les écrans relisent d'eux-mêmes un peu plus tard.
  if (list.length) later(hub(env).publish(list).catch(() => undefined));
};

async function handle(req: Request, env: Env, exec: ExecutionContext): Promise<Response> {
  const url = new URL(req.url);
  const now = Date.now();
  if (url.pathname === "/api/telegram" && req.method === "POST") return telegramWebhook(env, req, now);
  if (url.pathname === "/api/infractions.json" && req.method === "GET") return legal.publicInfractions(env.DB);

  if (url.pathname === "/api/live") {
    if (req.headers.get("Upgrade") !== "websocket") throw new ApiError("invalid-argument", "WebSocket attendue.");
    const user = await authenticate(env, readToken(req));
    return hub(env).fetch("https://hub/", { headers: { Upgrade: "websocket", "X-Uid": user.uid, "X-Role": user.role } });
  }

  for (const r of ROUTES) {
    const match = r.method === req.method && url.pathname.match(r.pattern);
    if (!match) continue;
    const later = (p: Promise<unknown>) => exec.waitUntil(p.catch((e) => console.error("Background task failed", errorName(e))));
    const user = await authenticate(env, readToken(req));
    const result = await r.handler({ env, db: env.DB, req, url, user, params: match.slice(1), now, later, publish: publisher(env, later) });
    return result instanceof Response ? result : json(result);
  }
  throw missing("Adresse inconnue.");
}

export default {
  async fetch(req, env, exec) {
    try {
      if (!new URL(req.url).pathname.startsWith("/api/")) return await env.ASSETS.fetch(req);
      return await handle(req, env, exec);
    } catch (e) {
      if (e instanceof ApiError) return errorResponse(e);
      console.error("Request failed", errorName(e), String((e as Error)?.message).slice(0, 200));
      return errorResponse(new ApiError("internal", "Erreur du serveur. Réessayez dans un instant."));
    }
  },
  async scheduled(event, env, exec) {
    const later = (p: Promise<unknown>) => exec.waitUntil(p);
    await runScheduled(env, publisher(env, later), event.scheduledTime);
  },
} satisfies ExportedHandler<Env>;

