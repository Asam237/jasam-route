import { describe, expect, it } from "vitest";
import { deriveSosState } from "./sosState";
import { toSosLocal } from "./useSosProgress";

describe("toSosLocal", () => {
  it("X9 : un SOS inconnu de la file n'est jamais affiché envoyé, même déclaré « synchronisé »", () => {
    const local = toSosLocal({ known: false, synced: true, total: 0, pending: 0 });
    expect(local).toBeNull();
    expect(deriveSosState({ local, remote: null, online: true, now: 0 })).toBeNull();
  });

  it("sans les champs facultatifs, rien n'est supposé", () => {
    const local = toSosLocal({ known: true, synced: false, total: 3, pending: 3 })!;
    expect(local.confirmedAt).toBeUndefined();
    expect(deriveSosState({ local, remote: null, online: true, now: 0 })!.position).toBeNull();
  });
});
