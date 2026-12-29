/**
 * Relie le bot Telegram au site en ligne : enregistre les deux secrets chez Cloudflare, puis indique à
 * Telegram où envoyer les messages. Le jeton est saisi sans être affiché ni écrit dans un fichier.
 * Usage : npm run setup:telegram (site déjà déployé, APP_URL à jour dans wrangler.jsonc).
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const fail = (message) => {
  console.error(`\n${message}`);
  process.exit(1);
};

const appUrl = /"APP_URL":\s*"(https:\/\/[^"]+?)\/?"/.exec(readFileSync("wrangler.jsonc", "utf8"))?.[1];
if (!appUrl) fail("APP_URL est absent de wrangler.jsonc.");
if (!process.stdin.isTTY) fail("À lancer dans un terminal : le jeton du bot est demandé au clavier.");

const online = await fetch(`${appUrl}/api/infractions.json`, { signal: AbortSignal.timeout(15_000) }).then((r) => r.status < 500, () => false);
if (!online) fail(`${appUrl} ne répond pas. Mettre d'abord le site en ligne (npm run deploy) et vérifier APP_URL dans wrangler.jsonc.`);

function askHidden(question) {
  process.stdout.write(question);
  process.stdin.setRawMode(true);
  process.stdin.setEncoding("utf8");
  return new Promise((resolve) => {
    let value = "";
    process.stdin.on("data", (text) => {
      for (const c of text) {
        if (c === "\u0003") process.exit(130);
        if (c === "\r" || c === "\n") {
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdout.write("\n");
          return resolve(value.trim());
        }
        value = c === "\b" || c === "\u007f" ? value.slice(0, -1) : value + c;
      }
    });
  });
}

const token = await askHidden("Jeton du bot, donné par @BotFather (rien ne s'affiche) : ");
if (!/^\d+:[\w-]{30,}$/.test(token)) fail("Ce n'est pas un jeton de bot. Il ressemble à 123456789:AAE…");

async function telegram(method, body) {
  let answer;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
    });
    answer = await res.json();
  } catch {
    fail("Telegram est injoignable. Vérifiez la connexion, puis recommencez."); // sans le détail : l'adresse contient le jeton
  }
  if (!answer.ok) fail(`Telegram refuse (${method}) : ${answer.description}`);
  return answer.result;
}

function putSecret(name, value) {
  const r = spawnSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "secret", "put", name], {
    input: value,
    stdio: ["pipe", "inherit", "inherit"],
  });
  if (r.status !== 0) fail(`Cloudflare n'a pas enregistré ${name}. Connexion : npx wrangler login`);
}

const bot = await telegram("getMe");
const secret = randomBytes(32).toString("hex");
putSecret("TELEGRAM_BOT_TOKEN", token);
putSecret("TELEGRAM_WEBHOOK_SECRET", secret);
await telegram("setWebhook", { url: `${appUrl}/api/telegram`, secret_token: secret, allowed_updates: ["message"] });

// Nom public du bot, affiché sur la page de connexion.
const file = ".env.local";
const line = `VITE_TELEGRAM_BOT_USERNAME=${bot.username}`;
const env = existsSync(file) ? readFileSync(file, "utf8") : "";
writeFileSync(file, /^VITE_TELEGRAM_BOT_USERNAME=.*$/m.test(env) ? env.replace(/^VITE_TELEGRAM_BOT_USERNAME=.*$/m, line) : `${env}${env && !env.endsWith("\n") ? "\n" : ""}${line}\n`);

console.log(`\nBot @${bot.username} relié à ${appUrl}. Dernière étape : npm run deploy`);
