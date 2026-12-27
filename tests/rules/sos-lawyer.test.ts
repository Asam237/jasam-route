import { afterAll, beforeAll, beforeEach, describe, it } from "vitest";
import { assertFails, assertSucceeds, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type Firestore,
} from "firebase/firestore";
import {
  ADMIN,
  contexts,
  firestoreEnv,
  LAWYER,
  lawyers,
  newSos,
  ORPHAN,
  OTHER_LAWYER,
  REMOVED,
  seed,
  storedSos,
  take,
  takenSos,
} from "./helpers";

let env: RulesTestEnvironment;
let as: ReturnType<typeof contexts>;

beforeAll(async () => {
  env = await firestoreEnv("demo-jasam-sos-lawyer");
});
beforeEach(async () => {
  await env.clearFirestore();
  as = contexts(env);
  await seed(env, {
    ...lawyers(),
    "sos_alerts/open": storedSos(),
    "sos_alerts/taken": takenSos(),
    "sos_alerts/closed": takenSos({ status: "closed", closedAt: Timestamp.now() }),
    "sos_alerts/oldRemoved": takenSos({ lawyerId: REMOVED }),
    [`sos_alerts/taken/lawyer_notes/${LAWYER}`]: { text: "n", updatedAt: Timestamp.now() },
    [`sos_alerts/oldRemoved/lawyer_notes/${REMOVED}`]: { text: "n", updatedAt: Timestamp.now() },
  });
});
afterAll(() => env?.cleanup());

const sos = (db: Firestore, id: string) => doc(db, "sos_alerts", id);
const openQuery = (db: Firestore) =>
  query(collection(db, "sos_alerts"), where("status", "==", "open"), where("ville", "==", "Douala"), orderBy("createdAt", "desc"), limit(30));
const mineQuery = (db: Firestore, uid: string) =>
  query(collection(db, "sos_alerts"), where("lawyerId", "==", uid), orderBy("createdAt", "desc"), limit(50));

describe("lecture", () => {
  it("avocat validé : SOS ouverts (version A) et ses dossiers", async () => {
    await assertSucceeds(getDoc(sos(as.otherLawyer, "open")));
    await assertSucceeds(getDocs(openQuery(as.lawyer)));
    await assertSucceeds(getDocs(mineQuery(as.lawyer, LAWYER)));
    await assertSucceeds(getDoc(sos(as.lawyer, "taken")));
    await assertFails(getDoc(sos(as.otherLawyer, "taken")));
  });
  it("avocat retiré ou sans fiche : plus rien, anciens dossiers compris", async () => {
    await assertFails(getDoc(sos(as.removed, "open")));
    await assertFails(getDoc(sos(as.removed, "oldRemoved")));
    await assertFails(getDocs(openQuery(as.removed)));
    await assertFails(getDocs(mineQuery(as.removed, REMOVED)));
    await assertFails(getDoc(sos(as.orphan, "open")));
  });
  it("admin : lit tout SOS", async () => {
    await assertSucceeds(getDoc(sos(as.admin, "taken")));
    await assertSucceeds(getDocs(openQuery(as.admin)));
  });
});

describe("prise en charge", () => {
  it("accepte sans lecture préalable, sous l'identité de la fiche", async () => {
    await assertSucceeds(updateDoc(sos(as.lawyer, "open"), take(LAWYER, "Maître Un")));
  });
  it("refuse une seconde prise, un SOS clos ou introuvable", async () => {
    await assertFails(updateDoc(sos(as.otherLawyer, "taken"), take(OTHER_LAWYER, "Maître Deux")));
    await assertFails(updateDoc(sos(as.otherLawyer, "closed"), take(OTHER_LAWYER, "Maître Deux")));
    await assertFails(updateDoc(sos(as.lawyer, "nothing"), take(LAWYER, "Maître Un")));
  });
  it("refuse un faux nom, un faux numéro, l'uid d'un autre", async () => {
    await assertFails(updateDoc(sos(as.lawyer, "open"), take(LAWYER, "Maître Célèbre")));
    await assertFails(updateDoc(sos(as.lawyer, "open"), take(LAWYER, "Maître Un", { lawyerTelephone: "699999999" })));
    await assertFails(updateDoc(sos(as.lawyer, "open"), take(OTHER_LAWYER, "Maître Un")));
  });
  it("refuse un avocat retiré, sans fiche, un conducteur", async () => {
    await assertFails(updateDoc(sos(as.removed, "open"), take(REMOVED, "Maître Retiré")));
    await assertFails(updateDoc(sos(as.orphan, "open"), take(ORPHAN, "x")));
    await assertFails(updateDoc(sos(as.driver, "open"), take("driver1", "x")));
  });
  it("laisse l'admin prendre un dossier sous son uid", async () => {
    await assertSucceeds(updateDoc(sos(as.admin, "open"), take(ADMIN, "admin@example.org", { lawyerTelephone: "" })));
  });
});

describe("suivi du dossier", () => {
  it("assigné : ouvre, annote (ancien client), clôt", async () => {
    await assertSucceeds(updateDoc(sos(as.lawyer, "taken"), { openedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(sos(as.lawyer, "taken"), { notes: "ancien client" }));
    await assertSucceeds(updateDoc(sos(as.lawyer, "taken"), { status: "closed", closedAt: serverTimestamp() }));
  });
  it("openedAt accepté sur un dossier clos, réouverture refusée", async () => {
    await assertSucceeds(updateDoc(sos(as.lawyer, "closed"), { openedAt: serverTimestamp() }));
    await assertFails(updateDoc(sos(as.lawyer, "closed"), { status: "taken" }));
    await assertFails(updateDoc(sos(as.lawyer, "taken"), { status: "open" }));
  });
  it("refuse un autre avocat, un avocat retiré, un changement de conducteur", async () => {
    await assertFails(updateDoc(sos(as.otherLawyer, "taken"), { openedAt: serverTimestamp() }));
    await assertFails(updateDoc(sos(as.removed, "oldRemoved"), { status: "closed", closedAt: serverTimestamp() }));
    await assertFails(updateDoc(sos(as.lawyer, "taken"), { driverId: LAWYER }));
  });
});

describe("notes (lawyer_notes)", () => {
  const note = (db: Firestore, sosId: string, uid: string) => doc(db, "sos_alerts", sosId, "lawyer_notes", uid);
  const content = (over = {}) => ({ text: "Faits", updatedAt: serverTimestamp(), ...over });

  it("auteur assigné : écrit et lit", async () => {
    await assertSucceeds(setDoc(note(as.lawyer, "taken", LAWYER), content()));
    await assertSucceeds(getDoc(note(as.lawyer, "taken", LAWYER)));
  });
  it("refuse conducteur, admin, autre avocat, avocat retiré", async () => {
    for (const db of [as.driver, as.admin, as.otherLawyer]) await assertFails(getDoc(note(db, "taken", LAWYER)));
    await assertFails(getDoc(note(as.removed, "oldRemoved", REMOVED)));
    await assertFails(setDoc(note(as.removed, "oldRemoved", REMOVED), content()));
    await assertFails(setDoc(note(as.otherLawyer, "taken", OTHER_LAWYER), content()));
    await assertFails(setDoc(note(as.driver, "taken", LAWYER), content()));
  });
  it("refuse un champ en plus ou un texte trop long", async () => {
    await assertFails(setDoc(note(as.lawyer, "taken", LAWYER), content({ autre: 1 })));
    await assertFails(setDoc(note(as.lawyer, "taken", LAWYER), content({ text: "x".repeat(4001) })));
  });
});

describe("avocat écarté (D2)", () => {
  beforeEach(() => seed(env, { "sos_alerts/excluded": storedSos({ excludedLawyerIds: [LAWYER] }) }));

  it("refuse l'avocat écarté, accepte un autre", async () => {
    await assertFails(updateDoc(sos(as.lawyer, "excluded"), take(LAWYER, "Maître Un")));
    await assertSucceeds(updateDoc(sos(as.otherLawyer, "excluded"), take(OTHER_LAWYER, "Maître Deux")));
  });
  it("aucun client ne crée ni n'efface la liste", async () => {
    await assertFails(updateDoc(sos(as.lawyer, "excluded"), { excludedLawyerIds: [] }));
    await assertFails(updateDoc(sos(as.lawyer, "excluded"), { ...take(LAWYER, "Maître Un"), excludedLawyerIds: [] }));
    await assertFails(updateDoc(sos(as.driver, "excluded"), { excludedLawyerIds: [] }));
    await assertFails(setDoc(sos(as.driver, "new"), newSos({ excludedLawyerIds: [LAWYER] })));
  });
});
