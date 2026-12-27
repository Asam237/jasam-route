import type { Firestore } from "firebase-admin/firestore";
import { expect, it, vi } from "vitest";
import { createLinkCode } from "./telegramLink.js";
import { answerTelegram } from "./telegramReply.js";
import { FakeFirestore } from "./testing/fakeFirestore.js";

it("confirme la liaison sans recopier de mise en forme, sinon dit que le lien n'est plus valide", async () => {
  const fake = new FakeFirestore();
  const db = fake as unknown as Firestore;
  fake.seed("lawyers/law", { nom: "[A](x)*", ville: "Douala", verifie: true });
  const code = "c".repeat(24);
  await createLinkCode(db, "law", Date.now(), code);
  const send = vi.fn(async (_chatId: string, _message: string) => {});

  await answerTelegram(db, { kind: "link", chatId: "42", code }, send);
  await answerTelegram(db, { kind: "link", chatId: "43", code }, send);
  await answerTelegram(db, { kind: "ignore" }, send);

  expect(send.mock.calls[0][1]).toContain("Maître A(x).");
  expect(send.mock.calls[0][1]).toContain("les SOS de Douala");
  expect(send.mock.calls[1][1]).toContain("n'est plus valide");
  expect(send).toHaveBeenCalledTimes(2);
});
