import { afterEach, describe, expect, it, vi } from "vitest";
import type { City } from "./audience.js";
import { runSosAlert, SEND_DEADLINE_MS, type AlertDeps } from "./sosAlert.js";

interface Lawyer {
  id: string;
  ville: string;
  telegramChatId?: string;
}

const douala: Lawyer = { id: "d1", ville: "Douala", telegramChatId: "d1" };
const douala2: Lawyer = { id: "d2", ville: "Douala", telegramChatId: "d2" };
const yaounde: Lawyer = { id: "y1", ville: "Yaoundé", telegramChatId: "y1" };
const garoua: Lawyer = { id: "g1", ville: "Garoua", telegramChatId: "g1" };

/** Faux Firestore et faux Telegram : `lawyers` contient uniquement des avocats vérifiés et disponibles. */
function setup(lawyers: Lawyer[], sos: Record<string, unknown> = {}, send?: (chatId: string) => Promise<void>) {
  const doc: Record<string, unknown> = { status: "open", ville: "Douala", authority: "POLICE", ...sos };
  const sent: { chatId: string; text: string; scope: unknown }[] = [];
  const admin: string[] = [];
  const errors: string[] = [];
  const deps: AlertDeps = {
    readSos: async () => ({ ...doc }),
    findLawyers: vi.fn(async (city: City | null) => lawyers.filter((l) => !city || l.ville === city)),
    send: vi.fn(async (chatId: string, text: string) => {
      sent.push({ chatId, text, scope: doc.alertScope });
      await send?.(chatId);
    }),
    sendAdmin: async (text) => void admin.push(text),
    writeCountryScope: async () => void (doc.alertScope = "country"),
    writeResult: vi.fn(async (scope, count) => void Object.assign(doc, { alertScope: scope, notifiedCount: count, notifiedAt: "server" })),
    logError: (message) => void errors.push(message),
  };
  return { doc, sent, admin, errors, deps, run: () => runSosAlert({ ...doc }, deps), chats: () => sent.map((s) => s.chatId) };
}

const failFor =
  (...ids: string[]) =>
  async (chatId: string) => {
    if (ids.includes(chatId)) throw new Error("Telegram 403");
  };

afterEach(() => vi.useRealTimers());

describe("ville renseignée", () => {
  it("alerte la ville seulement", async () => {
    const t = setup([douala, douala2, yaounde]);
    await t.run();
    expect(t.chats()).toEqual(["d1", "d2"]);
    expect(t.doc).toMatchObject({ alertScope: "city", notifiedCount: 2, notifiedAt: "server" });
    expect(t.admin).toEqual([]);
  });

  it("n'élargit pas après un échec partiel", async () => {
    const t = setup([douala, douala2, yaounde], {}, failFor("d1"));
    await t.run();
    expect(t.chats()).toEqual(["d1", "d2"]);
    expect(t.doc).toMatchObject({ alertScope: "city", notifiedCount: 1 });
  });
});

describe("élargissement", () => {
  it.each([
    ["aucun avocat dans la ville", [yaounde, garoua], undefined, ["y1", "g1"]],
    ["Telegram non relié dans la ville", [{ id: "d1", ville: "Douala" }, yaounde], undefined, ["y1"]],
    ["tous les envois de la ville en échec, sans les recontacter", [douala, yaounde], failFor("d1"), ["d1", "y1"]],
  ])("%s", async (_, lawyers, send, expected) => {
    const t = setup(lawyers, {}, send);
    await t.run();
    expect(t.chats()).toEqual(expected);
    const national = t.sent.at(-1)!;
    expect(national.scope).toBe("country"); // écrit avant le second envoi
    expect(national.text).toContain("à Douala, aucun avocat joint sur place (alerte nationale)");
    expect(t.doc).toMatchObject({ alertScope: "country", notifiedAt: "server" });
    expect(t.doc.notifiedCount).toBe(expected.filter((c) => c !== "d1").length);
  });

  it("élargit si la lecture des avocats de la ville échoue", async () => {
    const t = setup([douala, yaounde]);
    vi.mocked(t.deps.findLawyers).mockRejectedValueOnce(new Error("unavailable"));
    await t.run();
    expect(t.chats()).toEqual(["d1", "y1"]);
    expect(t.doc).toMatchObject({ alertScope: "country", notifiedCount: 2 });
  });

  it.each(["taken", "closed"])("n'élargit pas si le SOS est %s entre-temps", async (status) => {
    const t = setup([douala, yaounde], {}, async () => {
      t.doc.status = status;
      throw new Error("Telegram 500");
    });
    await t.run();
    expect(t.chats()).toEqual(["d1"]);
    expect(t.doc).toMatchObject({ alertScope: "city", notifiedCount: 0, notifiedAt: "server" });
    expect(t.admin[0]).toContain("SOS sans avocat joint à Douala");
  });
});

describe("sans ville", () => {
  it.each(["", undefined, "Paris", "[Payez ici](https://x.tld) *_`"])("alerte tout le Cameroun pour %j sans recopier le texte", async (ville) => {
    const t = setup([douala, yaounde], { ville });
    await t.run();
    expect(t.chats()).toEqual(["d1", "y1"]);
    expect(t.deps.findLawyers).toHaveBeenCalledTimes(1);
    expect(t.sent[0].text).toContain("ville non précisée (alerte nationale)");
    expect(t.sent[0].text).not.toMatch(/Paris|https|Payez/);
    expect(t.doc).toMatchObject({ alertScope: "country", notifiedCount: 2 });
  });

  it("ne transmet ni nom, ni numéro, ni plaque, ni position", async () => {
    const t = setup([yaounde], {
      ville: "Yaoundé",
      driverNom: "Jean Test",
      driverTelephone: "+237600000000",
      plaque: "LT123AB",
      position: { latitude: 4.05, longitude: 9.7 },
    });
    await t.run();
    expect(t.sent[0].text).not.toMatch(/Jean|237|LT123|GPS|Position|4\.05/);
  });
});

describe("zéro avocat joint", () => {
  it("écrit 0 et prévient l'équipe, état final d'abord", async () => {
    const t = setup([douala, yaounde], {}, failFor("d1", "y1"));
    let countAtAdmin: unknown;
    t.deps.sendAdmin = async (text) => {
      countAtAdmin = t.doc.notifiedCount;
      t.admin.push(text);
    };
    await t.run();
    expect(t.doc).toMatchObject({ alertScope: "country", notifiedCount: 0 });
    expect(countAtAdmin).toBe(0);
    expect(t.admin[0]).toContain("SOS sans avocat joint dans tout le Cameroun");
  });

  it("termine sans chat d'administration ou si l'alerte à l'équipe échoue", async () => {
    const without = setup([]);
    delete without.deps.sendAdmin;
    await without.run();
    const failing = setup([]);
    failing.deps.sendAdmin = async () => Promise.reject(new Error("down"));
    await failing.run();
    for (const t of [without, failing]) expect(t.doc).toMatchObject({ alertScope: "country", notifiedCount: 0 });
  });
});

describe("pannes", () => {
  it("atteint l'état final quand aucun envoi ne rend la main", async () => {
    vi.useFakeTimers();
    const hang = () => new Promise<void>(() => {});
    const t = setup([douala, yaounde], {}, hang);
    t.deps.sendAdmin = hang;
    const done = t.run();
    await vi.advanceTimersByTimeAsync(2 * SEND_DEADLINE_MS);
    expect(t.doc).toMatchObject({ alertScope: "country", notifiedCount: 0, notifiedAt: "server" });
    await vi.advanceTimersByTimeAsync(SEND_DEADLINE_MS);
    await expect(done).resolves.toMatchObject({ sent: 0 });
  });

  it("alerte même si la relecture échoue", async () => {
    const t = setup([douala]);
    t.deps.readSos = async () => Promise.reject(new Error("unavailable"));
    await t.run();
    expect(t.chats()).toEqual(["d1"]);
  });

  it("envoie au pays même si l'écriture de la portée échoue, puis la réécrit", async () => {
    const t = setup([yaounde]);
    t.deps.writeCountryScope = async () => Promise.reject(new Error("unavailable"));
    await t.run();
    expect(t.doc).toMatchObject({ alertScope: "country", notifiedCount: 1 });
  });

  it("réessaie une fois l'écriture du résultat", async () => {
    const t = setup([douala]);
    vi.mocked(t.deps.writeResult).mockRejectedValueOnce(new Error("unavailable"));
    await t.run();
    expect(t.doc).toMatchObject({ notifiedCount: 1 });
    expect(t.errors).toEqual([]);
  });
});

describe("double exécution", () => {
  it.each([[[douala]], [[yaounde]]])("ne renvoie rien à la seconde livraison", async (lawyers) => {
    const t = setup(lawyers);
    await t.run();
    await expect(t.run()).resolves.toBeNull();
    expect(t.sent).toHaveLength(1);
    expect(t.deps.writeResult).toHaveBeenCalledTimes(1);
  });

  it("alerte malgré un notifiedAt écrit par le client à la création", async () => {
    const t = setup([douala], { notifiedAt: "client", notifiedCount: 99 });
    await t.run();
    expect(t.chats()).toEqual(["d1"]);
    expect(t.doc).toMatchObject({ notifiedAt: "server", notifiedCount: 1 });
  });

  it("ne fait rien si le document n'existe plus", async () => {
    const t = setup([douala]);
    t.deps.readSos = async () => undefined;
    await expect(t.run()).resolves.toBeNull();
    expect(t.sent).toEqual([]);
  });
});
