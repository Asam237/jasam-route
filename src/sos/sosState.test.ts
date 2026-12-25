import { describe, expect, it } from "vitest";
import type { SosAlert } from "@/lib/types";
import { ALERT_CONFIRM_MS, deriveSosState, type SosLocal, type SosRemote } from "./sosState";

const NOW = 1_800_000_000_000;
const at = (ms: number) => ({ toMillis: () => ms });
const local = (patch: Partial<SosLocal> = {}): SosLocal => ({ synced: false, total: 6, pending: 2, ville: "Yaoundé", ...patch });
const remote = (patch: Partial<SosRemote> = {}): SosRemote => ({ status: "open", ville: "Yaoundé", createdAt: at(NOW - 5_000), ...patch });
const derive = (l: SosLocal | null, r: SosRemote | null = null, online = true, now = NOW) =>
  deriveSosState({ local: l, remote: r, online, now })!;

/** Vérifié à la compilation : le document actuel est accepté tel quel. */
export const acceptsSosAlert = (sos: SosAlert): SosRemote => sos;

describe("deriveSosState", () => {
  it("local : hors ligne, pas encore envoyé", () => {
    const v = derive(local(), null, false);
    expect(v).toMatchObject({ state: "local", title: "En attente de réseau", segments: "2 segments audio prêts" });
    expect(v.scopeLine).toBe("Portée : avocats de Yaoundé");
  });

  it("sending : en ligne, sans acquittement", () => {
    expect(derive(local())).toMatchObject({
      state: "sending",
      title: "SOS enregistré sur le téléphone",
      detail: "Envoi en cours…",
      segments: "4/6 segments",
    });
  });

  it("n'affiche pas « SOS envoyé » pour une écriture en attente", () => {
    expect(derive(local(), remote({ hasPendingWrites: true })).state).toBe("sending");
  });

  it("confirmed : acquitté, portée affichée", () => {
    expect(derive(local({ synced: true, ville: "" }))).toMatchObject({
      state: "confirmed",
      title: "SOS envoyé",
      shortTitle: "SOS envoyé · tout le Cameroun",
      detail: "Portée : tout le Cameroun (ville non renseignée). Recherche d'un avocat…",
    });
    expect(derive(null, remote()).state).toBe("confirmed");
  });

  it("notified : portée de la ville, du pays après la ville, et sans ville", () => {
    const n = (patch: Partial<SosRemote>) => derive(null, remote({ notifiedAt: at(NOW), ...patch }));
    expect(n({ notifiedCount: 2, alertScope: "city" })).toMatchObject({ state: "notified", title: "2 avocats alertés à Yaoundé" });
    expect(n({ notifiedCount: 3, alertScope: "country" }).title).toBe(
      "Aucun avocat joint à Yaoundé : 3 alertés dans tout le Cameroun",
    );
    expect(n({ notifiedCount: 1, alertScope: "country", ville: "" }).title).toBe("1 avocat alerté dans tout le Cameroun");
    expect(n({ notifiedCount: 2 }).title).toBe("2 avocats alertés");
  });

  it("none : zéro avocat, jamais « alertés » comme réussite", () => {
    const v = derive(null, remote({ notifiedAt: at(NOW), notifiedCount: 0, alertScope: "country" }));
    expect(v).toMatchObject({ state: "none", tone: "warning", shortTitle: "Aucun avocat alerté" });
    expect(v.title).toBe("Aucun avocat n'a été alerté");
  });

  it("notifiedAt sans compte d'avocats ne conclut rien", () => {
    expect(derive(null, remote({ notifiedAt: at(NOW) })).state).toBe("confirmed");
  });

  it("unconfirmed-alert : plus de 60 s sans réponse de l'alerte", () => {
    const r = remote({ createdAt: at(NOW) });
    expect(derive(null, r, true, NOW + ALERT_CONFIRM_MS).state).toBe("confirmed");
    expect(derive(null, r, true, NOW + ALERT_CONFIRM_MS + 1)).toMatchObject({
      state: "unconfirmed-alert",
      title: "Alerte non confirmée",
    });
  });

  it("le délai part de l'acquittement, pas de la création hors ligne", () => {
    const l = local({ synced: true, confirmedAt: NOW });
    expect(derive(l, remote({ createdAt: at(NOW - 600_000) })).state).toBe("confirmed");
  });

  it("taken : nom et heure de l'avocat", () => {
    const v = derive(null, remote({ status: "taken", takenAt: at(NOW), lawyerNom: "Me Ngo" }));
    expect(v).toMatchObject({ state: "taken", title: "Avocat : Me Ngo" });
    expect(v.detail).toMatch(/^\d{2}:\d{2}$/);
  });

  it("opened : « il va vous appeler » seulement avec un numéro au dossier", () => {
    const r = remote({ status: "taken", openedAt: at(NOW) });
    expect(derive(null, { ...r, driverTelephone: "699000000" }).detail).toContain("il va vous appeler");
    const v = derive(null, { ...r, driverTelephone: "" });
    expect(v.state).toBe("opened");
    expect(v.detail).toContain("votre numéro n'est pas dans le dossier");
    expect(v.detail).not.toContain("appeler");
  });

  it("closed", () => {
    expect(derive(null, remote({ status: "closed", takenAt: at(NOW) }))).toMatchObject({ state: "closed", title: "SOS clos" });
  });

  it("inconnu de la file et du serveur : aucun état", () => {
    expect(deriveSosState({ local: local({ known: false, synced: true }), remote: null, online: true, now: NOW })).toBeNull();
  });

  it("position : « jointe » seulement une fois envoyée", () => {
    expect(derive(local({ positionStatus: "attached", positionSynced: false })).position).toBeNull();
    expect(derive(local({ positionSynced: true })).position).toBe("Position jointe");
    expect(derive(local({ positionStatus: "denied" })).position).toBe("Position non jointe : GPS refusé ou indisponible");
  });

  it("garde le compteur et signale la coupure du réseau", () => {
    expect(derive(local({ synced: true, confirmedAt: NOW }), null, false).segments).toBe(
      "4/6 segments envoyés · en attente de réseau",
    );
  });
});
