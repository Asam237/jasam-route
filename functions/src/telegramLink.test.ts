import type { Firestore } from "firebase-admin/firestore";
import { describe, expect, it } from "vitest";
import {
  consumeLinkCode,
  createLinkCode,
  LINK_CODE_TTL_MS,
  parseUpdate,
  registerClientCode,
  secretMatches,
  unlinkTelegram,
} from "./telegramLink.js";
import { FakeFirestore } from "./testing/fakeFirestore.js";

const T0 = 1_000_000;
const CODE = "a".repeat(24);

function setup(patch: Record<string, unknown> = {}) {
  const fake = new FakeFirestore();
  fake.seed("lawyers/law", { nom: "Me A", ville: "Douala", verifie: true, ...patch }, T0);
  return { fake, db: fake as unknown as Firestore };
}

const message = (text: unknown, type = "private", id: unknown = 42) => ({ message: { chat: { id, type }, text } });

describe("requête reçue", () => {
  it("n'accepte un code que d'une conversation privée", () => {
    expect(parseUpdate(message(`/start ${CODE}`))).toEqual({ kind: "link", chatId: "42", code: CODE });
    for (const type of ["group", "supergroup", "channel"]) {
      expect(parseUpdate(message(`/start ${CODE}`, type))).toEqual({ kind: "not_private", chatId: "42" });
    }
    expect(parseUpdate(message("/start x/../y")).kind).toBe("help");
  });

  it.each([null, {}, message(5), message("bonjour"), message("/start", "private", "42")])("ignore %o", (body) => {
    expect(parseUpdate(body)).toEqual({ kind: "ignore" });
  });

  it("compare le secret", () => {
    expect(secretMatches("s3cret", "s3cret")).toBe(true);
    for (const v of ["s3creT", "s3", undefined]) expect(secretMatches(v, "s3cret")).toBe(false);
    expect(secretMatches("", "")).toBe(false);
  });
});

describe("code", () => {
  it("relie une seule fois, dans le délai", async () => {
    const { fake, db } = setup();
    await createLinkCode(db, "law", T0, CODE);
    expect(await consumeLinkCode(db, CODE, "42", T0 + LINK_CODE_TTL_MS)).toMatchObject({ status: "linked", nom: "Me A" });
    expect(fake.data("lawyers/law")?.telegramChatId).toBe("42");
    expect(await consumeLinkCode(db, CODE, "99", T0 + 1)).toEqual({ status: "invalid" });
    expect(fake.data("lawyers/law")?.telegramChatId).toBe("42");
  });

  it("expire après 15 minutes", async () => {
    const { fake, db } = setup();
    await createLinkCode(db, "law", T0, CODE);
    expect(await consumeLinkCode(db, CODE, "42", T0 + LINK_CODE_TTL_MS + 1)).toEqual({ status: "invalid" });
    expect(fake.data("lawyers/law")).not.toHaveProperty("telegramChatId");
    expect(fake.paths("telegram_link_codes")).toEqual([]);
  });

  it("un nouveau code annule le précédent sans couper la liaison", async () => {
    const { fake, db } = setup({ telegramChatId: "1" });
    await createLinkCode(db, "law", T0, CODE);
    await createLinkCode(db, "law", T0, "b".repeat(24));
    expect(await consumeLinkCode(db, CODE, "42", T0)).toEqual({ status: "invalid" });
    expect(fake.data("lawyers/law")?.telegramChatId).toBe("1");
  });

  it("refuse un avocat non validé, à la création comme à l'usage", async () => {
    const { fake, db } = setup();
    await createLinkCode(db, "law", T0, CODE);
    fake.seed("lawyers/law", { verifie: false });
    expect(await consumeLinkCode(db, CODE, "42", T0)).toEqual({ status: "invalid" });
    await expect(createLinkCode(db, "law", T0, CODE)).rejects.toMatchObject({ code: "failed-precondition" });
  });
});

describe("ancien client (code écrit sur la fiche)", () => {
  it("fonctionne avant même son enregistrement", async () => {
    const { db } = setup({ telegramLinkCode: CODE });
    expect(await consumeLinkCode(db, CODE, "42", T0 + 1000)).toMatchObject({ status: "linked" });
  });

  it("expire, et le code périmé est effacé pour qu'un nouveau soit créé", async () => {
    const { fake, db } = setup({ telegramLinkCode: CODE });
    expect(await consumeLinkCode(db, CODE, "42", T0 + LINK_CODE_TTL_MS + 1)).toEqual({ status: "invalid" });
    expect(fake.data("lawyers/law")).not.toHaveProperty("telegramLinkCode");
  });

  it("le délai enregistré ne repart pas quand la fiche change", async () => {
    const { fake, db } = setup();
    await registerClientCode(db, "law", undefined, CODE, T0);
    fake.seed("lawyers/law", { verifie: true, telegramLinkCode: CODE }, T0 + LINK_CODE_TTL_MS);
    expect(await consumeLinkCode(db, CODE, "42", T0 + LINK_CODE_TTL_MS + 1)).toEqual({ status: "invalid" });
  });
});

it("délie et annule les codes en attente", async () => {
  const { fake, db } = setup({ telegramChatId: "42", telegramLinkedAt: 1 });
  await createLinkCode(db, "law", T0, CODE);
  await unlinkTelegram(db, "law");
  await unlinkTelegram(db, "law");
  expect(fake.data("lawyers/law")).toEqual({ nom: "Me A", ville: "Douala", verifie: true });
  expect(fake.paths("telegram_link_codes")).toEqual([]);
  await expect(unlinkTelegram(db, "x")).rejects.toMatchObject({ code: "not-found" });
});
