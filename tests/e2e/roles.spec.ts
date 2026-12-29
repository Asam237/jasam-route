import type { Browser, Page } from "@playwright/test";
import { newToken } from "../../worker/test/harness";
import { alertsTo, api, chunksOf, expect, holdSos, login, newDevice, oneSos, sosRow, startControl, test } from "./helpers";

const ADMIN = 900;

async function seedSos(id: string, token = newToken()) {
  await api().call(token, "PUT", `sos/${id}`, { driverNom: "Awa Test", driverTelephone: "+237699112233", plaque: "LT 123 AB", ville: "Douala" });
}

async function lawyerDevice(browser: Browser, baseURL: string, chat: number): Promise<Page> {
  const [, page] = await newDevice(browser, baseURL);
  await login(page, chat);
  await page.goto("/avocat");
  await expect(page.getByRole("heading", { name: "Espace avocat" })).toBeVisible();
  return page;
}

const take = (page: Page) => page.getByRole("button", { name: /^Je prends/ });

test("Parcours complet : alerte de la ville, prise, écoute, notes, suivi du conducteur, clôture", async ({ page, browser, origin }) => {
  await api().lawyer(1);
  await api().lawyer(2, { ville: "Yaoundé" });

  await page.goto("/");
  await page.getByRole("button", { name: "Votre numéro de rappel" }).click();
  await page.getByLabel("Téléphone").fill("699000111");
  await page.getByLabel(/^Ville/).selectOption("Douala");
  await page.getByRole("button", { name: "Enregistrer sur ce téléphone" }).click();
  await startControl(page);
  await page.waitForTimeout(2000);
  await holdSos(page);
  const sos = await oneSos();
  await expect.poll(() => alertsTo(1).length, { timeout: 45_000 }).toBe(1);
  expect(alertsTo(2)).toHaveLength(0);
  expect(JSON.stringify(alertsTo(1))).not.toContain("699000111");

  const lawyer = await lawyerDevice(browser, origin, 1);
  await expect(take(lawyer)).toBeEnabled();
  await expect(lawyer.getByText(/699 ?00 ?01 ?11|699000111/)).toHaveCount(0);
  await take(lawyer).click();
  await expect(lawyer).toHaveURL(new RegExp(`/avocat/dossier/${sos.id}`));
  await expect(lawyer.getByText("Intégrité vérifiée")).toBeVisible({ timeout: 45_000 });
  await expect(lawyer.locator('a[href*="699000111"]').first()).toBeVisible();

  await page.getByRole("link", { name: "Suivre le SOS" }).click();
  await expect(page.getByText(/il va vous appeler/).first()).toBeVisible();
  await expect(page.getByText("Votre avocat")).toBeVisible();

  await lawyer.getByLabel("Notes privées").fill("Note secrète");
  await lawyer.getByRole("button", { name: "Enregistrer les notes" }).click();
  await expect(lawyer.getByText("Notes enregistrées.")).toBeVisible();

  await lawyer.getByRole("button", { name: /^Clore/ }).first().click();
  await lawyer.getByRole("dialog").getByRole("button", { name: "Clore" }).click();
  await expect.poll(async () => (await sosRow(sos.id)).status).toBe("closed");
  await expect(page.getByText("Clos", { exact: true }).first()).toBeVisible();
});

test("Prise simultanée par deux avocats : un seul gagne, l'autre est prévenu", async ({ browser, origin }) => {
  await api().lawyer(1);
  await api().lawyer(2);
  const [a, b] = await Promise.all([lawyerDevice(browser, origin, 1), lawyerDevice(browser, origin, 2)]);
  await seedSos("double");
  await Promise.all([expect(take(a)).toBeEnabled(), expect(take(b)).toBeEnabled()]);
  // Les deux demandes sont retenues puis partent ensemble : sinon le tableau retire le bouton du second trop vite.
  let release = () => {};
  let waiting = 0;
  const both = new Promise<void>((resolve) => (release = resolve));
  for (const p of [a, b]) {
    await p.route("**/take", async (route) => {
      if (++waiting === 2) release();
      await both;
      await route.continue();
    });
  }
  await Promise.all([take(a).click(), take(b).click()]);
  const won = (p: Page) => p.getByText("Dossier pris. Écoutez l'audio", { exact: false });
  const lost = (p: Page) => p.getByText("Vous ne pouvez pas prendre ce SOS", { exact: false });
  await Promise.all([a, b].map((p) => expect(won(p).or(lost(p)).first()).toBeVisible()));
  expect((await won(a).count()) + (await won(b).count())).toBe(1);
  expect((await sosRow("double")).status).toBe("taken");
});

test("Prise hors ligne : refusée, jamais mise en attente", async ({ browser, origin }) => {
  await api().lawyer(1);
  const a = await lawyerDevice(browser, origin, 1);
  await seedSos("horsligne");
  await expect(take(a)).toBeEnabled();
  await a.context().setOffline(true);
  await take(a).click();
  await a.waitForTimeout(15_000);
  await a.context().setOffline(false);
  await a.waitForTimeout(8000);
  expect((await sosRow("horsligne")).status).toBe("open");
});

test("Avocat retiré par l'admin : dossier remis à disposition, accès coupé", async ({ browser, origin }) => {
  await api().lawyer(1);
  await api().admin();
  const a = await lawyerDevice(browser, origin, 1);
  await seedSos("retrait");
  await take(a).click();
  await expect(a.getByRole("heading", { name: "Awa Test" })).toBeVisible();

  const [, admin] = await newDevice(browser, origin);
  await login(admin, ADMIN);
  await admin.goto("/admin");
  await admin.getByText("Avocats", { exact: true }).first().click();
  await admin.getByRole("button", { name: "Retirer" }).click();
  await expect(admin.getByText("Accès avocat retiré.")).toBeVisible();

  await expect.poll(async () => (await sosRow("retrait")).status, { timeout: 45_000 }).toBe("open");
  await expect(a.getByRole("heading", { name: "Awa Test" })).toHaveCount(0);
  await a.goto("/avocat");
  await expect(take(a)).toHaveCount(0);
});

test("Le conducteur demande un autre avocat : dossier libéré, une fois toutes les 10 minutes", async ({ page, browser, origin }) => {
  await api().lawyer(1);
  await startControl(page);
  await holdSos(page);
  const sos = await oneSos();
  const a = await lawyerDevice(browser, origin, 1);
  await take(a).click();
  await expect.poll(async () => (await sosRow(sos.id)).status).toBe("taken");
  await page.getByRole("link", { name: "Suivre le SOS" }).click();
  await page.getByRole("button", { name: "Demander un autre avocat" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirmer" }).click();
  await expect.poll(async () => (await sosRow(sos.id)).status).toBe("open");
  const other = await api().lawyer(2);
  await api().call(other.token, "POST", `sos/${sos.id}/take`);
  await expect(page.getByText(/Vous pourrez demander un autre avocat à partir de/)).toBeVisible();
});

test("Suppression du compte : dossier détaché, avocat prévenu, téléphone purgé", async ({ page }) => {
  const lawyer = await api().lawyer(1);
  const driver = await api().login(50);
  await seedSos("pris", driver.token);
  await seedSos("ouvert", driver.token);
  await api().call(lawyer.token, "POST", "sos/pris/take");
  await login(page, 50);
  await page.goto("/profil");
  await page.getByRole("button", { name: "Supprimer mon compte et mes données" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Supprimer", exact: true }).click();
  await expect(page.getByText("Votre compte a été supprimé.")).toBeVisible({ timeout: 45_000 });
  for (const [id, status] of [["pris", "taken"], ["ouvert", "closed"]]) {
    expect(await sosRow(id)).toMatchObject({ status, driver_id: "", driver_nom: "", driver_telephone: "", plaque: "", lat: null });
  }
  await expect.poll(() => api().to(1).some((m) => /a supprimé son compte/.test(m.text))).toBe(true);
});

test("Déconnexion : plus aucune donnée du compte sur le téléphone", async ({ page }) => {
  await api().lawyer(1);
  await login(page, 1);
  await page.goto("/profil");
  await page.getByRole("button", { name: "Déconnexion" }).click();
  await expect(page.getByText("Vous êtes déconnecté.")).toBeVisible();
  await page.goto("/avocat");
  await expect(page).toHaveURL(/\/connexion\?next=/);
});

test("Devenir avocat : demande, validation par l'admin, accès sans reconnexion", async ({ page, browser, origin }) => {
  await login(page, 7);
  await page.goto("/profil");
  await page.getByRole("button", { name: /Vous êtes avocat/ }).click();
  await page.getByLabel("Nom complet").fill("Me Fotso");
  await page.getByLabel(/barreau/).fill("B-77");
  await page.getByRole("dialog").getByLabel("Téléphone").fill("677 00 00 01");
  await page.getByRole("button", { name: "Envoyer la demande" }).click();
  await expect(page.getByText("En attente de validation")).toBeVisible();
  const [, admin] = await newDevice(browser, origin);
  await login(admin, ADMIN);
  await admin.goto("/profil#admin");
  await admin.getByRole("button", { name: "Activer l'accès admin" }).click();
  await expect(admin.getByText("Administrateur", { exact: true })).toBeVisible();
  await admin.goto("/admin");
  await admin.getByText("Avocats", { exact: true }).first().click();
  await admin.getByRole("button", { name: "Valider" }).click();
  await expect(page.getByRole("button", { name: "Ouvrir l'espace avocat" })).toBeVisible();
  await page.getByRole("button", { name: "Ouvrir l'espace avocat" }).click();
  await expect(page.getByRole("heading", { name: "Espace avocat" })).toBeVisible();
});

test("Code de connexion faux : message clair, on peut réessayer", async ({ page }) => {
  await page.goto("/connexion");
  await expect(page.getByRole("link", { name: "Ouvrir Telegram" })).toHaveAttribute("href", "https://t.me/bot_fictif?start=connexion");
  await page.getByLabel("Recopiez le code").fill("AAAA-AAAA");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByText(/Ce code n'est pas valable ou a expiré/)).toBeVisible();
  await login(page, 60);
});

test("Pages réservées : visiteur renvoyé à la connexion, conducteur refusé", async ({ page }) => {
  for (const path of ["/avocat", "/avocat/dossier/x", "/admin"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/connexion\?next=/);
  }
  await login(page, 50);
  for (const path of ["/avocat", "/avocat/dossier/x", "/admin"]) {
    await page.goto(path);
    await expect(page.getByText("Accès réservé")).toBeVisible();
  }
});

test("Texte hostile affiché sans être exécuté", async ({ browser, origin }) => {
  await api().lawyer(1);
  const hostile = '<img src=x onerror="window.__xss=1"><b>Awa</b>';
  await api().call(newToken(), "PUT", "sos/ancien", { driverNom: hostile, plaque: "<i>LT</i>", ville: "Douala", authority: "<b>x</b>" });
  await expect.poll(() => alertsTo(1).length, { timeout: 45_000 }).toBe(1);
  expect(JSON.stringify(alertsTo(1))).not.toMatch(/<img|<b>x|Awa/);
  const a = await lawyerDevice(browser, origin, 1);
  await expect(a.getByText("SOS à Douala")).toBeVisible();
  await take(a).click();
  await expect(a.getByRole("heading", { name: hostile })).toBeVisible();
  expect(await a.evaluate(() => (window as any).__xss)).toBeUndefined();
});

// Défaut connu de docs/revue-code.md, en attente de la décision D13 : « test.fail » passe tant que le défaut existe.
test("C1 : après un SOS jamais terminé, un nouveau contrôle reste proposé", async ({ page, context }) => {
  test.fail();
  await startControl(page);
  await holdSos(page);
  const sos = await oneSos();
  await expect.poll(async () => (await chunksOf(sos.id)).length).toBeGreaterThan(0);
  await page.close();
  await api().db.prepare("UPDATE sos SET status = 'closed', closed_at = 1").run();
  const again = await context.newPage();
  await again.goto("/");
  await expect(again.getByText("Enregistrement interrompu").first()).toBeVisible();
  await expect(again.getByRole("button", { name: /Début de contrôle|Nouveau contrôle/ })).toBeVisible({ timeout: 5000 });
});

test("I3 : réseau très lent à la première visite, un seul compte anonyme", async ({ page }) => {
  await page.route(/\/api\//, async (route) => {
    await new Promise((r) => setTimeout(r, 4000));
    await route.continue().catch(() => undefined);
  });
  await startControl(page);
  await holdSos(page);
  const sos = await oneSos();
  await expect.poll(async () => (await chunksOf(sos.id)).length, { timeout: 45_000 }).toBeGreaterThan(0);
  expect((await api().db.prepare("SELECT uid FROM users").all()).results).toEqual([{ uid: sos.driver_id }]);
});
