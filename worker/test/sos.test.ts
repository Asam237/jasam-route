import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { newToken, segment, sha, startServer, uidOf, type Server } from "./harness";

let s: Server;
let drv: string;
beforeAll(async () => void (s = await startServer()));
afterAll(() => s.stop());
beforeEach(async () => {
  await s.reset();
  drv = newToken();
});

const full = {
  driverNom: "Awa", driverTelephone: "+237699112233", plaque: "LT 1", ville: "Douala", authority: "POLICE",
  position: { lat: 4, lng: 9, accuracy: 12 }, clientCreatedAt: 1000,
};
const create = (id = "s1", token = drv, body: unknown = full) => s.call(token, "PUT", `sos/${id}`, body);

describe("création : aucun SOS refusé", () => {
  it("complet", async () => {
    expect((await create()).body).toMatchObject({
      id: "s1", driverId: uidOf(drv), driverNom: "Awa", status: "open", lawyerId: null, authority: "POLICE", clientCreatedAt: 1000,
      position: { latitude: 4, longitude: 9 }, positionAccuracy: 12,
    });
  });

  it.each([
    ["vide", {}],
    ["ville inconnue", { ville: "Nulle part" }],
    ["type d'agent inconnu", { authority: "<b>x</b>" }],
    ["champs trop longs", { driverNom: "x".repeat(500), driverTelephone: "9".repeat(90), plaque: "p".repeat(99), ville: "v".repeat(99) }],
    ["types inattendus", { driverNom: 3, driverTelephone: null, position: "ici", clientCreatedAt: "hier" }],
    ["position hors limites", { position: { lat: 400, lng: 9, accuracy: 1 } }],
    ["champs réservés ignorés", { status: "taken", lawyerId: "moi", alertScope: "country", driverId: "autre", createdAt: 1 }],
  ])("%s", async (_label, body) => {
    const r = await create("s1", drv, body);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: "open", lawyerId: null, driverId: uidOf(drv) });
    expect(Math.abs(r.body.createdAt - Date.now())).toBeLessThan(10_000);
    expect(r.body.driverNom.length).toBeLessThanOrEqual(80);
  });

  it("renvoyé deux fois, même en parallèle : un seul dossier, une seule alerte", async () => {
    await s.lawyer(1);
    const all = await Promise.all([1, 2, 3].map(() => create()));
    expect(all.map((r) => r.status)).toEqual([200, 200, 200]);
    await new Promise((r) => setTimeout(r, 500));
    expect(s.to(1).filter((m) => m.text.includes("SOS"))).toHaveLength(1);
  });

  it("l'identifiant d'un autre conducteur ne donne ni lecture ni écriture", async () => {
    await create();
    const other = await create("s1", newToken(), { driverNom: "Pirate" });
    expect(other.status).toBe(403);
    expect(JSON.stringify(other.body)).not.toContain("Awa");
    expect(await s.row("s1")).toMatchObject({ driver_nom: "Awa" });
  });

  it("un avocat, même retiré, peut lancer un SOS", async () => {
    const l = await s.lawyer(1, { verifie: false });
    expect((await create("s1", l.token)).status).toBe(200);
  });
});

describe("suivi par le conducteur", () => {
  it("lit le sien ; un autre reçoit la même réponse que pour un dossier absent", async () => {
    await create();
    expect((await s.call(drv, "GET", "sos/s1")).status).toBe(200);
    const [hidden, absent] = await Promise.all([s.call(newToken(), "GET", "sos/s1"), s.call(newToken(), "GET", "sos/rien")]);
    expect(hidden).toEqual(absent);
    expect(hidden.code).toBe("permission-denied");
  });

  it("position et fin du direct acceptées même après clôture ; pas de réouverture", async () => {
    await create();
    expect((await s.call(drv, "POST", "sos/s1/close")).body.status).toBe("closed");
    expect((await s.call(drv, "PATCH", "sos/s1", { position: { lat: 5, lng: 10, accuracy: 3 } })).body.position).toEqual({ latitude: 5, longitude: 10 });
    const ended = (await s.call(drv, "PATCH", "sos/s1", { liveEnded: true })).body;
    expect(ended).toMatchObject({ status: "closed", liveEndedAt: expect.any(Number) });
    expect((await s.call(drv, "PATCH", "sos/s1", { liveEnded: true })).body.liveEndedAt).toBe(ended.liveEndedAt);
  });

  it.each([{ status: "open" }, { alertScope: "city" }, { lawyerId: null }, { driverTelephone: "+237699000000", ville: "Kribi" }, { liveEnded: false }])(
    "champ réservé refusé : %o",
    async (patch) => {
      await create();
      expect((await s.call(drv, "PATCH", "sos/s1", patch)).status).toBe(400);
    },
  );

  it("numéro : corrigé tant que le dossier n'est pas clos, renvoi identique accepté ensuite (Q6)", async () => {
    await create();
    const phone = (driverTelephone: string, token = drv) => s.call(token, "PATCH", "sos/s1", { driverTelephone });
    expect((await phone("+237677000000")).body.driverTelephone).toBe("+237677000000");
    for (const bad of ["", "123", "<b>", "+2376 77"]) expect((await phone(bad)).status).toBe(400);
    expect((await phone("+237677000001", newToken())).status).toBe(403);
    await s.call(drv, "POST", "sos/s1/close");
    expect((await phone("+237677000000")).status).toBe(200);
    expect((await phone("+237677000009")).code).toBe("failed-precondition");
  });
});

describe("segments audio", () => {
  const audio = (n: number) => new TextEncoder().encode(`audio-${n}`);
  const put = (seq: number, data = audio(seq), headers = segment(data), token = drv, id = "s1") => s.call(token, "PUT", `sos/${id}/chunks/${seq}`, data, headers);

  it("envoi, liste chaînée et relecture à l'octet près", async () => {
    await create();
    await put(0);
    await put(1, audio(1), segment(audio(1), sha(audio(0)), { interruptedAfter: "reload" }));
    const list = (await s.call(drv, "GET", "sos/s1/chunks")).body;
    expect(list).toMatchObject([
      { id: "00000", seq: 0, sha256: sha(audio(0)), prevSha256: null, size: 7, mimeType: "audio/webm;codecs=opus", interruptedAfter: null },
      { seq: 1, prevSha256: sha(audio(0)), interruptedAfter: "reload" },
    ]);
    expect((await s.call(drv, "GET", "sos/s1/chunks/1")).body).toBe("audio-1");
  });

  it("renvoi identique accepté sans doublon, contenu différent refusé, original intact", async () => {
    await create();
    const sent = await Promise.all([put(0), put(0), put(0)]);
    expect(sent.map((r) => r.status)).toEqual([200, 200, 200]);
    expect((await put(0, audio(9))).code).toBe("conflict");
    expect((await s.call(drv, "GET", "sos/s1/chunks/0")).body).toBe("audio-0");
  });

  it("empreinte fausse, type non audio, vide ou marque inconnue : refusés", async () => {
    await create();
    expect((await put(0, audio(0), segment(audio(1)))).status).toBe(400);
    expect((await put(0, audio(0), segment(audio(0), null, { mimeType: "text/html" }))).status).toBe(400);
    expect((await put(0, audio(0), segment(audio(0), null, { ext: "../x" }))).status).toBe(400);
    expect((await put(0, audio(0), segment(audio(0), null, { interruptedAfter: "crash" }))).status).toBe(400);
    expect((await put(0, new Uint8Array())).status).toBe(400);
    expect((await put(0, new Uint8Array(5_000_001))).status).toBe(400);
    expect((await s.call(drv, "GET", "sos/s1/chunks")).body).toEqual([]);
  });

  it("dossier clos : l'audio restant est encore accepté ; un tiers ou un SOS absent refusés", async () => {
    await create();
    await s.call(drv, "POST", "sos/s1/close");
    expect((await put(0)).status).toBe(200);
    expect((await put(1, audio(1), segment(audio(1)), newToken())).status).toBe(403);
    expect((await put(0, audio(0), segment(audio(0)), drv, "absent")).status).toBe(403);
  });

  it("la base elle-même refuse de modifier ou d'effacer une fiche", async () => {
    await create();
    await put(0);
    await expect(s.db.prepare("UPDATE chunks SET sha256 = 'x'").run()).rejects.toThrow(/append-only/);
    await expect(s.db.prepare("DELETE FROM chunks").run()).rejects.toThrow(/append-only/);
  });

  it("lecture : conducteur et avocat du dossier ; ni autre avocat, ni admin non assigné (Q3), ni tiers", async () => {
    await create();
    await put(0);
    const [mine, other, boss] = [await s.lawyer(1), await s.lawyer(2), await s.admin()];
    const read = async (t: string) => [(await s.call(t, "GET", "sos/s1/chunks")).status, (await s.call(t, "GET", "sos/s1/chunks/0")).status];
    for (const t of [mine.token, other.token, boss.token, newToken()]) expect(await read(t)).toEqual([403, 403]);
    await s.call(mine.token, "POST", "sos/s1/take");
    expect(await read(mine.token)).toEqual([200, 200]);
    expect(await read(other.token)).toEqual([403, 403]);
    expect(await read(boss.token)).toEqual([403, 403]);
    await s.db.prepare("UPDATE lawyers SET verifie = 0 WHERE uid = ?").bind(mine.uid).run();
    expect(await read(mine.token)).toEqual([403, 403]);
  });

  it("admin qui a pris le dossier : écoute", async () => {
    await create();
    await put(0);
    const boss = await s.admin();
    await s.call(boss.token, "POST", "sos/s1/take");
    expect((await s.call(boss.token, "GET", "sos/s1/chunks/0")).status).toBe(200);
  });
});

it("sans R2, l'audio est gardé dans D1 et relu à l'identique", async () => {
  const alone = await startServer({ r2: false });
  try {
    const t = newToken();
    const data = new Uint8Array(90_000).map((_, i) => i % 251);
    await alone.call(t, "PUT", "sos/s1", {});
    expect((await alone.call(t, "PUT", "sos/s1/chunks/0", data, segment(data))).status).toBe(200);
    const res = await fetch(`${alone.origin}/api/sos/s1/chunks/0`, { headers: { Authorization: `Bearer ${t}` } });
    expect(sha(new Uint8Array(await res.arrayBuffer()))).toBe(sha(data));
    expect((await alone.call(t, "PUT", "sos/s1/chunks/1", new Uint8Array(1_900_001), segment(new Uint8Array(1_900_001)))).status).toBe(400);
  } finally {
    await alone.stop();
  }
});

it("R2 ajouté plus tard : l'audio déjà gardé dans D1 reste lisible", async () => {
  const t = newToken();
  const data = new Uint8Array([4, 5, 6]);
  await s.call(t, "PUT", "sos/ancien", {});
  await s.call(t, "PUT", "sos/ancien/chunks/0", data, segment(data));
  const chunk = await s.db.prepare("SELECT path FROM chunks WHERE sos_id = 'ancien'").first<{ path: string }>();
  await (await s.mf.getR2Bucket("AUDIO")).delete(chunk!.path);
  await s.db.prepare("INSERT INTO audio_blobs (path, data) VALUES (?, ?)").bind(chunk!.path, data).run();
  const res = await fetch(`${s.origin}/api/sos/ancien/chunks/0`, { headers: { Authorization: `Bearer ${t}` } });
  expect(sha(new Uint8Array(await res.arrayBuffer()))).toBe(sha(data));
});

describe("suppression du compte (option B)", () => {
  it("détache les SOS, clôt les ouverts, garde l'audio, prévient l'avocat, ferme la session", async () => {
    const l = await s.lawyer(1);
    const who = await s.login(50);
    await create("pris", who.token);
    await create("ouvert", who.token);
    const data = new Uint8Array([1, 2, 3]);
    await s.call(who.token, "PUT", "sos/pris/chunks/0", data, segment(data));
    await s.call(l.token, "POST", "sos/pris/take");
    expect((await s.call(who.token, "DELETE", "account")).status).toBe(200);
    const gone = { driver_id: "", driver_nom: "", driver_telephone: "", plaque: "", lat: null, lng: null };
    expect(await s.row("pris")).toMatchObject({ ...gone, status: "taken", ville: "Douala" });
    expect(await s.row("ouvert")).toMatchObject({ ...gone, status: "closed" });
    expect((await s.call(l.token, "GET", "sos/pris/chunks")).body).toHaveLength(1);
    expect((await s.call(who.token, "GET", "me")).status).toBe(401);
    await expect.poll(() => s.to(1).some((m) => /supprimé son compte/.test(m.text))).toBe(true);
    expect(JSON.stringify(s.to(1))).not.toMatch(/Awa|699112233/);
  });

  it("aboutit même si Telegram est en panne, et pour un compte jamais écrit", async () => {
    const l = await s.lawyer(1);
    await create();
    await s.call(l.token, "POST", "sos/s1/take");
    s.telegram.down = true;
    expect((await s.call(drv, "DELETE", "account")).status).toBe(200);
    const unknown = newToken();
    expect((await s.call(unknown, "DELETE", "account")).status).toBe(200);
    expect((await s.call(unknown, "GET", "me")).status).toBe(401);
  });

  it("avocat : dossiers en cours rendus, fiche supprimée, notes gardées", async () => {
    const l = await s.lawyer(1);
    await create();
    await s.call(l.token, "POST", "sos/s1/take");
    await s.call(l.token, "PUT", "sos/s1/note", { text: "vu" });
    await s.call(l.token, "DELETE", "account");
    expect(await s.row("s1")).toMatchObject({ status: "open", lawyer_id: null, driver_nom: "Awa" });
    expect(await s.db.prepare("SELECT COUNT(*) AS n FROM lawyers").first()).toEqual({ n: 0 });
    expect(await s.db.prepare("SELECT text FROM notes").first()).toEqual({ text: "vu" });
  });
});
