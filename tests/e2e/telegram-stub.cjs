// Préchargé dans les fonctions émulées : aucun appel ne sort vers Telegram, les messages sont journalisés.
const fs = require("node:fs");
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = String(input?.url ?? input);
  if (url.startsWith("https://api.telegram.org/")) {
    if (process.env.TELEGRAM_STUB_LOG) fs.appendFileSync(process.env.TELEGRAM_STUB_LOG, `${init?.body ?? "{}"}\n`);
    return new Response('{"ok":true}', { status: 200 });
  }
  return realFetch(input, init);
};
