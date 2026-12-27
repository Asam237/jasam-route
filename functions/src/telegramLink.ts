/**
 * Liaison Telegram d'un avocat : code à usage unique valable 15 minutes, gardé dans `telegram_link_codes`
 * (illisible par les clients), conversation privée et avocat validé seulement.
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { FieldValue, Timestamp, type Firestore } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { TELEGRAM_UNLINK } from "./verification.js";

/** docs/securite.md, M6. */
export const LINK_CODE_TTL_MS = 15 * 60 * 1000;

const CODE = /^[A-Za-z0-9]{16,64}$/;

export function secretMatches(received: unknown, expected: string): boolean {
  if (typeof received !== "string" || !expected) return false;
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export type WebhookRequest =
  | { kind: "ignore" }
  | { kind: "not_private"; chatId: string }
  | { kind: "help"; chatId: string }
  | { kind: "link"; chatId: string; code: string };

export function parseUpdate(body: unknown): WebhookRequest {
  const msg = (body as { message?: { chat?: { id?: unknown; type?: unknown }; text?: unknown } } | null)?.message;
  const id = msg?.chat?.id;
  const text = typeof msg?.text === "string" ? msg.text.trim() : "";
  if (typeof id !== "number" || !Number.isSafeInteger(id) || !text.startsWith("/start")) return { kind: "ignore" };
  const chatId = String(id);
  if (msg?.chat?.type !== "private") return { kind: "not_private", chatId };
  const code = text.split(/\s+/)[1] ?? "";
  return CODE.test(code) ? { kind: "link", chatId, code } : { kind: "help", chatId };
}

const codesOf = (db: Firestore, uid: string) => db.collection("telegram_link_codes").where("lawyerId", "==", uid);

/** Nouveau code pour l'avocat validé ; les précédents ne servent plus. La liaison en place reste active. */
export async function createLinkCode(
  db: Firestore,
  uid: string,
  now = Date.now(),
  code = randomBytes(16).toString("hex"),
): Promise<{ code: string; expiresAt: number }> {
  const ref = db.doc(`lawyers/${uid}`);
  const expiresAt = now + LINK_CODE_TTL_MS;
  await db.runTransaction(async (tx) => {
    const fiche = await tx.get(ref);
    if (fiche.get("verifie") !== true) throw new HttpsError("failed-precondition", "Votre compte avocat n'est pas validé.");
    const previous = await tx.get(codesOf(db, uid));
    previous.docs.forEach((d) => tx.delete(d.ref));
    tx.create(db.doc(`telegram_link_codes/${code}`), { lawyerId: uid, expiresAt: Timestamp.fromMillis(expiresAt) });
    tx.update(ref, { telegramLinkCode: FieldValue.delete() });
  });
  return { code, expiresAt };
}

/** Anciens clients : ils écrivent le code sur leur fiche. Son délai part de cette écriture. */
export async function registerClientCode(db: Firestore, uid: string, before: unknown, after: unknown, writtenAt: number): Promise<void> {
  if (typeof after !== "string" || after === before || !CODE.test(after)) return;
  const ref = db.doc(`telegram_link_codes/${after}`);
  await db.runTransaction(async (tx) => {
    if ((await tx.get(ref)).exists) return;
    tx.create(ref, { lawyerId: uid, expiresAt: Timestamp.fromMillis(writtenAt + LINK_CODE_TTL_MS) });
  });
}

export type LinkResult = { status: "linked"; nom: string; ville: unknown } | { status: "invalid" };

export async function consumeLinkCode(db: Firestore, code: string, chatId: string, now = Date.now()): Promise<LinkResult> {
  const codeRef = db.doc(`telegram_link_codes/${code}`);
  return db.runTransaction<LinkResult>(async (tx) => {
    const entry = await tx.get(codeRef);
    let fiche;
    let expiresAt: number;
    if (entry.exists) {
      fiche = await tx.get(db.doc(`lawyers/${entry.get("lawyerId")}`));
      expiresAt = (entry.get("expiresAt") as Timestamp).toMillis();
    } else {
      // Code écrit par un ancien client et pas encore enregistré : âge tiré de la dernière écriture de la fiche.
      fiche = (await tx.get(db.collection("lawyers").where("telegramLinkCode", "==", code).limit(1))).docs[0];
      expiresAt = (fiche?.updateTime?.toMillis() ?? 0) + LINK_CODE_TTL_MS;
    }

    if (!fiche?.exists || fiche.get("verifie") !== true) return { status: "invalid" };
    if (now > expiresAt) {
      if (entry.exists) tx.delete(codeRef);
      // Effacé de la fiche : sinon un ancien client renverrait indéfiniment le même code.
      if (fiche.get("telegramLinkCode") === code) tx.update(fiche.ref, { telegramLinkCode: FieldValue.delete() });
      return { status: "invalid" };
    }

    tx.update(fiche.ref, {
      telegramChatId: chatId,
      telegramLinkedAt: FieldValue.serverTimestamp(),
      telegramLinkCode: FieldValue.delete(),
    });
    if (entry.exists) tx.delete(codeRef);
    return { status: "linked", nom: String(fiche.get("nom") ?? ""), ville: fiche.get("ville") };
  });
}

export async function unlinkTelegram(db: Firestore, uid: string): Promise<void> {
  const ref = db.doc(`lawyers/${uid}`);
  await db.runTransaction(async (tx) => {
    const fiche = await tx.get(ref);
    if (!fiche.exists) throw new HttpsError("not-found", "Fiche avocat introuvable.");
    const codes = await tx.get(codesOf(db, uid));
    codes.docs.forEach((d) => tx.delete(d.ref));
    tx.update(ref, TELEGRAM_UNLINK());
  });
}
