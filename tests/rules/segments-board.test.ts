import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertFails, assertSucceeds, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type Firestore,
} from "firebase/firestore";
import { ADMIN, chunk, contexts, firestoreEnv, lawyers, readRepoFile, REMOVED, seed, storedSos, takenSos } from "./helpers";

let env: RulesTestEnvironment;
let as: ReturnType<typeof contexts>;

beforeAll(async () => {
  env = await firestoreEnv("demo-jasam-segments");
});
beforeEach(async () => {
  await env.clearFirestore();
  as = contexts(env);
  const existing = chunk("taken", { uploadedAt: Timestamp.now() });
  await seed(env, {
    ...lawyers(),
    "sos_alerts/open": storedSos(),
    "sos_alerts/taken": takenSos(),
    "sos_alerts/closed": takenSos({ status: "closed" }),
    "sos_alerts/oldRemoved": takenSos({ lawyerId: REMOVED }),
    "sos_alerts/byAdmin": takenSos({ lawyerId: ADMIN }),
    "sos_alerts/taken/chunks/00000": existing,
    "sos_alerts/oldRemoved/chunks/00000": existing,
    "sos_alerts/byAdmin/chunks/00000": existing,
    "sos_board/open": { ville: "Douala", createdAt: Timestamp.now(), authority: "POLICE", alertScope: "city" },
  });
});
afterAll(() => env?.cleanup());

const segment = (db: Firestore, sosId: string, id = "00000") => doc(db, "sos_alerts", sosId, "chunks", id);

describe("segments : création", () => {
  const accepted: [string, Record<string, unknown>][] = [
    ["ancien client, sans marque", {}],
    ["interruptedAfter", { interruptedAfter: "reload" }],
    ["interruptedBefore", { interruptedBefore: "reload" }],
    ["les deux marques", { interruptedAfter: "reload", interruptedBefore: "reload" }],
  ];
  it.each(accepted)("accepte : %s", async (_label, over) => {
    await assertSucceeds(setDoc(segment(as.driver, "open"), chunk("open", over)));
  });
  it("accepte un anonyme et un SOS clos", async () => {
    await assertSucceeds(setDoc(segment(as.anonymous, "open"), chunk("open")));
    await assertSucceeds(setDoc(segment(as.driver, "closed"), chunk("closed")));
  });
  it.each([null, "crash", true])("refuse la marque %s", async (mark) => {
    await assertFails(setDoc(segment(as.driver, "open"), chunk("open", { interruptedAfter: mark })));
    await assertFails(setDoc(segment(as.driver, "open"), chunk("open", { interruptedBefore: mark })));
  });
  it("refuse un autre conducteur, un avocat, un champ inconnu, une modification", async () => {
    await assertFails(setDoc(segment(as.otherDriver, "open"), chunk("open")));
    await assertFails(setDoc(segment(as.lawyer, "taken", "00001"), chunk("taken")));
    await assertFails(setDoc(segment(as.driver, "open"), chunk("open", { autre: 1 })));
    await assertFails(updateDoc(segment(as.driver, "taken"), { interruptedAfter: "reload" }));
    await assertFails(deleteDoc(segment(as.driver, "taken")));
  });
});

describe("segments : lecture", () => {
  const list = (db: Firestore, sosId: string) => query(collection(db, "sos_alerts", sosId, "chunks"), orderBy("seq", "asc"));

  it("conducteur du SOS et avocat assigné", async () => {
    await assertSucceeds(getDocs(list(as.driver, "taken")));
    await assertSucceeds(getDocs(list(as.lawyer, "taken")));
  });
  it("admin seulement s'il a pris le dossier (Q3)", async () => {
    await assertSucceeds(getDocs(list(as.admin, "byAdmin")));
    await assertFails(getDocs(list(as.admin, "taken")));
    await assertFails(getDoc(segment(as.admin, "taken")));
  });
  it("refuse avocat retiré, autre avocat, autre conducteur", async () => {
    await assertFails(getDoc(segment(as.removed, "oldRemoved")));
    await assertFails(getDocs(list(as.removed, "oldRemoved")));
    await assertFails(getDoc(segment(as.otherLawyer, "taken")));
    await assertFails(getDoc(segment(as.otherDriver, "taken")));
  });
});

describe("sos_board", () => {
  const q1 = (db: Firestore) =>
    query(collection(db, "sos_board"), where("ville", "in", ["Douala", ""]), orderBy("createdAt", "desc"), limit(30));
  const q2 = (db: Firestore) =>
    query(collection(db, "sos_board"), where("alertScope", "==", "country"), orderBy("createdAt", "desc"), limit(30));

  it("avocat validé et admin : lecture", async () => {
    for (const db of [as.lawyer, as.admin]) {
      await assertSucceeds(getDocs(q1(db)));
      await assertSucceeds(getDocs(q2(db)));
      await assertSucceeds(getDoc(doc(db, "sos_board/open")));
    }
  });
  it("refuse visiteur, conducteur, avocat retiré ou sans fiche", async () => {
    for (const db of [as.visitor, as.driver, as.removed, as.orphan]) {
      await assertFails(getDocs(q1(db)));
      await assertFails(getDoc(doc(db, "sos_board/open")));
    }
  });
  it("aucune écriture par un client, admin compris", async () => {
    for (const db of [as.driver, as.lawyer, as.admin]) {
      await assertFails(setDoc(doc(db, "sos_board/x"), { ville: "" }));
      await assertFails(deleteDoc(doc(db, "sos_board/open")));
    }
  });
  // L'émulateur n'exige pas les index composites : seule leur déclaration est vérifiée ici.
  it("déclare les index des deux requêtes", () => {
    const { indexes } = JSON.parse(readRepoFile("firestore.indexes.json")) as {
      indexes: { collectionGroup: string; fields: { fieldPath: string }[] }[];
    };
    const board = indexes.filter((i) => i.collectionGroup === "sos_board").map((i) => i.fields.map((f) => f.fieldPath).join(","));
    expect(board).toEqual(["ville,createdAt", "alertScope,createdAt"]);
  });
});
