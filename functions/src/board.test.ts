import { Timestamp, type Firestore } from "firebase-admin/firestore";
import { describe, expect, it, vi } from "vitest";
import { backfillBoard, boardEntry, cleanupReservedFields, handleSosWrite, syncBoard, type LogDeps } from "./board.js";
import { FakeFirestore } from "./testing/fakeFirestore.js";

const at = Timestamp.fromMillis(500);
const open = {
  status: "open",
  lawyerId: null,
  ville: "Douala",
  authority: "POLICE",
  createdAt: at,
  driverId: "drv",
  driverNom: "Jean Test",
  driverTelephone: "+237600000000",
  plaque: "LT123AB",
  position: { latitude: 4, longitude: 9 },
};

function setup() {
  const fake = new FakeFirestore();
  const db = fake as unknown as Firestore;
  const deps: LogDeps = { logError: vi.fn() };
  const take = (id: string, lawyerId = "law", extra: Record<string, unknown> = {}) => {
    const before = fake.data(`sos_alerts/${id}`) ?? { ...open };
    const after = { ...before, status: "taken", lawyerId, takenAt: Timestamp.fromMillis(900), ...extra };
    fake.seed(`sos_alerts/${id}`, after);
    return handleSosWrite(db, { sosId: id, before, after }, deps);
  };
  return { fake, db, deps, take };
}

describe("fiche publique", () => {
  it("ne contient que les quatre champs, sans donnée personnelle", () => {
    expect(boardEntry({ ...open, alertScope: "country" })).toEqual({ ville: "Douala", createdAt: at, authority: "POLICE", alertScope: "country" });
  });

  it("remplace une ville libre ou un type inconnu", () => {
    expect(boardEntry({ ...open, ville: "Chez Jean 699", authority: "x" })).toEqual({ ville: "", createdAt: at, authority: null });
  });

  it.each([{ status: "taken", lawyerId: "l" }, { status: "closed" }])("disparaît : %o", async (patch) => {
    const { fake, db } = setup();
    fake.seed("sos_alerts/a", open);
    await syncBoard(db, "a");
    expect(fake.data("sos_board/a")).toBeDefined();
    fake.seed("sos_alerts/a", { ...open, ...patch });
    await syncBoard(db, "a");
    expect(fake.data("sos_board/a")).toBeUndefined();
  });
});

describe("exécutions croisées et événements désordonnés", () => {
  it("une prise pendant la synchronisation ne laisse pas de fiche", async () => {
    const { fake, db } = setup();
    fake.seed("sos_alerts/a", open);
    fake.beforeCommit = async () => {
      fake.seed("sos_alerts/a", { ...open, status: "taken", lawyerId: "law" });
      await syncBoard(db, "a"); // l'exécution de la prise finit la première
    };
    await syncBoard(db, "a");
    expect(fake.data("sos_board/a")).toBeUndefined();
  });

  it("un événement de création livré après la prise ne recrée pas la fiche", async () => {
    const { fake, db, deps } = setup();
    fake.seed("sos_alerts/a", { ...open, status: "taken", lawyerId: "law" });
    await handleSosWrite(db, { sosId: "a", after: open }, deps);
    expect(fake.data("sos_board/a")).toBeUndefined();
  });

  it("un SOS remis à disposition réapparaît", async () => {
    const { fake, db } = setup();
    fake.seed("sos_alerts/a", open);
    await syncBoard(db, "a");
    await syncBoard(db, "a");
    expect(fake.data("sos_board/a")?.ville).toBe("Douala");
  });
});

describe("champs réservés", () => {
  const forged = { ...open, notes: "faux", lawyerNom: "Me X", takenAt: at, notifiedCount: 9, notifiedAt: at, openedAt: at };

  it("les retire d'un SOS neuf sans toucher au reste", async () => {
    const { fake, db, deps } = setup();
    fake.seed("sos_alerts/a", forged);
    await handleSosWrite(db, { sosId: "a", after: forged }, deps);
    expect(fake.data("sos_alerts/a")).toEqual(open);
  });

  it("garde l'identité de la prise et le résultat de l'alerte, même croisés", async () => {
    const { fake, db } = setup();
    fake.seed("sos_alerts/a", forged);
    fake.beforeCommit = () => fake.seed("sos_alerts/a", { ...forged, status: "taken", lawyerId: "law", lawyerNom: "Me X", alertScope: "city" });
    await cleanupReservedFields(db, "a", forged);
    const after = fake.data("sos_alerts/a")!;
    expect(after).toMatchObject({ lawyerNom: "Me X", takenAt: at, notifiedCount: 9, notifiedAt: at });
    expect(after).not.toHaveProperty("notes");
  });

  it("garde une valeur réécrite depuis la création", async () => {
    const { fake, db } = setup();
    fake.seed("sos_alerts/a", { ...forged, notes: "vraie note" });
    await cleanupReservedFields(db, "a", forged);
    expect(fake.data("sos_alerts/a")?.notes).toBe("vraie note");
  });

  it("la fiche est créée même si le nettoyage échoue, et l'événement est relancé", async () => {
    const { fake, db, deps } = setup();
    fake.seed("sos_alerts/a", forged);
    fake.failWrite = (path) => path === "sos_alerts/a";
    await expect(handleSosWrite(db, { sosId: "a", after: forged }, deps)).rejects.toThrow();
    expect(fake.data("sos_board/a")).toBeDefined();
  });
});

describe("trace des prises", () => {
  it("écrit une seule trace pour un événement livré deux fois", async () => {
    const { fake, db, deps, take } = setup();
    fake.seed("sos_alerts/a", open);
    await take("a");
    await handleSosWrite(db, { sosId: "a", before: open, after: fake.data("sos_alerts/a") }, deps);
    expect(fake.paths("sos_audit")).toEqual(["sos_audit/take_a_law_900"]);
    expect(fake.data("sos_audit/take_a_law_900")).toMatchObject({ type: "take", sosId: "a", lawyerId: "law" });
  });

  it("suit les dossiers pris et non ouverts", async () => {
    const { fake, take } = setup();
    await take("a");
    expect(fake.data("unopened_takes/a")).toMatchObject({ lawyerId: "law" });
  });
});

it("reprend les SOS ouverts et pris par pages, pas les clos", async () => {
  const { fake, db } = setup();
  for (const id of ["a", "b", "c", "d", "e"]) fake.seed(`sos_alerts/${id}`, open);
  fake.seed("sos_alerts/z", { ...open, status: "closed" });
  fake.seed("sos_alerts/t", { ...open, status: "taken", lawyerId: "law", takenAt: at });
  expect(await backfillBoard(db, 2)).toEqual({ processed: 6, failed: 0 });
  expect(fake.paths("sos_board")).toHaveLength(5);
  expect(fake.paths("unopened_takes")).toEqual(["unopened_takes/t"]);
  expect(await backfillBoard(db, 2)).toEqual({ processed: 6, failed: 0 });
});
