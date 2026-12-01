import { describe, expect, it } from "vitest";
import infractions from "./infractions.json";
import type { Infraction } from "@/lib/types";
import { competentAuthorities, createResolver, enrich, formatFcfa, normalize } from "./resolve";
import { isValidInfraction } from "./store";

const list = infractions as Infraction[];
const resolve = createResolver(list);

describe("base embarquée", () => {
  it("contient des infractions valides et des slugs uniques", () => {
    expect(list.length).toBeGreaterThan(10);
    expect(list.every(isValidInfraction)).toBe(true);
    expect(new Set(list.map((i) => i.slug)).size).toBe(list.length);
  });
});

describe("recherche", () => {
  it("ignore accents et majuscules", () => {
    expect(normalize("  GARÉ ")).toBe("gare");
  });

  it("trouve l'extincteur avec un mot tronqué", () => {
    expect(resolve("extinct")[0]?.slug).toBe("extincteur-perime");
  });

  it("tolère une faute de frappe", () => {
    expect(resolve("extincteru").map((r) => r.slug)).toContain("extincteur-perime");
  });

  it("trouve le stationnement avec « garé »", () => {
    expect(resolve("garé").map((r) => r.slug)).toContain("stationnement-interdit-cud");
  });

  it("ne renvoie rien sous 2 caractères", () => {
    expect(resolve("e")).toEqual([]);
  });
});

describe("compétence des agents", () => {
  const cud = list.find((i) => i.slug === "stationnement-interdit-cud")!;
  const ext = list.find((i) => i.slug === "extincteur-perime")!;

  it("le Code CEMAC relève de la Police et de la Gendarmerie", () => {
    expect(competentAuthorities(ext)).toEqual(["POLICE", "GENDARMERIE"]);
  });

  it("alerte si la Police Nationale verbalise un arrêté CUD", () => {
    const r = enrich(cud, "POLICE");
    expect(r.alerte).toMatch(/Police Nationale n'est pas compétente/);
    expect(r.alerte).toMatch(/Police Municipale/);
  });

  it("pas d'alerte pour une autorité compétente ou inconnue", () => {
    expect(enrich(cud, "POLICE_MUNI").alerte).toBeNull();
    expect(enrich(cud, null).alerte).toBeNull();
  });
});

describe("format", () => {
  it("formate les montants en F CFA", () => {
    expect(formatFcfa(3600)).toBe("3 600 F CFA");
  });
});
