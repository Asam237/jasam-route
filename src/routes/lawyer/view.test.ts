import { describe, expect, it } from "vitest";
import type { BoardSos, LawyerProfile, SosAlert } from "@/lib/types";
import { asDate, authorityLabel, coords, driverName, publicEntry, takerIdentity, trackNew } from "./view";

const sos = (patch: Partial<SosAlert>) => ({ id: "s1", driverId: "d1", ville: "Douala", ...patch }) as SosAlert;

describe("affichage tolérant", () => {
  it("dates, type d'agent et position absents ou aberrants", () => {
    expect(asDate(undefined)).toBeUndefined();
    expect(asDate("2026-01-01")).toBeUndefined();
    expect(authorityLabel("INCONNU")).toBeUndefined();
    expect(coords(sos({}))).toBeNull();
    expect(coords(sos({ position: { latitude: "4" } as never }))).toBeNull();
    expect(coords(sos({ position: { latitude: 400, longitude: 9 } as never }))).toBeNull();
    expect(coords(sos({ position: { latitude: 4, longitude: 9 } as never }))).toEqual({ lat: 4, lng: 9, accuracy: null });
  });

  it("nom du conducteur, compte supprimé", () => {
    expect(driverName(sos({ driverNom: "Awa" }))).toBe("Awa");
    expect(driverName(sos({ driverNom: 12 as never }))).toBe("Conducteur");
    expect(driverName(sos({ driverId: "", driverNom: "" }))).toBe("Compte du conducteur supprimé");
  });

  it("la fiche publique tirée d'un SOS ne garde aucune donnée personnelle", () => {
    const entry = publicEntry(sos({ driverNom: "Awa", driverTelephone: "+237600000000", plaque: "LT1", position: {} as never }));
    expect(Object.keys(entry).sort()).toEqual(["alertScope", "authority", "createdAt", "id", "ville"]);
  });
});

describe("identité à la prise", () => {
  const user = { uid: "u1", email: "me@example.test" };
  const fiche = { nom: "Me Test", telephone: "+237600000000", verifie: true } as LawyerProfile;

  it("attend la fiche et n'utilise jamais l'e-mail pour un avocat", () => {
    expect(takerIdentity(undefined, "lawyer", user)).toBeNull();
    expect(takerIdentity(null, "lawyer", user)).toBeNull();
    expect(takerIdentity({ ...fiche, verifie: false }, "lawyer", user)).toBeNull();
    expect(takerIdentity(fiche, "lawyer", user)).toEqual({ uid: "u1", nom: "Me Test", telephone: "+237600000000" });
  });

  it("admin sans fiche : adresse e-mail, comme avant", () => {
    expect(takerIdentity(undefined, "admin", user)).toBeNull();
    expect(takerIdentity(null, "admin", user)).toEqual({ uid: "u1", nom: "me@example.test", telephone: "" });
  });
});

describe("nouveaux SOS", () => {
  const item = (id: string, ms: number) => ({ id, createdAt: { toDate: () => new Date(ms) } }) as unknown as BoardSos;

  it("rien à la première liste, puis seulement les arrivées", () => {
    const first = trackNew(null, [item("a", 10)], false, 30);
    expect(first.added).toEqual([]);
    expect(trackNew(first.seen, [item("b", 20), item("a", 10)], false, 30).added).toEqual(["b"]);
  });

  it("« Voir plus » ne signale pas les anciens, même après une réponse partielle", () => {
    const first = trackNew(null, [item("b", 20), item("a", 10)], true, 2);
    const partial = trackNew(first.seen, [item("b", 20)], false, 4);
    const full = trackNew(partial.seen, [item("b", 20), item("a", 10)], false, 4);
    expect([...partial.added, ...full.added]).toEqual([]);
    expect(trackNew(first.seen, [item("b", 20), item("a", 10), item("z", 1)], false, 4).added).toEqual([]);
  });
});
