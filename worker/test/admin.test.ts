import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { newToken, startServer, type Server } from "./harness";

let s: Server;
let boss: { token: string; uid: string };
beforeAll(async () => void (s = await startServer()));
afterAll(() => s.stop());
beforeEach(async () => {
  await s.reset();
  boss = await s.admin();
});

const verify = (uid: string, approve: boolean) => s.call(boss.token, "POST", `admin/lawyers/${uid}/verify`, { approve });
const sos = (id: string) => s.call(newToken(), "PUT", `sos/${id}`, { ville: "Douala" });

describe("validation d'un avocat", () => {
  it("prend effet sans reconnexion", async () => {
    const l = await s.lawyer(1, { verifie: false });
    expect((await verify(l.uid, true)).status).toBe(200);
    expect((await s.call(l.token, "GET", "me")).body.role).toBe("lawyer");
  });

  it("refus d'une demande : fiche supprimée, session gardée", async () => {
    const l = await s.lawyer(1, { verifie: false });
    await verify(l.uid, false);
    expect((await s.call(l.token, "GET", "lawyer")).body).toBeNull();
    expect((await s.call(l.token, "GET", "me")).status).toBe(200);
    expect((await verify("inconnu", true)).code).toBe("not-found");
  });

  it("retrait : accès coupé aussitôt, dossiers en cours rendus, clos conservés, session gardée (D1, D9)", async () => {
    const l = await s.lawyer(1);
    for (const id of ["a", "b", "c"]) {
      await sos(id);
      await s.call(l.token, "POST", `sos/${id}/take`);
    }
    await s.call(l.token, "POST", "sos/c/close");
    await verify(l.uid, false);
    for (const id of ["a", "b"]) expect(await s.row(id)).toMatchObject({ status: "open", lawyer_id: null });
    expect(await s.row("c")).toMatchObject({ status: "closed", lawyer_id: l.uid });
    expect((await s.call(l.token, "GET", "me")).body.role).toBe("driver");
    for (const path of ["sos/a", "sos/c", "assigned", "board"]) expect((await s.call(l.token, "GET", path)).status).toBe(403);
    const before = s.to(1).length;
    await sos("d");
    await new Promise((r) => setTimeout(r, 300));
    expect(s.to(1)).toHaveLength(before);
    expect((await verify(l.uid, false)).status).toBe(200); // rejouable
  });
});

describe("faux SOS", () => {
  it.each(["open", "taken"])("clôt un SOS %s avec trace, une seule fois", async (status) => {
    const l = await s.lawyer(1);
    await sos("s1");
    if (status === "taken") await s.call(l.token, "POST", "sos/s1/take");
    const close = () => s.call(boss.token, "POST", "sos/s1/close-false");
    expect((await close()).body).toEqual({ closed: true });
    expect((await close()).body).toEqual({ closed: false });
    expect((await s.db.prepare("SELECT actor_uid FROM audit WHERE type = 'close_false'").all()).results).toEqual([{ actor_uid: boss.uid }]);
    expect((await s.call(boss.token, "POST", "sos/absent/close-false")).code).toBe("not-found");
  });
});

describe("base d'infractions", () => {
  const bundled = JSON.parse(readFileSync("src/legal/infractions.json", "utf8")) as { slug: string; libelle: string }[];

  it("importe toute la base fournie, la publie, et le public la lit sans compte", async () => {
    expect((await s.call(null, "GET", "infractions.json")).status).toBe(404);
    for (let i = 0; i < bundled.length; i += 100) {
      expect((await s.call(boss.token, "POST", "admin/infractions", { list: bundled.slice(i, i + 100) })).status).toBe(200);
    }
    expect((await s.call(boss.token, "GET", "admin/infractions")).body).toHaveLength(bundled.length);
    expect((await s.call(boss.token, "POST", "admin/publish")).body).toEqual({ version: 1, count: bundled.length });
    expect((await s.call(boss.token, "POST", "admin/publish")).body.version).toBe(2);
    const file = (await s.call(null, "GET", "infractions.json")).body;
    expect(file).toMatchObject({ version: 2, publishedAt: expect.stringMatching(/^\d{4}-/) });
    expect(new Set(file.infractions.map((i: { slug: string }) => i.slug))).toEqual(new Set(bundled.map((i) => i.slug)));
    expect((await s.call(boss.token, "GET", "admin/publish")).body).toMatchObject({ version: 2, count: bundled.length });
  });

  it("modifie, supprime, refuse une fiche incomplète et une publication vide", async () => {
    const [one] = bundled;
    const save = (i: object) => s.call(boss.token, "POST", "admin/infractions", { list: [i] });
    await save(one);
    await save({ ...one, libelle: "Nouveau libellé" });
    expect((await s.call(boss.token, "GET", "admin/infractions")).body).toMatchObject([{ slug: one.slug, libelle: "Nouveau libellé" }]);
    expect((await save({ slug: "vide", libelle: "Vide" })).status).toBe(400);
    expect((await save({ ...one, slug: "../x" })).status).toBe(400);
    await s.call(boss.token, "DELETE", `admin/infractions/${one.slug}`);
    expect((await s.call(boss.token, "POST", "admin/publish")).code).toBe("failed-precondition");
  });
});
