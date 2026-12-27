/**
 * Numéro ajouté ou corrigé après le SOS (IndexedDB `jasam-outbox`, une entrée par SOS).
 * La boucle « documents » de l'envoi l'écrit après la confirmation du SOS, puis supprime l'entrée.
 * Entrée absente : rien n'attend. Aucun import Firebase.
 */
import { getPendingSos, table } from "@/audio/queue";
import { toIntl } from "@/lib/phone";

export interface PhoneEntry {
  sosId: string;
  /** Au format de firestore.rules. */
  telephone: string;
  /** Compte du SOS ; null tant que le SOS n'est pas sur le serveur. */
  uid: string | null;
  createdAt: number;
  /** `failed` : refus définitif, plus aucun essai jusqu'à une nouvelle saisie. */
  state: "pending" | "failed";
  /** `closed` : dossier clos. `refused` : refus du serveur pour une autre raison. */
  reason?: "closed" | "refused";
}

const entries = table<PhoneEntry>("jasam-outbox", "phones");
const listeners = new Set<() => void>();

export function onPhoneOutboxChange(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
const emit = () =>
  listeners.forEach((l) => {
    try {
      l();
    } catch (err) {
      console.error("[JASAM] écoute du numéro", err);
    }
  });

/** Lecture puis écriture indivisibles. */
let chain: Promise<unknown> = Promise.resolve();
function locked<T>(fn: () => Promise<T>): Promise<T> {
  const p = chain.then(fn, fn);
  chain = p.catch(() => undefined);
  return p;
}

const isEntry = (v: unknown): v is PhoneEntry => typeof (v as PhoneEntry | undefined)?.sosId === "string";

export async function readPhone(sosId: string): Promise<PhoneEntry | null> {
  const e = await entries.get(sosId);
  return isEntry(e) ? e : null;
}

export async function listPhones(): Promise<PhoneEntry[]> {
  return (await entries.entries()).map(([, v]) => v).filter(isEntry);
}

/**
 * Enregistre le numéro puis demande l'envoi, sans l'attendre : fonctionne hors ligne.
 * Une nouvelle saisie remplace la précédente, même en échec. `uid` : utilisateur courant.
 */
export async function queuePhone(sosId: string, raw: string, uid?: string | null): Promise<"queued" | "invalid"> {
  const telephone = toIntl(raw);
  if (!telephone) return "invalid";
  const sos = await getPendingSos(sosId);
  await locked(async () => {
    const previous = await readPhone(sosId);
    await entries.set(sosId, {
      sosId,
      telephone,
      uid: sos ? (sos.synced ? (sos.uid ?? uid ?? null) : null) : (uid ?? null),
      // Strictement croissant : distingue une correction faite pendant un envoi.
      createdAt: Math.max(Date.now(), (previous?.createdAt ?? 0) + 1),
      state: "pending",
    });
  });
  emit();
  void import("./uploader").then((u) => u.flushUploads()).catch((e) => console.warn("[JASAM] envoi du numéro", e));
  return "queued";
}

/** Le SOS est sur le serveur sous ce compte. */
export async function bindPhone(sosId: string, uid: string): Promise<void> {
  await locked(async () => {
    const e = await readPhone(sosId);
    if (e && e.uid !== uid) await entries.set(sosId, { ...e, uid });
  });
}

/** `change` ne s'applique que si aucune saisie plus récente n'a remplacé `sent`. */
async function ifCurrent(sent: PhoneEntry, change: (current: PhoneEntry) => Promise<void>) {
  await locked(async () => {
    const current = await readPhone(sent.sosId);
    if (current && current.createdAt === sent.createdAt) await change(current);
  });
  emit();
}

export const removePhone = (sent: PhoneEntry) => ifCurrent(sent, (c) => entries.del(c.sosId));

export const rejectPhone = (sent: PhoneEntry, reason: NonNullable<PhoneEntry["reason"]>) =>
  ifCurrent(sent, (c) => entries.set(c.sosId, { ...c, state: "failed", reason }));

/** Déconnexion et suppression du compte : les numéros jamais envoyés quittent le téléphone. */
export async function clearPhones(): Promise<void> {
  await locked(async () => {
    for (const [key] of await entries.entries()) await entries.del(key);
  });
  emit();
}
