import { beforeEach, describe, expect, it, vi } from "vitest";
import type { UserProfile } from "./types";

const api = vi.hoisted(() => ({
  request: vi.fn(),
  account: { uid: "u1" } as { uid: string } | null,
  ensureUser: vi.fn(),
}));

vi.mock("./api", () => ({ request: api.request, send: vi.fn(), untilReachable: (_key: string, op: () => Promise<unknown>) => op() }));
vi.mock("./account", () => ({ currentAccount: () => api.account }));
vi.mock("./live", () => ({ watch: vi.fn() }));
vi.mock("./config", () => ({ serverConfigured: true }));
vi.mock("./session", () => ({ ensureUser: api.ensureUser }));
vi.mock("./errors", () => ({ reportError: vi.fn() }));

type Info = typeof import("./driverInfo");
type Db = typeof import("./db");

const store = new Map<string, string>();
const storage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};
const broken = () => {
  throw new Error("SecurityError");
};

let info: Info;
let db: Db;

const consented = { consentAt: null } as unknown as UserProfile;
const sent = () => (api.request.mock.lastCall?.[2] as { json: object }).json;
const never = () => new Promise<void>(() => undefined);
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(async () => {
  store.clear();
  vi.stubGlobal("localStorage", storage);
  vi.resetModules();
  api.account = { uid: "u1" };
  api.request.mockReset().mockResolvedValue({ ok: true });
  api.ensureUser.mockReset().mockImplementation(async () => api.account);
  info = await import("./driverInfo");
  db = await import("./db");
});

const sosVille = (profile: UserProfile | null, uid: string | null = "u1") =>
  info.villeForSos(info.resolveDriverInfo(info.readDriverInfo(), profile, uid));

describe("villeForSos", () => {
  it("sans ville, Douala non confirmée ou ville inconnue : tout le pays", () => {
    expect(info.villeForSos(null)).toBe("");
    expect(info.villeForSos({})).toBe("");
    expect(info.villeForSos({ ville: "Douala" })).toBe("");
    expect(info.villeForSos({ ville: "Douala", villeConfirmee: "Kribi" })).toBe("");
    expect(info.villeForSos({ ville: "Paris" })).toBe("");
  });

  it("ville héritée puis confirmée", () => {
    const profile: UserProfile = { ville: "Douala" };
    info.cacheProfile("u1", profile);
    expect(sosVille(profile)).toBe("");
    info.saveDriverInfo({ ville: "Douala" }, "u1");
    expect(sosVille(profile)).toBe("Douala");
  });

  it("autre ville : utilisée telle quelle", () => {
    expect(info.villeForSos({ ville: "Yaoundé" })).toBe("Yaoundé");
  });

  it("saisir le seul numéro ne confirme pas la ville héritée", () => {
    info.cacheProfile("u1", { ville: "Douala" });
    info.saveDriverInfo({ telephone: "699000000" }, "u1");
    expect(sosVille({ ville: "Douala" })).toBe("");
  });
});

describe("stockage", () => {
  it("nettoie et relit de façon synchrone, avec une référence stable", () => {
    expect(info.saveDriverInfo({ telephone: "6 99-00 00 00", ville: "Paris" }, "u1")).toBe(true);
    const read = info.readDriverInfo();
    expect(read).toMatchObject({ telephone: "699000000", ville: "", pending: true, uid: "u1" });
    expect(info.readDriverInfo()).toBe(read);
  });

  it.each(["{", "null", '"texte"', "[]", '{"telephone":12}'])("contenu corrompu %s : ignoré puis remplacé", (raw) => {
    store.set(info.DRIVER_INFO_KEY, raw);
    expect(info.readDriverInfo()).toBeNull();
    info.saveDriverInfo({ telephone: "699000000" }, "u1");
    expect(info.readDriverInfo()?.telephone).toBe("699000000");
  });

  it("stockage inaccessible : garde la valeur en mémoire sans lever", () => {
    vi.stubGlobal("localStorage", { getItem: broken, setItem: broken, removeItem: broken });
    expect(info.saveDriverInfo({ telephone: "699000000" }, "u1")).toBe(false);
    expect(info.readDriverInfo()?.telephone).toBe("699000000");
    expect(() => info.clearDriverInfo()).not.toThrow();
    expect(info.readDriverInfo()).toBeNull();
  });

  it("localStorage absent", () => {
    vi.stubGlobal("localStorage", undefined);
    expect(info.readDriverInfo()).toBeNull();
    expect(info.saveDriverInfo({ ville: "Kribi" })).toBe(false);
    expect(info.readDriverInfo()?.ville).toBe("Kribi");
  });

  it("quota plein : la nouvelle valeur l'emporte sur l'ancienne", () => {
    info.saveDriverInfo({ telephone: "699000000" }, "u1");
    vi.stubGlobal("localStorage", { ...storage, setItem: broken });
    info.saveDriverInfo({ telephone: "677000000" }, "u1");
    expect(info.readDriverInfo()?.telephone).toBe("677000000");
  });

  it("prévient les abonnés jusqu'au désabonnement", () => {
    const listener = vi.fn();
    const off = info.subscribeDriverInfo(listener);
    info.saveDriverInfo({ ville: "Kribi" });
    off();
    info.clearDriverInfo();
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe("priorités et comptes", () => {
  it("saisie en attente, sinon profil serveur, sinon copie locale", () => {
    const profile: UserProfile = { telephone: "611111111", ville: "Kribi" };
    info.cacheProfile("u1", profile);
    expect(info.resolveDriverInfo(info.readDriverInfo(), null, "u1")).toMatchObject({ telephone: "611111111", ville: "Kribi" });
    info.saveDriverInfo({ telephone: "622222222", ville: "" }, "u1");
    info.cacheProfile("u1", profile);
    expect(info.resolveDriverInfo(info.readDriverInfo(), profile, "u1")).toMatchObject({ telephone: "622222222", ville: "" });
  });

  it("un champ jamais saisi ne masque pas le profil", () => {
    info.saveDriverInfo({ telephone: "622222222" }, "u1");
    expect(sosVille({ ville: "Kribi" })).toBe("Kribi");
  });

  it("ignore la valeur d'un autre uid, sans la mélanger à une nouvelle saisie", () => {
    info.saveDriverInfo({ telephone: "699000000", ville: "Kribi" }, "u1");
    expect(info.resolveDriverInfo(info.readDriverInfo(), null, "u2")).toEqual({ telephone: "", ville: "", villeConfirmee: "" });
    info.saveDriverInfo({ telephone: "677000000" }, "u2");
    expect(info.readDriverInfo()).toMatchObject({ uid: "u2", ville: null });
  });

  it("rattache une saisie sans compte au premier compte, pas au suivant", () => {
    info.saveDriverInfo({ ville: "Kribi" });
    info.bindDriverInfo("u1");
    info.bindDriverInfo("u2");
    expect(info.readDriverInfo()?.uid).toBe("u1");
  });

  it("déconnexion : efface la copie du compte, garde une saisie jamais envoyée", () => {
    info.cacheProfile("u1", { telephone: "699000000" });
    info.forgetAccountCopy("u1");
    expect(info.readDriverInfo()).toBeNull();
    info.saveDriverInfo({ telephone: "699000000" }, "u1");
    info.forgetAccountCopy("u1");
    expect(info.readDriverInfo()?.pending).toBe(true);
  });

  it("un profil vide n'efface pas la copie", () => {
    info.cacheProfile("u1", { ville: "Kribi" });
    info.cacheProfile("u2", {});
    info.cacheProfile("u2", null);
    expect(info.readDriverInfo()?.uid).toBe("u1");
  });
});

describe("synchronisation", () => {
  it("canSyncProfile : consentement enregistré, même horodatage en attente", () => {
    expect(info.canSyncProfile(null)).toBe(false);
    expect(info.canSyncProfile({ ville: "Kribi" })).toBe(false);
    expect(info.canSyncProfile(consented)).toBe(true);
  });

  it("sans consentement : rien n'est envoyé, la valeur sert au SOS", async () => {
    info.saveDriverInfo({ telephone: "699000000", ville: "Kribi" }, "u1");
    await db.syncDriverInfo("u1", {});
    await db.syncDriverInfo("u1", null);
    expect(api.request).not.toHaveBeenCalled();
    expect(sosVille(null)).toBe("Kribi");
    expect(info.readDriverInfo()?.pending).toBe(true);
  });

  it("avec consentement : écrit sans consentAt, puis marque synchronisé", async () => {
    info.saveDriverInfo({ telephone: "699000000", ville: "Kribi" }, "u1");
    await db.syncDriverInfo("u1", consented);
    expect(api.request).toHaveBeenCalledWith("PUT", "profile", { json: { telephone: "699000000", ville: "Kribi", villeConfirmee: "Kribi" } });
    expect(info.readDriverInfo()?.pending).toBe(false);
  });

  it("n'écrit pas la valeur d'un autre compte", async () => {
    info.saveDriverInfo({ ville: "Kribi" }, "u2");
    await db.syncDriverInfo("u1", consented);
    expect(api.request).not.toHaveBeenCalled();
  });

  it("hors ligne : reste en attente, sans écritures répétées", async () => {
    api.request.mockImplementation(never);
    info.saveDriverInfo({ ville: "Kribi" }, "u1");
    void db.syncDriverInfo("u1", consented);
    void db.syncDriverInfo("u1", consented);
    await flush();
    expect(api.request).toHaveBeenCalledTimes(1);
    expect(info.readDriverInfo()?.pending).toBe(true);
    expect(sosVille(consented)).toBe("Kribi");
  });

  it("refus du serveur : reste en attente, sans nouvel essai dans la session", async () => {
    api.request.mockRejectedValue(new Error("denied"));
    info.saveDriverInfo({ ville: "Douala" }, "u1");
    await db.syncDriverInfo("u1", consented);
    await db.syncDriverInfo("u1", consented);
    expect(api.request).toHaveBeenCalledTimes(1);
    expect(info.readDriverInfo()?.pending).toBe(true);
  });
});

describe("saveProfile", () => {
  const form = { nom: " A ", telephone: "6 99 00 00 00", plaque: "lt 1", ville: "" };

  it("n'attribue pas Douala à la place du conducteur", async () => {
    await db.saveProfile(form, true);
    expect(sent()).toEqual({ nom: "A", telephone: "699000000", plaque: "LT 1", ville: "", villeConfirmee: "", consent: true });
    expect(info.readDriverInfo()?.pending).toBe(false);
  });

  it("ville absente : ni écrite au serveur ni confirmée", async () => {
    info.cacheProfile("u1", { telephone: "611111111", ville: "Douala" });
    await db.saveProfile({ ...form, ville: undefined }, true);
    expect(sent()).not.toHaveProperty("ville");
    expect(sent()).not.toHaveProperty("villeConfirmee");
    expect(info.readDriverInfo()).toMatchObject({ telephone: "699000000", ville: "Douala", villeConfirmee: "", pending: false });
    expect(sosVille({ ville: "Douala" })).toBe("");
  });

  it("ville absente : une confirmation existante est gardée", async () => {
    info.saveDriverInfo({ ville: "Douala" }, "u1");
    info.markDriverInfoSynced(info.readDriverInfo()!.updatedAt);
    await db.saveProfile({ ...form, ville: undefined }, false);
    expect(info.readDriverInfo()).toMatchObject({ ville: "Douala", villeConfirmee: "Douala" });
  });

  it("ville absente : une ville choisie mais jamais envoyée reste à synchroniser", async () => {
    info.saveDriverInfo({ ville: "" }, "u1");
    await db.saveProfile({ ...form, ville: undefined }, false);
    expect(info.readDriverInfo()).toMatchObject({ ville: "", pending: true });
  });

  it("serveur injoignable : la saisie est déjà sur le téléphone", async () => {
    api.account = null;
    api.ensureUser.mockRejectedValue(new Error("offline"));
    await expect(db.saveProfile(form, true)).rejects.toThrow("offline");
    expect(info.readDriverInfo()).toMatchObject({ telephone: "699000000", pending: true, uid: null });
  });
});

describe("suppression du compte et avocat", () => {
  it("efface le téléphone après succès seulement", async () => {
    info.saveDriverInfo({ telephone: "699000000" }, "u1");
    api.request.mockRejectedValueOnce(new Error("offline"));
    await expect(db.deleteMyAccount()).rejects.toThrow();
    expect(info.readDriverInfo()).not.toBeNull();
    await expect(db.deleteMyAccount()).resolves.toBeUndefined();
    expect(info.readDriverInfo()).toBeNull();
  });

  it("la ville d'un avocat reste obligatoire", async () => {
    await expect(db.applyAsLawyer({ nom: "A", telephone: "699000000", ville: "", barreau: "1" })).rejects.toThrow();
    await expect(db.updateLawyer({ ville: "" })).rejects.toThrow();
    expect(api.request).not.toHaveBeenCalled();
  });
});
