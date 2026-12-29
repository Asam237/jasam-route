import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ADMIN_CHAT, newToken, startServer, until, type Server } from "./harness";

let s: Server;
beforeAll(async () => void (s = await startServer()));
afterAll(() => s.stop());
beforeEach(() => s.reset());

const boss = Number(ADMIN_CHAT);
const sos = (id: string, ville = "Douala") => s.call(newToken(), "PUT", `sos/${id}`, { driverNom: "Awa", driverTelephone: "+237699112233", plaque: "LT 1", ville });
const alerts = (chat: number) => s.to(chat).filter((m) => m.text.includes("SOS")).length;
const settled = (id: string) => until(async () => (await s.row(id))!.notified_at, "alerte terminée");
/** Heure ronde de cinq minutes : tous les contrôles planifiés ont lieu. */
const five = (ms = Date.now()) => Math.ceil(ms / 300_000) * 300_000;

describe("alerte", () => {
  it("la ville d'abord ; message sans nom, numéro ni plaque, avec le lien du dossier", async () => {
    await s.lawyer(1);
    await s.lawyer(2, { ville: "Kribi" });
    await s.lawyer(3, { disponible: false });
    await sos("s1");
    await settled("s1");
    expect([1, 2, 3].map(alerts)).toEqual([1, 0, 0]);
    expect(JSON.stringify(s.messages)).not.toMatch(/Awa|699112233|LT 1/);
    expect(JSON.stringify(s.to(1))).toContain("https://jasam.test/avocat/dossier/s1");
    expect(await s.row("s1")).toMatchObject({ alert_scope: "city", notified_count: 1 });
  });

  it("personne dans la ville, ou ville inconnue : tout le pays", async () => {
    await s.lawyer(2, { ville: "Kribi" });
    await sos("s1");
    await sos("s2", "");
    await settled("s1");
    await settled("s2");
    expect(alerts(2)).toBe(2);
    expect(await s.row("s1")).toMatchObject({ alert_scope: "country", notified_count: 1 });
  });

  it("aucun avocat : zéro annoncé, l'équipe est prévenue", async () => {
    await sos("s1");
    await settled("s1");
    expect(await s.row("s1")).toMatchObject({ notified_count: 0 });
    expect(s.to(boss).length).toBeGreaterThan(0);
  });

  it("Telegram en panne : le SOS est enregistré, zéro avocat annoncé", async () => {
    await s.lawyer(1);
    s.telegram.down = true;
    expect((await sos("s1")).status).toBe(200);
    await settled("s1");
    expect(await s.row("s1")).toMatchObject({ status: "open", notified_count: 0 });
  });

  it("alerte interrompue : reprise par la tâche planifiée, une seule fois", async () => {
    await s.lawyer(1);
    await sos("s1");
    await settled("s1");
    await s.db.prepare("UPDATE sos SET notified_at = NULL, alert_started_at = ?").bind(Date.now() - 91_000).run();
    await s.cron();
    await s.cron();
    expect(alerts(1)).toBe(2);
  });
});

describe("dossiers sans réponse (D4)", () => {
  async function taken(n: number, minutes: number) {
    const l = await s.lawyer(1);
    for (let i = 0; i < n; i++) {
      await sos(`s${i}`);
      await settled(`s${i}`);
      await s.call(l.token, "POST", `sos/s${i}/take`);
    }
    await s.db.prepare("UPDATE sos SET taken_at = ?").bind(five() - minutes * 60_000).run();
    s.messages.length = 0;
    return l;
  }

  it("prévient à 3 dossiers après 10 minutes, puis seulement si un dossier s'ajoute", async () => {
    const l = await taken(3, 11);
    await s.cron(five());
    await s.cron(five());
    expect(s.to(boss)).toHaveLength(1);
    expect(s.to(boss)[0].text).toContain("3 dossiers");
    await sos("s9");
    await s.call(l.token, "POST", "sos/s9/take");
    await s.db.prepare("UPDATE sos SET taken_at = ?").bind(five() - 700_000).run();
    await s.cron(five());
    expect(s.to(boss).filter((m) => m.text.includes("dossiers pris"))).toHaveLength(2);
  });

  it("rien avant 10 minutes, ni si l'un d'eux est ouvert, clos ou rendu", async () => {
    const l = await taken(3, 9);
    await s.cron(five());
    await s.db.prepare("UPDATE sos SET taken_at = ?").bind(five() - 700_000).run();
    await s.call(l.token, "POST", "sos/s0/open");
    await s.cron(five());
    expect(s.to(boss)).toEqual([]);
  });

  it("un envoi en échec est retenté", async () => {
    await taken(3, 11);
    s.telegram.down = true;
    await s.cron(five());
    s.telegram.down = false;
    await s.cron(five());
    expect(s.to(boss)).toHaveLength(1);
  });
});

describe("afflux de SOS (D5)", () => {
  const fill = (n: number) =>
    s.db.batch(Array.from({ length: n }, (_, i) => s.db.prepare("INSERT INTO sos (id, driver_id, status, created_at) VALUES (?, 'x', 'closed', ?)").bind(`f${i}`, Date.now())));
  const floods = () => s.to(boss).filter((m) => m.text.includes("Afflux")).length;

  it("à partir de 20 par heure, une fois par épisode, sans bloquer le SOS suivant", async () => {
    await fill(19);
    await s.cron(five());
    expect(floods()).toBe(0);
    expect((await sos("vrai")).status).toBe(200);
    s.telegram.down = true;
    await s.cron(five());
    s.telegram.down = false;
    await s.cron(five());
    await s.cron(five());
    expect(floods()).toBe(1);
    await s.db.prepare("UPDATE sos SET created_at = 1").run();
    await s.cron(five());
    await s.db.prepare("UPDATE sos SET created_at = ?").bind(Date.now()).run();
    await s.cron(five());
    expect(floods()).toBe(2);
  });
});

describe("suivi en direct", () => {
  async function listen(token: string, topics: string[]) {
    const ws = new WebSocket(`${s.origin.replace("http", "ws")}/api/live`, ["jasam", token]);
    const got: { ready?: boolean; changed?: string[] }[] = [];
    ws.onmessage = (e) => got.push(JSON.parse(String(e.data)));
    await new Promise((resolve, reject) => ((ws.onopen = resolve), (ws.onerror = reject)));
    ws.send(JSON.stringify({ topics }));
    await until(() => got.some((m) => m.ready), "abonnement");
    return { ws, changed: () => got.flatMap((m) => m.changed ?? []) };
  }

  it("le conducteur suit son dossier, l'avocat le tableau ; seuls des noms de sujets circulent", async () => {
    const l = await s.lawyer(1);
    const t = newToken();
    const [driver, lawyer] = [await listen(t, ["sos:s1"]), await listen(l.token, ["board", `user:${l.uid}`])];
    await s.call(t, "PUT", "sos/s1", {});
    await until(() => lawyer.changed().includes("board"), "tableau signalé");
    await s.call(l.token, "POST", "sos/s1/take");
    await until(() => driver.changed().includes("sos:s1") && lawyer.changed().includes(`user:${l.uid}`), "prise signalée");
    driver.ws.close();
    lawyer.ws.close();
  });

  it("un conducteur ne s'abonne ni au tableau, ni à l'administration, ni à un autre compte", async () => {
    const spy = await listen(newToken(), ["board", "admin", "user:autre", "sos:temoin"]);
    await sos("s1");
    await s.db.prepare("SELECT 1").first();
    const t = newToken();
    await s.call(t, "PUT", "sos/temoin", {});
    await until(() => spy.changed().includes("sos:temoin"), "sujet témoin");
    expect(new Set(spy.changed())).toEqual(new Set(["sos:temoin"]));
    spy.ws.close();
  });
});
