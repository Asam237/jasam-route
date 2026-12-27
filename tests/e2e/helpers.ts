import { createHash } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";

export const PROJECT = "demo-jasam-route";
export const BUCKET = `${PROJECT}.appspot.com`;
const AUTH = "http://127.0.0.1:9099";
const FS = "http://127.0.0.1:8080";

process.env.FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080";
process.env.FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:9099";
process.env.FIREBASE_STORAGE_EMULATOR_HOST = "127.0.0.1:9199";

const req = createRequire(resolve("functions/package.json"));
const { initializeApp, getApps } = req("firebase-admin/app");
const { getAuth } = req("firebase-admin/auth");
const { getFirestore, FieldValue } = req("firebase-admin/firestore");
const { getStorage } = req("firebase-admin/storage");
export { FieldValue };

if (!getApps().length) initializeApp({ projectId: PROJECT, storageBucket: BUCKET });
export const db = () => getFirestore();
export const auth = () => getAuth();
export const bucket = () => getStorage().bucket();

export async function resetData() {
  await fetch(`${FS}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  await fetch(`${AUTH}/emulator/v1/projects/${PROJECT}/accounts`, { method: "DELETE" });
}

export const allSos = async () => (await db().collection("sos_alerts").get()).docs.map((d: any) => ({ id: d.id, ...d.data() }));

export async function oneSos(): Promise<any> {
  await expect.poll(async () => (await allSos()).length, { timeout: 45_000 }).toBe(1);
  return (await allSos())[0];
}

export async function chunksOf(sosId: string): Promise<any[]> {
  const s = await db().collection(`sos_alerts/${sosId}/chunks`).orderBy("seq").get();
  return s.docs.map((d: any) => d.data());
}

/** Numéros sans trou ni doublon, hachage de chaque fichier et lien avec le précédent. */
export async function verifyChain(sosId: string) {
  const chunks = await chunksOf(sosId);
  let prev: string | null = null;
  for (const [i, c] of chunks.entries()) {
    expect(c.seq, "numéro de segment").toBe(chunks[0].seq + i);
    expect(c.prevSha256, `chaînage du segment ${c.seq}`).toBe(prev);
    const [buf] = await bucket().file(c.storagePath).download();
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
  // Modules chargés à la demande et connexion anonyme.
  await page.waitForTimeout(1500);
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

export async function createUser(email: string, role?: "lawyer" | "admin") {
  const u = await auth().createUser({ email, emailVerified: true });
  if (role) await auth().setCustomUserClaims(u.uid, { role });
  return u.uid as string;
}

export async function makeLawyer(email: string, nom: string, o: { ville?: string; chatId?: string; verifie?: boolean } = {}) {
  const verifie = o.verifie ?? true;
  const uid = await createUser(email, verifie ? "lawyer" : undefined);
  await db().doc(`lawyers/${uid}`).set({
    nom, telephone: "+237677000001", ville: o.ville ?? "Douala", barreau: "B-1",
    verifie, disponible: verifie, createdAt: FieldValue.serverTimestamp(),
    ...(o.chatId ? { telegramChatId: o.chatId } : {}),
  });
  if (verifie) await db().doc(`users/${uid}`).set({ role: "lawyer" });
  return uid;
}

/** Connexion réelle par lien e-mail, le lien étant lu dans l'émulateur Auth. */
export async function login(page: Page, email: string) {
  await page.goto("/connexion");
  await page.getByLabel("Adresse e-mail").fill(email);
  await page.getByRole("button", { name: "Recevoir le lien" }).click();
  await expect(page.getByText("Vérifiez vos e-mails")).toBeVisible();
  const { oobCodes } = await (await fetch(`${AUTH}/emulator/v1/projects/${PROJECT}/oobCodes`)).json();
  const link = oobCodes.filter((c: any) => c.email === email).pop().oobLink;
  await page.goto(link);
  await expect(page.getByText("Vous êtes connecté.")).toBeVisible();
}

export async function newDevice(browser: Browser, options: Parameters<Browser["newContext"]>[0] = {}): Promise<[BrowserContext, Page]> {
  const context = await browser.newContext({ baseURL: "http://localhost:4187", permissions: ["microphone"], locale: "fr-FR", ...options });
  return [context, await context.newPage()];
}

export async function anonToken(): Promise<{ idToken: string; uid: string }> {
  const r = await (
    await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ returnSecureToken: true }),
    })
  ).json();
  return { idToken: r.idToken, uid: r.localId };
}

export const telegramMessages = (): any[] => {
  const f = process.env.TELEGRAM_STUB_LOG!;
  return existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
};

/** Valeur au format REST de Firestore. */
export function fsValue(v: unknown): any {
  if (v === null) return { nullValue: null };
  if (typeof v === "string") return { stringValue: v };
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number") return { integerValue: String(v) };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  return { mapValue: { fields: Object.fromEntries(Object.entries(v as object).map(([k, x]) => [k, fsValue(x)])) } };
}

export const docsUrl = `${FS}/v1/projects/${PROJECT}/databases/(default)/documents`;

/** Création d'un SOS comme le fait un client, `createdAt` posé par le serveur, soumise aux règles. */
export async function restCreateSos(idToken: string, id: string, data: Record<string, unknown>) {
  const name = `projects/${PROJECT}/databases/(default)/documents/sos_alerts/${id}`;
  return fetch(`${docsUrl}:commit`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
    body: JSON.stringify({
      writes: [{
        update: { name, fields: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, fsValue(v)])) },
        updateTransforms: [{ fieldPath: "createdAt", setToServerValue: "REQUEST_TIME" }],
        currentDocument: { exists: false },
      }],
    }),
  });
}

export async function callFunction(name: string, data: unknown, idToken?: string) {
  const r = await fetch(`http://127.0.0.1:5001/${PROJECT}/europe-west1/${name}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}) },
    body: JSON.stringify({ data }),
  });
  return { status: r.status, body: await r.json().catch(() => null) };
}
