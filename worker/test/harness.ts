/** Serveur complet en local (Worker, D1, R2, Durable Object). Aucun appel ne sort : Telegram est remplacé. */
import { createHash, randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { Miniflare, Response as MfResponse } from "miniflare";

const root = fileURLToPath(new URL("../..", import.meta.url));

export interface TelegramMessage {
  chat_id: string;
  text: string;
  reply_markup?: unknown;
}

export interface ServerOptions {
  r2?: boolean;
  admins?: string;
  port?: number;
  /** Dossier du site construit, pour les essais dans le navigateur. */
  site?: string;
}

export const ADMIN_CHAT = "900";
export const WEBHOOK_SECRET = "secret-de-test";

export async function startServer({ r2 = true, admins = ADMIN_CHAT, port, site }: ServerOptions = {}) {
  const bundle = await build({
    entryPoints: [`${root}/worker/src/index.ts`], bundle: true, write: false, format: "esm", target: "es2022",
    external: ["cloudflare:workers"], logLevel: "error",
  });
  const messages: TelegramMessage[] = [];
  const telegram = { down: false };
  const mf = new Miniflare({
    modules: true,
    script: bundle.outputFiles[0].text,
    compatibilityDate: "2026-07-01",
    ...(port ? { port } : {}),
    d1Databases: ["DB"],
    ...(r2 ? { r2Buckets: ["AUDIO"] } : {}),
    durableObjects: { HUB: { className: "Hub", useSQLite: true } },
    bindings: { APP_URL: "https://jasam.test", ADMIN_TELEGRAM_IDS: admins, TELEGRAM_BOT_TOKEN: "fictif", TELEGRAM_WEBHOOK_SECRET: WEBHOOK_SECRET },
    ...(site
      ? {
          assets: {
            directory: site, binding: "ASSETS",
            routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: false, static_routing: { user_worker: ["/api/*"] } },
            assetConfig: { not_found_handling: "single-page-application" as const },
          },
        }
      : {}),
    outboundService: async (req: Request) => {
      if (!new URL(req.url).pathname.endsWith("/sendMessage")) return new MfResponse("blocked", { status: 599 });
      if (telegram.down) return new MfResponse("{}", { status: 500 });
      messages.push((await req.json()) as TelegramMessage);
      return new MfResponse('{"ok":true}');
    },
  } as ConstructorParameters<typeof Miniflare>[0]);

  const db = await mf.getD1Database("DB");
  for (const file of readdirSync(`${root}/worker/migrations`).sort()) {
    const sql = readFileSync(`${root}/worker/migrations/${file}`, "utf8").replace(/--.*$/gm, "");
    // Un déclencheur contient des « ; » : on ne coupe qu'en fin d'instruction, avant un nouveau CREATE.
    for (const part of sql.split(/;\s*(?=CREATE|$)/)) if (part.trim()) await db.prepare(part).run();
  }

  const origin = (await mf.ready).origin;

  async function call(token: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const raw = body instanceof Uint8Array;
    const res = await fetch(`${origin}/api/${path}`, {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: body === undefined ? undefined : raw ? (body as BodyInit) : JSON.stringify(body),
    });
    const text = await res.text();
    let json: any = text; // eslint-disable-line @typescript-eslint/no-explicit-any -- réponses de formes diverses
    try {
      json = JSON.parse(text);
    } catch {
      /* fichier audio */
    }
    return { status: res.status, body: json, code: json?.error?.code as string | undefined };
  }

  const webhook = (chatId: number, text = "/start", type = "private", secret = WEBHOOK_SECRET) =>
    call(null, "POST", "telegram", { message: { chat: { id: chatId, type, first_name: "Compte", last_name: String(chatId) }, text } }, {
      "X-Telegram-Bot-Api-Secret-Token": secret,
    });

  /** Code lu dans la conversation, comme le ferait la personne. */
  async function codeFor(chatId: number): Promise<string> {
    await webhook(chatId);
    return messages.filter((m) => String(m.chat_id) === String(chatId)).pop()!.text.match(/`([A-Z0-9]{4}-[A-Z0-9]{4})`/)![1];
  }

  async function login(chatId: number, token = newToken()) {
    const { body } = await call(token, "POST", "login", { code: await codeFor(chatId) });
    return { token: (body.token ?? token) as string, uid: body.uid as string };
  }

  async function lawyer(chatId: number, o: { nom?: string; ville?: string; verifie?: boolean; disponible?: boolean } = {}) {
    const who = await login(chatId);
    await db.prepare("INSERT INTO lawyers (uid, nom, telephone, ville, barreau, verifie, disponible, created_at, verified_at) VALUES (?, ?, '+237677000001', ?, 'B-1', ?, ?, 1, ?)")
      .bind(who.uid, o.nom ?? `Me ${chatId}`, o.ville ?? "Douala", Number(o.verifie ?? true), Number(o.disponible ?? o.verifie ?? true), o.verifie === false ? null : 1).run();
    return who;
  }

  async function admin(chatId = Number(ADMIN_CHAT)) {
    const who = await login(chatId);
    await call(who.token, "POST", "admin/claim");
    return who;
  }

  const row = (id: string) => db.prepare("SELECT * FROM sos WHERE id = ?").bind(id).first<Record<string, unknown>>();
  const worker = await mf.getWorker();
  return {
    mf, db, origin, messages, telegram, call, webhook, codeFor, login, lawyer, admin, row,
    to: (chatId: number) => messages.filter((m) => String(m.chat_id) === String(chatId)),
    cron: (at = Date.now()) => worker.scheduled({ scheduledTime: new Date(at), cron: "* * * * *" }),
    async reset() {
      messages.length = 0;
      telegram.down = false;
      await db.batch(["chunks_no_update", "chunks_no_delete"].map((t) => db.prepare(`DROP TRIGGER IF EXISTS ${t}`)));
      await db.batch(TABLES.map((t) => db.prepare(`DELETE FROM ${t}`)));
      await db.batch([
        db.prepare("CREATE TRIGGER chunks_no_update BEFORE UPDATE ON chunks BEGIN SELECT RAISE(ABORT, 'chunks are append-only'); END"),
        db.prepare("CREATE TRIGGER chunks_no_delete BEFORE DELETE ON chunks BEGIN SELECT RAISE(ABORT, 'chunks are append-only'); END"),
      ]);
    },
    stop: () => mf.dispose(),
  };
}

const TABLES = ["users", "sessions", "login_codes", "lawyers", "sos", "sos_excluded", "chunks", "audio_blobs", "notes", "audit", "infractions", "kv"];

export type Server = Awaited<ReturnType<typeof startServer>>;

export const newToken = () => `a${randomBytes(32).toString("hex")}`;
export const uidOf = (token: string) => createHash("sha256").update(`uid:${token}`).digest("hex").slice(0, 28);
export const sha = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

export const segment = (data: Uint8Array, prevSha256: string | null = null, extra: Record<string, unknown> = {}) => ({
  "X-Segment": JSON.stringify({ sha256: sha(data), prevSha256, recordedAt: 1000, durationMs: 30_000, mimeType: "audio/webm;codecs=opus", ext: "webm", ...extra }),
});

export async function until(check: () => unknown, label: string, ms = 8000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Attendu : ${label}`);
}
