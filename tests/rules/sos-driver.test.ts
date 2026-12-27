import { afterAll, beforeAll, beforeEach, describe, it } from "vitest";
import { assertFails, assertSucceeds, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc, Timestamp, updateDoc } from "firebase/firestore";
import { contexts, firestoreEnv, lawyers, newSos, OTHER_DRIVER, position, seed, storedSos, takenSos } from "./helpers";

let env: RulesTestEnvironment;
let as: ReturnType<typeof contexts>;

beforeAll(async () => {
  env = await firestoreEnv("demo-jasam-sos-driver");
});
beforeEach(async () => {
  await env.clearFirestore();
  as = contexts(env);
  await seed(env, {
    ...lawyers(),
    "sos_alerts/open": storedSos(),
    "sos_alerts/taken": takenSos(),
    "sos_alerts/closed": takenSos({ status: "closed", closedAt: Timestamp.now() }),
  });
});
afterAll(() => env?.cleanup());

describe("création : aucun SOS refusé", () => {
  const accepted: [string, Record<string, unknown>][] = [
    ["client actuel ou ancien, ville Douala", {}],
    ["ville vide, authority nulle", { ville: "", authority: null }],
    ["ville libre d'un ancien client", { ville: "Edéa" }],
    ["avec GPS", position()],
    [
      "champs réservés (jamais refusés, nettoyés par le serveur)",
      { notes: "x", notifiedAt: Timestamp.now(), notifiedCount: 3, lawyerNom: "x", takenAt: Timestamp.now() },
    ],
  ];
  it.each(accepted)("accepte : %s", async (_label, over) => {
    await assertSucceeds(setDoc(doc(as.driver, "sos_alerts/new"), newSos(over)));
  });
  it("accepte un conducteur anonyme", async () => {
    await assertSucceeds(setDoc(doc(as.anonymous, "sos_alerts/new"), newSos()));
  });
  it("accepte un ancien client sans les champs facultatifs", async () => {
    const { driverNom, driverTelephone, plaque, position: p, positionAccuracy, ...minimal } = newSos();
    await assertSucceeds(setDoc(doc(as.driver, "sos_alerts/new"), minimal));
  });
  it("accepte le SOS d'un avocat retiré ou orphelin qui conduit", async () => {
    await assertSucceeds(setDoc(doc(as.removed, "sos_alerts/r"), newSos({ driverId: "lawyerRemoved" })));
    await assertSucceeds(setDoc(doc(as.orphan, "sos_alerts/o"), newSos({ driverId: "lawyerOrphan" })));
  });

  it("refuse : non connecté, au nom d'un autre, alertScope, déjà pris", async () => {
    await assertFails(setDoc(doc(as.visitor, "sos_alerts/a"), newSos()));
    await assertFails(setDoc(doc(as.driver, "sos_alerts/b"), newSos({ driverId: OTHER_DRIVER })));
    await assertFails(setDoc(doc(as.driver, "sos_alerts/c"), newSos({ alertScope: "country" })));
    await assertFails(setDoc(doc(as.driver, "sos_alerts/d"), newSos({ status: "taken", lawyerId: "lawyer1" })));
  });
});

describe("suivi par le conducteur", () => {
  it("lit son SOS, pas un autre conducteur ni un visiteur", async () => {
    await assertSucceeds(getDoc(doc(as.driver, "sos_alerts/taken")));
    await assertFails(getDoc(doc(as.otherDriver, "sos_alerts/taken")));
    await assertFails(getDoc(doc(as.visitor, "sos_alerts/open")));
  });
  it("envoie position et fin du direct, même après clôture", async () => {
    for (const id of ["open", "closed"]) {
      await assertSucceeds(updateDoc(doc(as.driver, `sos_alerts/${id}`), position()));
      await assertSucceeds(updateDoc(doc(as.driver, `sos_alerts/${id}`), { liveEndedAt: serverTimestamp() }));
    }
  });
  it("clôt son SOS sans pouvoir le rouvrir ni le supprimer", async () => {
    await assertSucceeds(updateDoc(doc(as.driver, "sos_alerts/open"), { status: "closed", closedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(as.driver, "sos_alerts/closed"), { status: "open" }));
    await assertFails(deleteDoc(doc(as.driver, "sos_alerts/open")));
  });
  it("n'écrit pas alertScope", async () => {
    await assertFails(updateDoc(doc(as.driver, "sos_alerts/open"), { alertScope: "country" }));
  });
});

describe("numéro après le SOS (Q6)", () => {
  const set = (db: typeof as.driver, id: string, driverTelephone: unknown, more = {}) =>
    updateDoc(doc(db, `sos_alerts/${id}`), { driverTelephone, ...more });

  it("ajoute puis corrige tant que le SOS n'est pas clos", async () => {
    for (const id of ["open", "taken"]) {
      await assertSucceeds(set(as.driver, id, "+237600000002"));
      await assertSucceeds(set(as.driver, id, "699000000"));
      await assertSucceeds(set(as.driver, id, "699000000")); // renvoi identique
    }
  });
  it("accepte le renvoi identique après clôture, pas un autre numéro", async () => {
    await seed(env, { "sos_alerts/closed2": takenSos({ status: "closed", driverTelephone: "699000000" }) });
    await assertSucceeds(set(as.driver, "closed2", "699000000"));
    await assertFails(set(as.driver, "closed2", "699000001"));
    await assertFails(set(as.driver, "closed", "699000001"));
  });
  it("refuse effacement, format invalide ou autre champ en même temps", async () => {
    await seed(env, { "sos_alerts/open": storedSos({ driverTelephone: "699111111" }) }); // sinon "" ne change rien, donc accepté
    for (const bad of ["", "1234567", "1".repeat(16), "69+9000000", "699 000 000", 699000000, null]) {
      await assertFails(set(as.driver, "open", bad));
    }
    await assertFails(set(as.driver, "open", "699000000", { driverNom: "x" }));
  });
  it("refuse toute autre personne", async () => {
    for (const db of [as.visitor, as.otherDriver, as.lawyer, as.otherLawyer]) {
      await assertFails(set(db, "taken", "699000000"));
    }
  });
});
