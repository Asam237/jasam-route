import { afterAll, beforeAll, beforeEach, describe, it } from "vitest";
import { assertFails, assertSucceeds, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc, updateDoc } from "firebase/firestore";
import { contexts, DRIVER, firestoreEnv, LAWYER, lawyers, REMOVED, seed } from "./helpers";

let env: RulesTestEnvironment;
let as: ReturnType<typeof contexts>;

beforeAll(async () => {
  env = await firestoreEnv("demo-jasam-profiles");
});
beforeEach(async () => {
  await env.clearFirestore();
  as = contexts(env);
  await seed(env, {
    ...lawyers(),
    [`users/${DRIVER}`]: { nom: "A", ville: "Douala", villeConfirmee: "Douala" },
    "infractions/x": { libelle: "x" },
    "meta/infractions": { version: 1 },
  });
});
afterAll(() => env?.cleanup());

describe("users", () => {
  const me = `users/${DRIVER}`;
  it("chacun lit le sien ; ni l'admin (Q5), ni un autre", async () => {
    await assertSucceeds(getDoc(doc(as.driver, me)));
    await assertFails(getDoc(doc(as.admin, me)));
    await assertFails(getDoc(doc(as.otherDriver, me)));
    await assertFails(getDoc(doc(as.lawyer, me)));
    await assertFails(getDoc(doc(as.visitor, me)));
  });
  it("accepte villeConfirmee et un ancien client qui change seulement la ville", async () => {
    await assertSucceeds(updateDoc(doc(as.driver, me), { villeConfirmee: "" }));
    await assertSucceeds(setDoc(doc(as.driver, me), { ville: "Yaoundé", updatedAt: serverTimestamp() }, { merge: true }));
  });
  it("refuse villeConfirmee invalide, rôle, écriture par un autre", async () => {
    await assertFails(updateDoc(doc(as.driver, me), { villeConfirmee: "x".repeat(41) }));
    await assertFails(updateDoc(doc(as.driver, me), { villeConfirmee: 1 }));
    await assertFails(updateDoc(doc(as.driver, me), { role: "admin" }));
    await assertFails(updateDoc(doc(as.otherDriver, me), { nom: "B" }));
  });
});

describe("lawyers", () => {
  const application = (over = {}) => ({
    nom: "Maître N",
    telephone: "+237600000009",
    ville: "Douala",
    barreau: "B-9",
    verifie: false,
    disponible: false,
    createdAt: serverTimestamp(),
    ...over,
  });
  const email = () => as.as("cand", { firebase: { sign_in_provider: "password" } });
  const me = `lawyers/${LAWYER}`;

  it("candidature avec compte e-mail", async () => {
    await assertSucceeds(setDoc(doc(email(), "lawyers/cand"), application()));
  });
  it("refuse candidature anonyme, déjà validée ou avec champs réservés", async () => {
    const anon = as.as("cand", { firebase: { sign_in_provider: "anonymous" } });
    await assertFails(setDoc(doc(anon, "lawyers/cand"), application()));
    await assertFails(setDoc(doc(email(), "lawyers/cand"), application({ verifie: true })));
    await assertFails(setDoc(doc(email(), "lawyers/cand"), application({ verifiedAt: serverTimestamp() })));
    await assertFails(setDoc(doc(email(), "lawyers/cand"), application({ telegramChatId: "1" })));
  });
  it("modifie numéro, ville, disponibilité, code Telegram", async () => {
    await assertSucceeds(updateDoc(doc(as.lawyer, me), { disponible: false }));
    await assertSucceeds(updateDoc(doc(as.lawyer, me), { disponible: true }));
    await assertSucceeds(updateDoc(doc(as.lawyer, me), { telephone: "699000000", ville: "Yaoundé" }));
    await assertSucceeds(updateDoc(doc(as.lawyer, me), { telegramLinkCode: "Ab1".repeat(8) }));
  });
  it("refuse nom, barreau, verifie, code trop court, disponibilité sans validation", async () => {
    await assertFails(updateDoc(doc(as.lawyer, me), { nom: "Autre" }));
    await assertFails(updateDoc(doc(as.lawyer, me), { barreau: "B-2" }));
    await assertFails(updateDoc(doc(as.lawyer, me), { telegramLinkCode: "abc" }));
    await assertFails(updateDoc(doc(as.removed, `lawyers/${REMOVED}`), { disponible: true }));
    await assertFails(updateDoc(doc(as.removed, `lawyers/${REMOVED}`), { verifie: true }));
  });
  it("lecture : soi ou admin ; écriture admin encore possible en version A", async () => {
    await assertSucceeds(getDoc(doc(as.lawyer, me)));
    await assertSucceeds(getDoc(doc(as.admin, me)));
    await assertFails(getDoc(doc(as.otherLawyer, me)));
    await assertSucceeds(updateDoc(doc(as.admin, me), { verifie: false }));
    await assertFails(deleteDoc(doc(as.otherLawyer, me)));
  });
});

describe("infractions et meta", () => {
  it("lecture publique, écriture réservée", async () => {
    await assertSucceeds(getDoc(doc(as.visitor, "infractions/x")));
    await assertSucceeds(getDoc(doc(as.visitor, "meta/infractions")));
    await assertSucceeds(setDoc(doc(as.admin, "infractions/y"), { libelle: "y" }));
    await assertFails(setDoc(doc(as.driver, "infractions/y"), { libelle: "z" }));
    await assertFails(setDoc(doc(as.admin, "meta/infractions"), { version: 2 }));
  });
});
