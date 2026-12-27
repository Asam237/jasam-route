import { afterAll, beforeAll, describe, it } from "vitest";
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { deleteObject, getBytes, ref, uploadBytes, type FirebaseStorage } from "firebase/storage";
import { ADMIN, DRIVER, LAWYER, lawyers, OTHER_DRIVER, OTHER_LAWYER, readRepoFile, REMOVED, seed, takenSos } from "./helpers";

// `firestore.get` des règles Storage lit le projet de l'émulateur : pas d'identifiant propre à ce fichier.
const projectId = process.env.GCLOUD_PROJECT ?? "demo-jasam-route";

// Ignoré (et affiché comme tel) si l'émulateur Storage n'est pas démarré.
describe.skipIf(!process.env.FIREBASE_STORAGE_EMULATOR_HOST)("storage.rules", () => {
  let env: RulesTestEnvironment;
  const run = Date.now();
  const taken = `taken${run}`;
  const byAdmin = `byAdmin${run}`;
  const oldRemoved = `removed${run}`;
  const audio = new Uint8Array([1, 2, 3]);
  const meta = { contentType: "audio/webm" };

  const st = (uid: string, claims: Record<string, unknown> = {}) =>
    env.authenticatedContext(uid, claims).storage() as unknown as FirebaseStorage;
  const file = (storage: FirebaseStorage, sosId: string, name = "00000.webm") => ref(storage, `audio/${sosId}/${name}`);

  beforeAll(async () => {
    env = await initializeTestEnvironment({
      projectId,
      firestore: { rules: readRepoFile("firestore.rules") },
      storage: { rules: readRepoFile("storage.rules") },
    });
    await seed(env, {
      ...lawyers(),
      [`sos_alerts/${taken}`]: takenSos(),
      [`sos_alerts/${byAdmin}`]: takenSos({ lawyerId: ADMIN }),
      [`sos_alerts/${oldRemoved}`]: takenSos({ lawyerId: REMOVED }),
    });
    await env.withSecurityRulesDisabled(async (ctx) => {
      for (const id of [taken, byAdmin, oldRemoved]) {
        await uploadBytes(file(ctx.storage() as unknown as FirebaseStorage, id), audio, meta);
      }
    });
  });
  afterAll(() => env?.cleanup());

  it("conducteur : envoie (anonyme compris) et lit", async () => {
    const anon = st(DRIVER, { firebase: { sign_in_provider: "anonymous" } });
    await assertSucceeds(uploadBytes(file(anon, taken, "00001.webm"), audio, meta));
    await assertSucceeds(getBytes(file(st(DRIVER), taken)));
  });
  it("refuse envoi par un autre, type non audio, réécriture, suppression", async () => {
    await assertFails(uploadBytes(file(st(OTHER_DRIVER), taken, "00002.webm"), audio, meta));
    await assertFails(uploadBytes(file(st(DRIVER), taken, "00003.webm"), audio, { contentType: "text/plain" }));
    await assertFails(uploadBytes(file(st(DRIVER), taken), audio, meta));
    await assertFails(deleteObject(file(st(DRIVER), taken)));
  });
  it("avocat assigné et admin assigné lisent", async () => {
    await assertSucceeds(getBytes(file(st(LAWYER, { role: "lawyer" }), taken)));
    await assertSucceeds(getBytes(file(st(ADMIN, { role: "admin" }), byAdmin)));
  });
  it("refuse autre avocat, avocat retiré, admin non assigné, autre conducteur, visiteur", async () => {
    await assertFails(getBytes(file(st(OTHER_LAWYER, { role: "lawyer" }), taken)));
    await assertFails(getBytes(file(st(REMOVED, { role: "lawyer" }), oldRemoved)));
    await assertFails(getBytes(file(st(ADMIN, { role: "admin" }), taken)));
    await assertFails(getBytes(file(st(OTHER_DRIVER), taken)));
    await assertFails(getBytes(file(env.unauthenticatedContext().storage() as unknown as FirebaseStorage, taken)));
  });
});
