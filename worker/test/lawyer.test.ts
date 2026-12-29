import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { newToken, startServer, type Server } from "./harness";

let s: Server;
let drv: string;
beforeAll(async () => void (s = await startServer()));
afterAll(() => s.stop());
beforeEach(async () => {
  await s.reset();
  drv = newToken();
});

const sos = (id = "s1", ville = "Douala", token = drv) =>
  s.call(token, "PUT", `sos/${id}`, { driverNom: "Awa", driverTelephone: "+237699112233", plaque: "LT 1", ville, position: { lat: 4, lng: 9, accuracy: 1 } });
const act = (t: string, action: string, id = "s1") => s.call(t, "POST", `sos/${id}/${action}`);

describe("avant la prise", () => {
  it("tableau : quatre champs, sans donnée personnelle ; le dossier est illisible", async () => {
    const l = await s.lawyer(1);
    await sos();
    const { body } = await s.call(l.token, "GET", "board?ville=Douala&size=30");
    expect(body.hasMore).toBe(false);
    expect(Object.keys(body.list[0]).sort()).toEqual(["alertScope", "authority", "createdAt", "id", "ville"]);
    expect(Object.keys((await s.call(l.token, "GET", "board/s1")).body).sort()).toEqual(["alertScope", "authority", "createdAt", "id", "ville"]);
    expect((await s.call(l.token, "GET", "sos/s1")).status).toBe(403);
    expect((await s.call(l.token, "GET", "sos/s1/chunks")).status).toBe(403);
  });

  it("ville demandée, sans ville et alertes nationales, du plus récent au plus ancien, avec suite", async () => {
    const l = await s.lawyer(1);
    await sos("a", "Douala");
    await sos("b", "");
    await sos("c", "Kribi");
    await sos("d", "Kribi");
    await s.db.batch([
      ...["a", "b", "c", "d"].map((id, i) => s.db.prepare("UPDATE sos SET created_at = ?, alert_scope = NULL, notified_at = 1 WHERE id = ?").bind(i, id)),
      s.db.prepare("UPDATE sos SET alert_scope = 'country' WHERE id = 'd'"),
    ]);
    const ids = async (size: number) => {
      const { body } = await s.call(l.token, "GET", `board?ville=Douala&size=${size}`);
      return [body.list.map((x: { id: string }) => x.id), body.hasMore];
    };
    expect(await ids(30)).toEqual([["d", "b", "a"], false]);
    expect(await ids(2)).toEqual([["d", "b"], true]);
  });

  it("refusé à un conducteur et à un avocat non validé", async () => {
    const pending = await s.lawyer(1, { verifie: false });
    await sos();
    for (const t of [newToken(), pending.token]) {
      for (const path of ["board", "board/s1", "assigned"]) expect((await s.call(t, "GET", path)).status).toBe(403);
      expect((await act(t, "take")).status).toBe(403);
    }
  });
});

describe("prise en charge", () => {
  it("identité de la fiche, quoi qu'envoie le client ; le dossier devient lisible et quitte le tableau", async () => {
    const l = await s.lawyer(1, { nom: "Me Ngo" });
    await sos();
    const r = await s.call(l.token, "POST", "sos/s1/take", { lawyerNom: "Faux", lawyerId: "autre" });
    expect(r.body).toMatchObject({ status: "taken", lawyerId: l.uid, lawyerNom: "Me Ngo", lawyerTelephone: "+237677000001", driverTelephone: "+237699112233" });
    expect((await s.call(l.token, "GET", "board?ville=Douala")).body.list).toEqual([]);
    expect((await s.call(l.token, "GET", "assigned")).body).toHaveLength(1);
    expect((await s.db.prepare("SELECT type, lawyer_id FROM audit").all()).results).toEqual([{ type: "take", lawyer_id: l.uid }]);
  });

  it("cinq avocats en même temps : un seul gagne", async () => {
    const all = await Promise.all([1, 2, 3, 4, 5].map((n) => s.lawyer(n)));
    await sos();
    const results = await Promise.all(all.map((l) => act(l.token, "take")));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409, 409, 409]);
    const winner = all[results.findIndex((r) => r.status === 200)];
    expect((await s.row("s1"))!.lawyer_id).toBe(winner.uid);
  });

  it("dossier clos ou introuvable : déjà pris", async () => {
    const l = await s.lawyer(1);
    await sos();
    await act(drv, "close");
    expect((await act(l.token, "take")).code).toBe("already-taken");
    expect((await act(l.token, "take", "absent")).code).toBe("already-taken");
  });
});

describe("suivi du dossier", () => {
  it("assigné : ouvre une fois, clôt ; personne ne rouvre ; un autre avocat ne fait rien", async () => {
    const [l, other] = [await s.lawyer(1), await s.lawyer(2)];
    await sos();
    await act(l.token, "take");
    for (const a of ["open", "close", "release"]) expect((await act(other.token, a)).status).toBe(403);
    const at = (await act(l.token, "open")).body.openedAt;
    expect((await act(l.token, "open")).body.openedAt).toBe(at);
    expect((await act(l.token, "close")).body.status).toBe("closed");
    expect((await act(l.token, "take")).code).toBe("already-taken");
    expect((await act(l.token, "release")).code).toBe("failed-precondition");
  });

  it("notes : auteur assigné seulement", async () => {
    const [l, other, boss] = [await s.lawyer(1), await s.lawyer(2), await s.admin()];
    await sos();
    await act(l.token, "take");
    const write = (t: string, body: unknown = { text: "vu" }) => s.call(t, "PUT", "sos/s1/note", body);
    expect((await s.call(l.token, "GET", "sos/s1/note")).body).toEqual({ text: null });
    expect((await write(l.token)).status).toBe(200);
    expect((await s.call(l.token, "GET", "sos/s1/note")).body).toEqual({ text: "vu" });
    expect((await write(l.token, { text: "x".repeat(4001) })).status).toBe(400);
    expect((await write(l.token, { text: "x", autre: 1 })).status).toBe(400);
    for (const t of [drv, other.token, boss.token]) {
      expect((await write(t)).status).toBe(403);
      expect((await s.call(t, "GET", "sos/s1/note")).status).toBe(403);
    }
    expect(JSON.stringify((await s.call(drv, "GET", "sos/s1")).body)).not.toContain("vu\"");
  });

  it("admin : lit tout dossier, sans l'audio", async () => {
    const boss = await s.admin();
    await sos();
    expect((await s.call(boss.token, "GET", "sos/s1")).body.driverNom).toBe("Awa");
    expect((await s.call(boss.token, "GET", "sos/s1/chunks")).status).toBe(403);
  });
});

describe("remise à disposition", () => {
  it("l'avocat écarté ne reprend pas et ne lit plus ; un autre prend ; l'alerte repart sans lui (D2)", async () => {
    const [l, other] = [await s.lawyer(1), await s.lawyer(2)];
    await sos();
    await expect.poll(() => s.to(2).filter((m) => m.text.includes("SOS")).length).toBe(1);
    await act(l.token, "take");
    const before = s.to(1).length;
    expect((await act(drv, "release")).body).toEqual({ released: true });
    expect((await s.call(l.token, "GET", "sos/s1")).status).toBe(403);
    expect((await act(l.token, "take")).code).toBe("already-taken");
    await expect.poll(() => s.to(2).filter((m) => m.text.includes("SOS")).length).toBe(2);
    expect(s.to(1)).toHaveLength(before);
    expect((await s.call(drv, "GET", "sos/s1")).body).toMatchObject({ status: "open", excludedLawyerIds: [l.uid], lastDriverReleaseAt: expect.any(Number) });
    expect((await act(other.token, "take")).status).toBe(200);
  });

  it("conducteur : une fois toutes les 10 minutes, avec l'heure du prochain essai (D3)", async () => {
    const [l, other] = [await s.lawyer(1), await s.lawyer(2)];
    await sos();
    await act(l.token, "take");
    await act(drv, "release");
    await act(other.token, "take");
    const again = await act(drv, "release");
    expect(again).toMatchObject({ status: 429, code: "resource-exhausted" });
    expect(again.body.error.details.retryAt).toBeGreaterThan(Date.now() + 9 * 60_000);
    expect(again.body.error.message).toMatch(/à partir de \d\d:\d\d/);
    await s.db.prepare("UPDATE sos SET last_driver_release_at = ?").bind(Date.now() - 600_001).run();
    expect((await act(drv, "release")).body).toEqual({ released: true });
  });

  it("avocat et admin : sans délai ; déjà libre : sans effet ; trace écrite une fois", async () => {
    const [l, boss] = [await s.lawyer(1), await s.admin()];
    await sos();
    await act(l.token, "take");
    expect((await act(l.token, "release")).body.released).toBe(true);
    expect((await act(boss.token, "release")).body.released).toBe(false);
    await act(boss.token, "take");
    expect((await act(boss.token, "release")).body.released).toBe(true);
    const { results } = await s.db.prepare("SELECT actor, actor_uid FROM audit WHERE type = 'release' ORDER BY id").all();
    expect(results).toEqual([{ actor: "lawyer", actor_uid: null }, { actor: "admin", actor_uid: boss.uid }]);
  });

  it("deux demandes simultanées : une seule trace", async () => {
    const l = await s.lawyer(1);
    await sos();
    await act(l.token, "take");
    const both = await Promise.all([act(drv, "release"), act(l.token, "release")]);
    expect(both.filter((r) => r.body.released === true)).toHaveLength(1);
    expect(await s.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE type = 'release'").first()).toEqual({ n: 1 });
  });
});

describe("fiche avocat", () => {
  const form = { nom: "Me Test", telephone: "+237677000000", ville: "Kribi", barreau: "B-9" };

  it("demande : compte Telegram exigé, jamais validée d'office, une seule", async () => {
    expect((await s.call(newToken(), "POST", "lawyer", form)).status).toBe(403);
    const who = await s.login(7);
    expect((await s.call(who.token, "POST", "lawyer", { ...form, verifie: true })).status).toBe(400);
    expect((await s.call(who.token, "POST", "lawyer", { ...form, ville: "" })).status).toBe(400);
    expect((await s.call(who.token, "POST", "lawyer", form)).status).toBe(200);
    expect((await s.call(who.token, "GET", "lawyer")).body).toMatchObject({ ...form, verifie: false, disponible: false });
    expect((await s.call(who.token, "POST", "lawyer", { ...form, nom: "Autre" })).code).toBe("failed-precondition");
  });

  it("modifie numéro, ville, disponibilité ; ni nom, ni barreau, ni validation ; disponible seulement si validé", async () => {
    const l = await s.lawyer(1);
    expect((await s.call(l.token, "PATCH", "lawyer", { ville: "Buea", disponible: false, telephone: "+237677000002" })).status).toBe(200);
    expect((await s.call(l.token, "GET", "lawyer")).body).toMatchObject({ ville: "Buea", disponible: false, telephone: "+237677000002" });
    for (const p of [{ nom: "X" }, { barreau: "X" }, { verifie: true }, { ville: "" }]) expect((await s.call(l.token, "PATCH", "lawyer", p)).status).toBe(400);
    const pending = await s.lawyer(2, { verifie: false });
    expect((await s.call(pending.token, "PATCH", "lawyer", { disponible: true })).code).toBe("failed-precondition");
    expect((await s.call(pending.token, "PATCH", "lawyer", { ville: "Buea" })).status).toBe(200);
  });
});
