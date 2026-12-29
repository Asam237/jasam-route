import { DurableObject } from "cloudflare:workers";
import type { Env, Role } from "./env";

interface Attachment {
  uid: string;
  role: Role;
  topics: string[];
}

const MAX_TOPICS = 20;

/** Tableau et administration réservés ; un compte ne suit que son propre sujet. */
export function allowedTopic(topic: unknown, who: { uid: string; role: Role }): topic is string {
  if (typeof topic !== "string" || topic.length > 80) return false;
  if (topic === "board") return who.role !== "driver";
  if (topic === "admin") return who.role === "admin";
  if (topic.startsWith("user:")) return topic === `user:${who.uid}`;
  return topic.startsWith("sos:");
}

/**
 * Relais unique des changements. N'envoie que des noms de sujets (« sos:xyz a changé ») : chaque écran
 * relit ensuite ses données par l'API, qui vérifie ses droits. Endormi quand personne n'écrit.
 */
export class Hub extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  /** Appelé seulement par le Worker, qui a vérifié la session. */
  async fetch(req: Request): Promise<Response> {
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ uid: req.headers.get("X-Uid") ?? "", role: (req.headers.get("X-Role") ?? "driver") as Role, topics: [] } satisfies Attachment);
    return new Response(null, { status: 101, webSocket: client, headers: { "Sec-WebSocket-Protocol": "jasam" } });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    if (typeof message !== "string" || message.length > 4000) return;
    try {
      const wanted = (JSON.parse(message) as { topics?: unknown }).topics;
      const who = ws.deserializeAttachment() as Attachment;
      const topics = Array.isArray(wanted) ? wanted.filter((t) => allowedTopic(t, who)).slice(0, MAX_TOPICS) : [];
      ws.serializeAttachment({ ...who, topics });
      ws.send(JSON.stringify({ ready: true }));
    } catch {
      ws.close(1003, "invalid");
    }
  }

  async webSocketClose(ws: WebSocket) {
    try {
      ws.close();
    } catch {
      /* déjà fermée */
    }
  }

  async publish(topics: string[]) {
    for (const ws of this.ctx.getWebSockets()) {
      const mine = (ws.deserializeAttachment() as Attachment | null)?.topics ?? [];
      const changed = topics.filter((t) => mine.includes(t));
      if (!changed.length) continue;
      try {
        ws.send(JSON.stringify({ changed }));
      } catch {
        /* connexion perdue : l'écran relira tout en se reconnectant */
      }
    }
  }
}
