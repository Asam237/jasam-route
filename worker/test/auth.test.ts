import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ADMIN_CHAT, newToken, startServer, uidOf, type Server } from "./harness";

let s: Server;
beforeAll(async () => void (s = await startServer()));
afterAll(() => s.stop());
beforeEach(() => s.reset());

const PRIVATE_ROUTES: [string, string][] = [
  ["GET", "me"], ["PUT", "profile"], ["POST", "login"], ["POST", "logout"], ["DELETE", "account"], ["POST", "admin/claim"], ["GET", "sos"],
  ["PUT", "sos/x"], ["PATCH", "sos/x"], ["GET", "sos/x"], ["GET", "sos/x/chunks"], ["PUT", "sos/x/chunks/0"], ["GET", "sos/x/chunks/0"],
  ["POST", "sos/x/take"], ["POST", "sos/x/open"], ["POST", "sos/x/close"], ["POST", "sos/x/release"], ["POST", "sos/x/close-false"],
  ["GET", "sos/x/note"], ["PUT", "sos/x/note"], ["GET", "board"], ["GET", "board/x"], ["GET", "assigned"], ["GET", "lawyer"], ["POST", "lawyer"],
  ["PATCH", "lawyer"], ["GET", "admin/lawyers"], ["POST", "admin/lawyers/x/verify"], ["GET", "admin/infractions"], ["POST", "admin/infractions"],
  ["DELETE", "admin/infractions/x"], ["POST", "admin/publish"], ["GET", "admin/publish"],
];

describe("session", () => {
  it.each(PRIVATE_ROUTES)("%s %s refusé sans jeton, ou avec un jeton mal formé ou inventé", async (method, path) => {
    const body = method === "GET" ? undefined : {};
    for (const token of [null, "x", `t${"0".repeat(64)}`, `a${"0".repeat(63)}`]) {
      expect((await s.call(token, method, path, body)).status, String(token)).toBe(401);
    }
  });

  it("compte anonyme : identifiant calculé comme sur le téléphone, rien n'est écrit pour une simple lecture", async () => {
    const t = newToken();
    expect((await s.call(t, "GET", "me")).body).toEqual({ uid: uidOf(t), anonymous: true, name: null, role: "driver", profile: null });
    expect(await s.db.prepare("SELECT COUNT(*) AS n FROM users").first()).toEqual({ n: 0 });
  });

  it("le jeton n'est jamais gardé en clair", async () => {
    const { token } = await s.login(1);
    const rows = JSON.stringify((await s.db.prepare("SELECT * FROM sessions").all()).results);
    expect(rows).not.toContain(token);
  });

  it("une session fermée ne resservira pas, même anonyme à l'origine", async () => {
    const { token } = await s.login(1);
    expect((await s.call(token, "POST", "logout")).status).toBe(200);
    expect((await s.call(token, "GET", "me")).status).toBe(401);
  });
});

describe("connexion par Telegram", () => {
  it("rattache le compte anonyme et garde ses SOS", async () => {
    const t = newToken();
    await s.call(t, "PUT", "sos/avant", {});
    const who = await s.login(1, t);
    expect(who).toEqual({ token: t, uid: uidOf(t) });
    expect((await s.call(t, "GET", "me")).body).toMatchObject({ anonymous: false, name: "Compte 1" });
    expect((await s.call(t, "GET", "sos")).body).toHaveLength(1);
  });

  it("second téléphone : même compte, autre jeton, sans les SOS anonymes de ce téléphone", async () => {
    const first = await s.login(1);
    const t = newToken();
    await s.call(t, "PUT", "sos/ailleurs", {});
    const second = await s.login(1, t);
    expect(second.uid).toBe(first.uid);
    expect(second.token).toMatch(/^t[0-9a-f]{64}$/);
    expect((await s.call(second.token, "GET", "sos")).body).toEqual([]);
    expect((await s.call(t, "GET", "sos")).body).toHaveLength(1);
  });

  it("déjà connecté : un autre Telegram ouvre un autre compte, sans toucher au premier", async () => {
    const a = await s.login(1);
    const b = await s.login(2, a.token);
    expect(b.uid).not.toBe(a.uid);
    expect((await s.call(a.token, "GET", "me")).body.name).toBe("Compte 1");
  });

  it("code : une seule fois, dans le délai, le dernier seulement, casse et tiret libres", async () => {
    const login = (code: string) => s.call(newToken(), "POST", "login", { code });
    const old = await s.codeFor(1);
    const code = await s.codeFor(1);
    expect((await login(old)).code).toBe("invalid-argument");
    expect((await login(` ${code.toLowerCase().replace("-", "")} `)).status).toBe(200);
    expect((await login(code)).code).toBe("invalid-argument");
    const late = await s.codeFor(1);
    await s.db.prepare("UPDATE login_codes SET expires_at = ?").bind(Date.now() - 1).run();
    expect((await login(late)).code).toBe("invalid-argument");
    for (const bad of ["", "AAAA-AAAA"]) expect((await login(bad)).status).toBe(400);
  });

  it("deux usages simultanés du même code : un seul passe", async () => {
    const code = await s.codeFor(1);
    const results = await Promise.all([1, 2, 3].map(() => s.call(newToken(), "POST", "login", { code })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
  });

  it("webhook : secret exigé ; pas de code dans un groupe ; messages étranges ignorés", async () => {
    expect((await s.webhook(1, "/start", "private", "faux")).status).toBe(403);
    expect(s.messages).toEqual([]);
    await s.webhook(5, "/start", "group");
    expect(s.to(5)[0].text).toMatch(/conversation privée/);
    await s.webhook(5, "bonjour", "group");
    expect(s.to(5)).toHaveLength(1);
    for (const body of [null, {}, { message: { chat: { id: "1" }, text: "/start" } }]) {
      expect((await s.call(null, "POST", "telegram", body, { "X-Telegram-Bot-Api-Secret-Token": "secret-de-test" })).status).toBe(200);
    }
    expect(await s.db.prepare("SELECT COUNT(*) AS n FROM login_codes").first()).toEqual({ n: 0 });
  });
});

describe("administrateur", () => {
  it("réservé aux Telegram déclarés", async () => {
    const other = await s.login(1);
    expect((await s.call(other.token, "POST", "admin/claim")).status).toBe(403);
    expect((await s.call(newToken(), "POST", "admin/claim")).status).toBe(403);
    const boss = await s.login(Number(ADMIN_CHAT));
    expect((await s.call(boss.token, "GET", "admin/lawyers")).status).toBe(403);
    expect((await s.call(boss.token, "POST", "admin/claim")).status).toBe(200);
    expect((await s.call(boss.token, "GET", "admin/lawyers")).status).toBe(200);
  });

  it("une marque admin sur un Telegram non déclaré ne donne rien", async () => {
    const other = await s.login(1);
    await s.db.prepare("UPDATE users SET is_admin = 1 WHERE uid = ?").bind(other.uid).run();
    expect((await s.call(other.token, "GET", "me")).body.role).toBe("driver");
  });

  it.each([["GET", "admin/lawyers"], ["POST", "admin/lawyers/x/verify"], ["GET", "admin/infractions"], ["POST", "admin/infractions"], ["DELETE", "admin/infractions/x"], ["POST", "admin/publish"], ["GET", "admin/publish"], ["POST", "sos/x/close-false"]])(
    "%s %s refusé à un conducteur et à un avocat",
    async (method, path) => {
      const body = method === "GET" ? undefined : { approve: true, list: [] };
      expect((await s.call(newToken(), method, path, body)).status).toBe(403);
      expect((await s.call((await s.lawyer(1)).token, method, path, body)).status).toBe(403);
    },
  );
});

describe("profil", () => {
  it("un champ absent garde sa valeur ; le consentement est daté par le serveur", async () => {
    const t = newToken();
    await s.call(t, "PUT", "profile", { nom: "Awa", telephone: "699000000", ville: "Kribi", villeConfirmee: "Kribi", consent: true });
    await s.call(t, "PUT", "profile", { ville: "" });
    const { profile } = (await s.call(t, "GET", "me")).body;
    expect(profile).toMatchObject({ nom: "Awa", telephone: "699000000", ville: "", villeConfirmee: "Kribi" });
    expect(Math.abs(profile.consentAt - Date.now())).toBeLessThan(10_000);
  });

  it("ville inconnue ou texte trop long refusés ; le rôle ne se choisit pas", async () => {
    const t = newToken();
    expect((await s.call(t, "PUT", "profile", { ville: "Paris" })).status).toBe(400);
    expect((await s.call(t, "PUT", "profile", { nom: "x".repeat(81) })).status).toBe(400);
    await s.call(t, "PUT", "profile", { nom: "Awa", role: "admin", is_admin: 1, uid: "autre" });
    expect((await s.call(t, "GET", "me")).body).toMatchObject({ uid: uidOf(t), role: "driver" });
  });
});
