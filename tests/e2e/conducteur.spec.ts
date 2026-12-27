import { test, expect } from "@playwright/test";
import { allSos, chunksOf, holdSos, idbCount, oneSos, resetData, startControl, verifyChain, db } from "./helpers";

test.beforeEach(resetData);

test("US-01 : un appui depuis l'accueil, sans compte, consigne visible", async ({ page }) => {
  await startControl(page);
  await expect(page.getByText("Ne verrouillez pas le téléphone")).toBeVisible();
  expect(await allSos()).toHaveLength(0);
});

test("US-01.2 : /vigilance, bouton visible sans défilement en 360x640, un appui", async ({ page }) => {
  await page.goto("/vigilance");
  const b = page.getByRole("button", { name: "Démarrer l'enregistrement" });
  await expect(b).toBeInViewport({ ratio: 1 });
  await b.click();
  await expect(page.getByText("REC")).toBeVisible();
  await expect(page.getByText("Ne verrouillez pas le téléphone")).toBeVisible();
});

test("US-01.6 : démarrage hors ligne après une première visite", async ({ page, context }) => {
  const { primeServiceWorker } = await import("./helpers");
  await primeServiceWorker(page);
  await context.setOffline(true);
  await page.reload();
  await page.getByRole("button", { name: /Début de contrôle/ }).click();
  await expect(page.getByText("REC")).toBeVisible();
});

// Refus et absence de micro simulés : getUserMedia rejette avec l'erreur du navigateur.
for (const [name, message] of [
  ["NotAllowedError", /Micro refusé/],
  ["NotFoundError", /Aucun micro détecté/],
  ["NotReadableError", /déjà utilisé par une autre application/],
] as const) {
  test(`US-01.7/8 : ${name} : message, nouvel essai, aucun contrôle actif`, async ({ page }) => {
    await page.addInitScript((name) => {
      const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      let failures = 1;
      navigator.mediaDevices.getUserMedia = (c) =>
        failures-- > 0 ? Promise.reject(new DOMException("simulé", name)) : real(c);
    }, name);
    await page.goto("/");
    await page.getByRole("button", { name: /Début de contrôle/ }).click();
    await expect(page.getByText(message)).toBeVisible();
    await expect(page.getByText("Contrôle en cours")).toHaveCount(0);
    await page.getByRole("button", { name: "Réessayer" }).click();
    await expect(page.getByText("REC")).toBeVisible();
  });
}

test("US-04.2 : relâchement avant 3 s, aucun SOS", async ({ page }) => {
  await startControl(page);
  await holdSos(page, 2000);
  await expect(page.getByText("Maintenez 3 secondes pour envoyer").first()).toBeVisible();
  await page.waitForTimeout(3000);
  expect(await allSos()).toHaveLength(0);
  expect(await idbCount(page, "jasam-queue-sos", "sos")).toBe(0);
});

test("US-07.4 : SOS au clavier (Espace maintenu)", async ({ page }) => {
  await startControl(page);
  await page.getByRole("button", { name: /SOS : maintenir/ }).focus();
  await page.keyboard.down(" ");
  await page.waitForTimeout(3400);
  await page.keyboard.up(" ");
  await oneSos();
});

test("US-07.1 : SOS visible sur l'écran de contrôle et sur la fiche, sans défilement", async ({ page }) => {
  await startControl(page);
  const sos = page.getByRole("button", { name: /SOS : maintenir/ });
  await expect(sos).toBeInViewport({ ratio: 1 });
  await page.getByRole("searchbox").or(page.getByRole("combobox")).or(page.getByPlaceholder(/./)).first().fill("extincteur");
  await page.getByText(/extincteur/i).nth(0).click();
  await expect(page.getByRole("button", { name: "Retour" })).toBeVisible();
  await expect(sos).toBeInViewport({ ratio: 1 });
});

test("US-10.3 : fin sans SOS, audio effacé et rien envoyé", async ({ page }) => {
  await startControl(page);
  await page.waitForTimeout(7000);
  expect(await idbCount(page, "jasam-control", "buffer")).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Terminer" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Terminer" }).click();
  await expect(page.getByText("L'audio a été effacé.")).toBeVisible();
  expect(await idbCount(page, "jasam-control", "buffer")).toBe(0);
  expect(await idbCount(page, "jasam-queue-chunks", "chunks")).toBe(0);
  expect(await allSos()).toHaveLength(0);
});

test("US-02 : SOS anonyme en ligne, GPS refusé, envoi, chaîne, aucun avocat", async ({ page }) => {
  await startControl(page);
  await page.waitForTimeout(3000);
  await holdSos(page);
  const sos = await oneSos();
  expect(sos).toMatchObject({ ville: "", status: "open", driverTelephone: "", position: null });
  await expect.poll(async () => (await chunksOf(sos.id)).length).toBeGreaterThan(0);
  await page.getByRole("link", { name: "Suivre le SOS" }).click();
  await expect(page.getByText("Aucun avocat n'a été alerté").first()).toBeVisible({ timeout: 45_000 });
  await expect(page.getByText("Position non jointe : GPS refusé ou indisponible")).toBeVisible();
  await expect(page.getByText(/il va vous appeler/)).toHaveCount(0);
  // Envoi en direct : le segment suivant (30 s) rejoint la chaîne.
  await expect.poll(async () => (await chunksOf(sos.id)).length, { timeout: 50_000 }).toBeGreaterThan(1);
  await verifyChain(sos.id);
});

test("GPS accordé : position jointe au dossier", async ({ page, context }) => {
  await context.grantPermissions(["microphone", "geolocation"]);
  await context.setGeolocation({ latitude: 4.05, longitude: 9.7, accuracy: 12 });
  await startControl(page);
  await holdSos(page);
  const sos = await oneSos();
  await expect.poll(async () => (await db().doc(`sos_alerts/${sos.id}`).get()).get("position")?.latitude).toBeCloseTo(4.05, 3);
});

test("US-02.9 : micro coupé pendant le contrôle, message visible et pas d'indication REC", async ({ page }) => {
  await page.addInitScript(() => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    let calls = 0;
    (window as any).__cut = () => {
      (window as any).__tracks.forEach((t: MediaStreamTrack) => {
        t.stop();
        t.dispatchEvent(new Event("ended"));
      });
    };
    navigator.mediaDevices.getUserMedia = async (c) => {
      if (calls++ > 0) throw new DOMException("simulé", "NotReadableError");
      const s = await real(c);
      (window as any).__tracks = s.getTracks();
      return s;
    };
  });
  await startControl(page);
  await page.evaluate(() => (window as any).__cut());
  await expect(page.getByText(/Aucun son capté|Enregistrement interrompu/).first()).toBeVisible();
  await expect(page.getByText("REC", { exact: false })).toHaveCount(0);
});
