import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { alreadyAlerted, CITIES, knownCity, pickChatIds } from "./audience.js";

describe("knownCity", () => {
  it("accepte les villes de la liste, dont « Douala » des anciens clients", () => {
    for (const city of CITIES) expect(knownCity(city)).toBe(city);
  });

  it.each(["", "  ", "Paris", "douala", "Douala ", "[clic](https://x.tld)", undefined, null, 3, ["Douala"]])("refuse %j", (value) => {
    expect(knownCity(value)).toBeNull();
  });

  it("garde la même liste que le client", () => {
    const client = readFileSync(join(__dirname, "../../src/lib/types.ts"), "utf8");
    const list = /export const CITIES = (\[[^\]]*\])/.exec(client)?.[1];
    expect(JSON.parse(list ?? "null")).toEqual([...CITIES]);
  });
});

describe("alreadyAlerted", () => {
  it("exige alertScope et notifiedAt", () => {
    expect(alreadyAlerted({ alertScope: "city", notifiedAt: 1 })).toBe(true);
    expect(alreadyAlerted({ alertScope: "country", notifiedAt: 1 })).toBe(true);
    expect(alreadyAlerted({ notifiedAt: 1, notifiedCount: 5 })).toBe(false);
    expect(alreadyAlerted({ alertScope: "country" })).toBe(false);
    expect(alreadyAlerted({ alertScope: "x", notifiedAt: 1 })).toBe(false);
  });
});

describe("pickChatIds", () => {
  it("ignore les comptes non reliés, les doublons et les destinataires déjà essayés", () => {
    const contacted = { lawyerIds: new Set<string>(), chatIds: new Set<string>() };
    const first = [{ id: "a", telegramChatId: "1" }, { id: "b" }, { id: "c", telegramChatId: "1" }, { id: "d", telegramChatId: "" }];
    expect(pickChatIds(first, contacted)).toEqual(["1"]);
    const second = [...first, { id: "e", telegramChatId: "1" }, { id: "f", telegramChatId: "2" }];
    expect(pickChatIds(second, contacted)).toEqual(["2"]);
  });
});
