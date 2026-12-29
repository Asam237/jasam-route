import { createHash } from "node:crypto";
import { expect, test as base, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { startServer, type Server } from "../../worker/test/harness";

let server: Server;
export const api = () => server;

/** Un serveur Cloudflare local complet par processus Playwright : les essais tournent en parallèle sans se gêner. */
export const test = base.extend<{ clean: void }, { origin: string }>({
  origin: [
    async ({}, use, info) => {
      server = await startServer({ port: 4200 + info.parallelIndex, site: process.env.E2E_DIST! });
      await use(`http://localhost:${4200 + info.parallelIndex}`);
      await server.stop();
    },
    { scope: "worker", timeout: 60_000 },
  ],
  baseURL: async ({ origin }, use) => use(origin),
  clean: [
    async ({ origin }, use) => {
      void origin;
      await server.reset();
      await use();
    },
    { auto: true },
  ],
});
export { expect };

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- lignes lues dans la base d'essai

export const allSos = async (): Promise<Row[]> => (await server.db.prepare("SELECT * FROM sos").all()).results;
export const sosRow = async (id: string): Promise<Row> => (await server.row(id))!;

export async function oneSos(): Promise<Row> {
  await expect.poll(async () => (await allSos()).length, { timeout: 45_000 }).toBe(1);
  return (await allSos())[0];
}

export const chunksOf = async (sosId: string): Promise<Row[]> =>
  (await server.db.prepare("SELECT * FROM chunks WHERE sos_id = ? ORDER BY seq").bind(sosId).all()).results;

/** Numéros sans trou ni doublon, hachage de chaque fichier et lien avec le précédent. */
export async function verifyChain(sosId: string) {
  const chunks = await chunksOf(sosId);
  const bucket = await server.mf.getR2Bucket("AUDIO");
  let prev: string | null = null;
  for (const [i, c] of chunks.entries()) {
    expect(c.seq, "numéro de segment").toBe(i);
    expect(c.prev_sha256, `chaînage du segment ${c.seq}`).toBe(prev);
    const buf = Buffer.from(await (await bucket.get(c.path))!.arrayBuffer());
    expect(createHash("sha256").update(buf).digest("hex"), `empreinte du segment ${c.seq}`).toBe(c.sha256);
    expect(buf.length).toBeGreaterThan(0);
    prev = c.sha256;
  }
  return chunks;
}

/** Appui long sur la commande SOS. */
export async function holdSos(page: Page, ms = 3400) {
  const b = page.getByRole("button", { name: /SOS : maintenir/ });
  const box = (await b.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(ms);
  await page.mouse.up();
}

export async function startControl(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Début de contrôle/ }).click();
  await expect(page).toHaveURL(/\/vigilance/);
  await expect(page.getByText("REC")).toBeVisible();
}

/** Attend que le service worker contrôle la page : elle peut alors être rechargée hors ligne. */
export async function primeServiceWorker(page: Page) {
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.waitForTimeout(1500); // modules chargés à la demande
}

export async function idbCount(page: Page, database: string, store: string): Promise<number> {
  return page.evaluate(
    ([database, store]) =>
      new Promise<number>((res, rej) => {
        const open = indexedDB.open(database);
        open.onsuccess = () => {
          const d = open.result;
          if (!d.objectStoreNames.contains(store)) return res(0);
          const r = d.transaction(store).objectStore(store).count();
          r.onsuccess = () => (d.close(), res(r.result));
          r.onerror = () => rej(r.error);
        };
        open.onerror = () => rej(open.error);
      }),
    [database, store] as const,
  );
}

/** Connexion réelle : code demandé au bot, puis recopié. */
export async function login(page: Page, chatId: number) {
  await page.goto("/connexion");
  await page.getByLabel("Recopiez le code").fill(await server.codeFor(chatId));
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByText("Vous êtes connecté.")).toBeVisible();
}

export async function newDevice(browser: Browser, baseURL: string): Promise<[BrowserContext, Page]> {
  const context = await browser.newContext({ baseURL, permissions: ["microphone"], locale: "fr-FR" });
  return [context, await context.newPage()];
}

export const alertsTo = (chatId: number) => server.to(chatId).filter((m) => m.text.includes("SOS"));
