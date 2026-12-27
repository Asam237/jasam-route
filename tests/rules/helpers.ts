import { readFileSync } from "node:fs";
import { initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { doc, GeoPoint, serverTimestamp, setDoc, Timestamp, type Firestore } from "firebase/firestore";

export const readRepoFile = (name: string) => readFileSync(new URL(`../../${name}`, import.meta.url), "utf8");

/** Un projet fictif par fichier de test : les fichiers s'exécutent en parallèle sans se gêner. */
export function firestoreEnv(projectId: string): Promise<RulesTestEnvironment> {
  return initializeTestEnvironment({ projectId, firestore: { rules: readRepoFile("firestore.rules") } });
}

export const DRIVER = "driver1";
export const OTHER_DRIVER = "driver2";
export const LAWYER = "lawyer1";
export const OTHER_LAWYER = "lawyer2";
/** Validation retirée, mais jeton `lawyer` encore valide. */
export const REMOVED = "lawyerRemoved";
/** Jeton `lawyer` sans fiche. */
export const ORPHAN = "lawyerOrphan";
export const ADMIN = "admin1";

export function contexts(env: RulesTestEnvironment) {
  const db = (uid: string, claims: Record<string, unknown> = {}) =>
    env.authenticatedContext(uid, claims).firestore() as unknown as Firestore;
  return {
    visitor: env.unauthenticatedContext().firestore() as unknown as Firestore,
    anonymous: db(DRIVER, { firebase: { sign_in_provider: "anonymous" } }),
    driver: db(DRIVER),
    otherDriver: db(OTHER_DRIVER),
    lawyer: db(LAWYER, { role: "lawyer" }),
    otherLawyer: db(OTHER_LAWYER, { role: "lawyer" }),
    removed: db(REMOVED, { role: "lawyer" }),
    orphan: db(ORPHAN, { role: "lawyer" }),
    admin: db(ADMIN, { role: "admin" }),
    as: db,
  };
}

/** Écrit des données sans règles (rôle du serveur). */
export async function seed(env: RulesTestEnvironment, docs: Record<string, Record<string, unknown>>) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore() as unknown as Firestore;
    for (const [path, data] of Object.entries(docs)) await setDoc(doc(db, path), data);
  });
}

export const lawyerDoc = (nom: string, verifie = true) => ({
  nom,
  telephone: "+237600000001",
  ville: "Douala",
  barreau: "B-1",
  verifie,
  disponible: verifie,
  createdAt: Timestamp.now(),
});

export const lawyers = () => ({
  [`lawyers/${LAWYER}`]: lawyerDoc("Maître Un"),
  [`lawyers/${OTHER_LAWYER}`]: lawyerDoc("Maître Deux"),
  [`lawyers/${REMOVED}`]: lawyerDoc("Maître Retiré", false),
});

/** Document créé par le client actuel et par les anciens (src/sos/uploader.ts). */
export const newSos = (over: Record<string, unknown> = {}) => ({
  driverId: DRIVER,
  driverNom: "",
  driverTelephone: "",
  plaque: "",
  ville: "Douala",
  authority: "POLICE",
  status: "open",
  lawyerId: null,
  position: null,
  positionAccuracy: null,
  createdAt: serverTimestamp(),
  clientCreatedAt: Timestamp.now(),
  ...over,
});

export const storedSos = (over: Record<string, unknown> = {}) => newSos({ createdAt: Timestamp.now(), ...over });

export const takenSos = (over: Record<string, unknown> = {}) =>
  storedSos({
    status: "taken",
    lawyerId: LAWYER,
    lawyerNom: "Maître Un",
    lawyerTelephone: "+237600000001",
    takenAt: Timestamp.now(),
    ...over,
  });

export const take = (uid: string, nom: string, over: Record<string, unknown> = {}) => ({
  status: "taken",
  lawyerId: uid,
  lawyerNom: nom,
  lawyerTelephone: "+237600000001",
  takenAt: serverTimestamp(),
  ...over,
});

export const chunk = (sosId: string, over: Record<string, unknown> = {}) => ({
  seq: 0,
  storagePath: `audio/${sosId}/00000.webm`,
  sha256: "a".repeat(64),
  prevSha256: null,
  recordedAt: Timestamp.now(),
  uploadedAt: serverTimestamp(),
  size: 1000,
  mimeType: "audio/webm",
  durationMs: 30000,
  ...over,
});

export const position = () => ({ position: new GeoPoint(4.05, 9.7), positionAccuracy: 12 });
