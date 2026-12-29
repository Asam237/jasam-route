import type { Page } from "@playwright/test";
import {
  allSos, chunksOf, expect, holdSos, idbCount, oneSos, primeServiceWorker, sosRow, startControl, test, verifyChain,
} from "./helpers";

const interrupted = (page: Page) => page.getByRole("heading", { name: "Enregistrement interrompu" });

test("US-02.3 : SOS hors ligne puis retour du réseau, sans doublon", async ({ page, context }) => {
  await primeServiceWorker(page);
  await context.setOffline(true);
  await startControl(page).catch(async () => {
    await page.getByRole("button", { name: /Début de contrôle/ }).click();
  });
  await page.waitForTimeout(2000);
  await holdSos(page);
  await expect(page.getByText("En attente de réseau").first()).toBeVisible();
  await page.getByRole("link", { name: "Suivre le SOS" }).click();
  await expect(page.getByRole("heading", { name: "En attente de réseau" })).toBeVisible();
  await expect(page.getByText(/SOS envoyé à/)).toHaveCount(0);
  expect(await allSos()).toHaveLength(0);
  await page.waitForTimeout(31_000); // une rotation de segment hors ligne
  await context.setOffline(false);
  const sos = await oneSos();
  await expect.poll(async () => (await chunksOf(sos.id)).length, { timeout: 60_000 }).toBeGreaterThan(1);
  await verifyChain(sos.id);
});

test("US-02.4 : réseau perdu pendant l'envoi en direct puis reprise, chaîne continue", async ({ page, context }) => {
  await primeServiceWorker(page);
  await startControl(page);
  await page.waitForTimeout(2000);
  await holdSos(page);
  const sos = await oneSos();
  await expect.poll(async () => (await chunksOf(sos.id)).length).toBeGreaterThan(0);
  const before = (await chunksOf(sos.id)).length;
  await context.setOffline(true);
  await page.waitForTimeout(62_000);
  await page.getByRole("link", { name: "Suivre le SOS" }).click();
  await expect(page.getByText(/en attente d'envoi \(hors ligne\)/)).toBeVisible();
  expect((await chunksOf(sos.id)).length).toBe(before);
  await context.setOffline(false);
  await expect.poll(async () => (await chunksOf(sos.id)).length, { timeout: 90_000 }).toBeGreaterThanOrEqual(before + 2);
  await verifyChain(sos.id);
});

test("US-02.3 : SOS hors ligne, application fermée puis rouverte", async ({ page, context }) => {
  await primeServiceWorker(page);
  await context.setOffline(true);
  await page.getByRole("button", { name: /Début de contrôle/ }).click();
  await page.waitForTimeout(2000);
  await holdSos(page);
  await page.waitForTimeout(1500);
  await page.close();
  const again = await context.newPage();
  await again.goto("/");
  await expect(again.getByText("Enregistrement interrompu").first()).toBeVisible();
  await context.setOffline(false);
  const sos = await oneSos();
  await expect.poll(async () => (await chunksOf(sos.id)).length, { timeout: 60_000 }).toBeGreaterThan(0);
  await verifyChain(sos.id);
});

for (const wait of [800, 7000, 33_000]) {
  test(`US-10.2/4 : rechargement après ${wait / 1000} s de contrôle, reprise, coupure marquée`, async ({ page }) => {
    page.on("dialog", (d) => void d.accept());
    await startControl(page);
    await page.waitForTimeout(wait);
    await page.reload();
    if (wait < 5000) {
      // Avant la première copie (5 s) : rien ne peut être promis.
      await expect(interrupted(page).or(page.getByRole("button", { name: "Démarrer l'enregistrement" }))).toBeVisible();
      return;
    }
    await expect(interrupted(page)).toBeVisible();
    await expect(page.getByText(/Audio récupéré : /)).toBeVisible();
    await expect(page.getByText("REC", { exact: true })).toHaveCount(0);
    expect(await allSos()).toHaveLength(0);
    await page.getByRole("button", { name: "Reprendre" }).click();
    await expect(page.getByText("REC")).toBeVisible();
    await page.waitForTimeout(1500);
    await holdSos(page);
    const sos = await oneSos();
    await expect.poll(async () => (await chunksOf(sos.id)).length).toBeGreaterThanOrEqual(2);
    const chunks = await verifyChain(sos.id);
    expect(chunks.filter((c) => c.interrupted_after === "reload")).toHaveLength(1);
  });
}

test("SOS depuis l'audio récupéré, sans reprendre le micro", async ({ page }) => {
  page.on("dialog", (d) => void d.accept());
  await startControl(page);
  await page.waitForTimeout(7000);
  await page.reload();
  await expect(interrupted(page)).toBeVisible();
  await holdSos(page);
  const sos = await oneSos();
  await expect.poll(async () => (await chunksOf(sos.id)).length).toBeGreaterThan(0);
  await verifyChain(sos.id);
});

test("US-10.3 : Terminer sur un contrôle récupéré efface l'audio", async ({ page }) => {
  page.on("dialog", (d) => void d.accept());
  await startControl(page);
  await page.waitForTimeout(7000);
  await page.reload();
  await page.getByRole("button", { name: "Terminer" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Terminer" }).click();
  await expect(page.getByText("L'audio a été effacé.")).toBeVisible();
  expect(await idbCount(page, "jasam-control", "buffer")).toBe(0);
  expect(await allSos()).toHaveLength(0);
});

test("Rechargement pendant l'appui de 3 s : aucun SOS", async ({ page }) => {
  page.on("dialog", (d) => void d.accept());
  await startControl(page);
  await page.waitForTimeout(6000);
  const box = (await page.getByRole("button", { name: /SOS : maintenir/ }).boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.down();
  await page.waitForTimeout(2000);
  await page.reload();
  await page.mouse.up();
  await expect(interrupted(page)).toBeVisible();
  await page.waitForTimeout(3000);
  expect(await allSos()).toHaveLength(0);
});

for (const delay of [0, 100, 400, 1500]) {
  test(`Rechargement ${delay} ms après le déclenchement du SOS : un seul SOS, chaîne intacte`, async ({ page }) => {
    page.on("dialog", (d) => void d.accept());
    await startControl(page);
    await page.waitForTimeout(6000);
    await holdSos(page, 3100);
    await page.waitForTimeout(delay);
    await page.reload();
    const sos = await oneSos();
    await expect.poll(async () => (await chunksOf(sos.id)).length, { timeout: 60_000 }).toBeGreaterThan(0);
    await expect(interrupted(page)).toBeVisible();
    await expect(page.getByText("Le SOS est déclenché, mais le micro est arrêté.")).toBeVisible();
    await page.getByRole("button", { name: "Reprendre" }).click();
    await expect.poll(async () => (await chunksOf(sos.id)).length, { timeout: 60_000 }).toBeGreaterThan(1);
    await verifyChain(sos.id);
    expect(await allSos()).toHaveLength(1);
  });
}

test("US-10.1 : avertissement de fermeture depuis une autre page que le contrôle", async ({ page }) => {
  await startControl(page);
  await page.getByRole("button", { name: "Mode discret" }).waitFor();
  await page.getByRole("button", { name: /SOS : maintenir/ }).waitFor();
  await page.evaluate(() => {
    history.pushState({}, "", "/historique");
    dispatchEvent(new PopStateEvent("popstate"));
  });
  await expect(page.getByRole("heading", { name: "Historique" })).toBeVisible();
  const dialog = page.waitForEvent("dialog");
  void page.close({ runBeforeUnload: true });
  const d = await dialog;
  expect(d.type()).toBe("beforeunload");
  await d.dismiss();
});

test("Deux onglets : le second ne touche pas au contrôle actif, puis le récupère après fermeture", async ({ page, context }) => {
  await startControl(page);
  await page.waitForTimeout(7000);
  const second = await context.newPage();
  await second.goto("/");
  await second.waitForTimeout(3000);
  await expect(second.getByText("Enregistrement interrompu")).toHaveCount(0);
  await second.goto("/historique");
  await expect(second.getByText("En cours", { exact: false })).toBeVisible();
  await page.close();
  await second.goto("/");
  await expect(second.getByText("Enregistrement interrompu").first()).toBeVisible();
});

test("Deux onglets avec un SOS en file hors ligne : un seul SOS, segments sans doublon", async ({ page, context }) => {
  await primeServiceWorker(page);
  await context.setOffline(true);
  await page.getByRole("button", { name: /Début de contrôle/ }).click();
  await page.waitForTimeout(2000);
  await holdSos(page);
  const second = await context.newPage();
  await second.goto("/");
  await second.waitForTimeout(2000);
  await context.setOffline(false);
  const sos = await oneSos();
  await expect.poll(async () => (await chunksOf(sos.id)).length, { timeout: 75_000 }).toBeGreaterThan(1);
  const chunks = await verifyChain(sos.id);
  expect(new Set(chunks.map((c) => c.sha256)).size).toBe(chunks.length);
});

test("US-05 / US-03 : numéro ajouté hors ligne après un SOS anonyme, puis corrigé", async ({ page, context }) => {
  await primeServiceWorker(page);
  await context.setOffline(true);
  await page.getByRole("button", { name: /Début de contrôle/ }).click();
  await holdSos(page);
  await page.getByRole("link", { name: "Suivre le SOS" }).click();
  await page.getByLabel("Téléphone").fill("12");
  await page.getByRole("button", { name: "Ajouter ce numéro" }).click();
  await expect(page.getByText("Numéro invalide.", { exact: false })).toBeVisible();
  await expect(page.getByLabel("Téléphone")).toHaveValue("12");
  await page.getByLabel("Téléphone").fill("6 99 11 22 33");
  await page.getByRole("button", { name: "Ajouter ce numéro" }).click();
  await expect(page.getByText(/Il sera joint au retour du réseau|Il part avec le SOS/)).toBeVisible();
  await context.setOffline(false);
  const sos = await oneSos();
  const phone = async () => (await sosRow(sos.id)).driver_telephone;
  await expect.poll(phone, { timeout: 45_000 }).toBe("+237699112233");
  await page.getByRole("button", { name: "Corriger mon numéro" }).click();
  await page.getByLabel("Téléphone").fill("677445566");
  await page.getByRole("button", { name: "Enregistrer ce numéro" }).click();
  await expect.poll(phone, { timeout: 45_000 }).toBe("+237677445566");
});

test("US-03 : numéro et ville saisis hors ligne sans compte, utilisés par le SOS après réouverture", async ({ page, context }) => {
  await primeServiceWorker(page);
  await context.setOffline(true);
  await page.getByRole("button", { name: "Votre numéro de rappel" }).click();
  await page.getByLabel("Téléphone").fill("699000111");
  await page.getByLabel(/^Ville/).selectOption("Douala");
  await page.getByRole("button", { name: "Enregistrer sur ce téléphone" }).click();
  await page.reload();
  await page.getByRole("button", { name: /Début de contrôle/ }).click();
  // US-03.3 : aucune proposition pendant le contrôle.
  await expect(page.getByText("À préparer")).toHaveCount(0);
  await holdSos(page);
  await context.setOffline(false);
  const sos = await oneSos();
  // Le numéro saisi avant le SOS part tel quel ; l'affichage et l'appel ajoutent l'indicatif.
  expect(sos.driver_telephone).toMatch(/^(\+237)?699000111$/);
  expect(sos.ville).toBe("Douala");
});

test("Première visite, réseau perdu dès le début du contrôle : le SOS part au retour du réseau", async ({ page, context }) => {
  await startControl(page);
  await context.setOffline(true);
  await page.waitForTimeout(1000);
  await holdSos(page);
  await page.waitForTimeout(3000);
  expect(await allSos()).toHaveLength(0);
  await context.setOffline(false);
  const sos = await oneSos();
  await expect.poll(async () => (await chunksOf(sos.id)).length, { timeout: 60_000 }).toBeGreaterThan(0);
  await verifyChain(sos.id);
});

test("Première visite, réseau perdu après le SOS : le suivi reste accessible", async ({ page, context }) => {
  await startControl(page);
  await holdSos(page);
  await oneSos();
  await context.setOffline(true);
  await page.getByRole("link", { name: "Suivre le SOS" }).click();
  await expect(page.getByRole("heading", { name: "Suivi du SOS" })).toBeVisible({ timeout: 10_000 });
});
