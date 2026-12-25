import { useEffect, useState, type FormEvent } from "react";
import { AlertTriangle, ChevronRight, MapPin, Mic, Phone } from "lucide-react";
import { Button, Card, Input, Modal, Select } from "./ui";
import { MicTest } from "./MicTest";
import { useToast } from "./toast";
import { useAuth } from "@/lib/auth";
import { resolveDriverInfo, saveDriverInfo, useDriverInfo, villeAConfirmer, type ResolvedDriver } from "@/lib/driverInfo";
import { isValidPhone } from "@/lib/phone";
import { CITIES } from "@/lib/types";

export const PHONE_ERROR = "Numéro invalide. Exemple : 6 99 00 00 00";
/** Valeur de la liste tant que « Douala » héritée n'a pas été confirmée : ce n'est pas un choix. */
export const VILLE_A_CONFIRMER = "?";
const DISMISSED_KEY = "jasam.prepDismissed";
const MIC_KEY = "jasam.micTested";

export type PrepItem = "telephone" | "ville" | "micro";
/** undefined : en cours de lecture ; "unknown" : le navigateur ne le dit pas. */
export type MicPermission = PermissionState | "unknown" | undefined;

// ---------- Logique pure ----------
export function prepItems(s: {
  driver: ResolvedDriver;
  micPermission: MicPermission;
  micTested: boolean;
  dismissed: readonly PrepItem[];
}): PrepItem[] {
  const items: PrepItem[] = [];
  if (!s.driver.telephone) items.push("telephone");
  if (villeAConfirmer(s.driver)) items.push("ville");
  const micMissing = s.micPermission === "denied" || (s.micPermission !== "granted" && !s.micTested);
  if (s.micPermission !== undefined && micMissing) items.push("micro");
  return items.filter((i) => !s.dismissed.includes(i));
}

export interface DriverSave {
  patch?: { telephone?: string; ville?: string };
  errors?: { telephone?: string; ville?: string };
}

/** `ville` vaut null tant que le conducteur n'a pas touché à la liste : elle n'est alors pas enregistrée. */
export function planDriverSave(input: {
  telephone: string;
  ville: string | null;
  driver: ResolvedDriver;
  reason: "telephone" | "ville";
}): DriverSave {
  const telephone = input.telephone.trim();
  const { ville, driver, reason } = input;
  if (!isValidPhone(telephone) || (reason === "telephone" && !telephone && ville === null)) {
    return { errors: { telephone: PHONE_ERROR } };
  }
  if (reason === "ville" && ville === null && villeAConfirmer(driver)) {
    return { errors: { ville: "Choisissez votre ville pour la confirmer." } };
  }
  return {
    patch: {
      ...(telephone !== driver.telephone ? { telephone } : {}),
      ...(ville !== null ? { ville } : {}),
    },
  };
}

// ---------- Ville ----------
interface VilleSelectProps {
  value: string;
  onChange: (ville: string) => void;
  label: string;
  error?: string | null;
}

/** Liste des villes du conducteur, partagée avec le profil. */
export function VilleSelect({ value, onChange, label, error }: VilleSelectProps) {
  const pending = value === VILLE_A_CONFIRMER;
  return (
    <div className="space-y-2">
      <Select
        label={label}
        value={value}
        error={error}
        hint={pending ? undefined : "Sans ville, le SOS alerte les avocats disponibles de tout le pays."}
        onChange={(e) => onChange(e.target.value)}
      >
        {pending && (
          <option value={VILLE_A_CONFIRMER} disabled>
            Douala (à confirmer)
          </option>
        )}
        <option value="">Tout le Cameroun (ville non précisée)</option>
        {CITIES.map((c) => (
          <option key={c}>{c}</option>
        ))}
      </Select>
      {pending && (
        <p className="flex items-start gap-1.5 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          « Douala » n'a pas été confirmée. Sans confirmation, le SOS alerte tout le Cameroun. Choisissez votre ville dans la liste.
        </p>
      )}
    </div>
  );
}

// ---------- État ----------
function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // stockage indisponible : la proposition reviendra
  }
}

function writeStored(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* stockage indisponible : valable jusqu'à la fermeture de l'écran */
  }
}

function readDismissed(): PrepItem[] {
  try {
    const v: unknown = JSON.parse(readStored(DISMISSED_KEY) ?? "[]");
    return Array.isArray(v) ? (v as PrepItem[]) : [];
  } catch {
    return [];
  }
}

export const markMicReady = () => writeStored(MIC_KEY, "1");

function useMicPermission(): MicPermission {
  const [permission, setPermission] = useState<MicPermission>(undefined);
  useEffect(() => {
    let status: PermissionStatus | undefined;
    let cancelled = false;
    const read = () => status && setPermission(status.state);
    if (!navigator.permissions?.query) return setPermission("unknown");
    navigator.permissions
      .query({ name: "microphone" as PermissionName })
      .then((s) => {
        if (cancelled) return;
        status = s;
        s.addEventListener("change", read);
        read();
      })
      .catch(() => setPermission("unknown")); // nom non reconnu par ce navigateur
    return () => {
      cancelled = true;
      status?.removeEventListener("change", read);
    };
  }, []);
  return permission;
}

export function usePrep() {
  const { user, profile } = useAuth();
  const driver = resolveDriverInfo(useDriverInfo(), profile, user?.uid);
  const micPermission = useMicPermission();
  const [micTested, setMicTested] = useState(() => readStored(MIC_KEY) === "1");
  const [dismissed, setDismissed] = useState(readDismissed);

  return {
    driver,
    uid: user?.uid,
    items: prepItems({ driver, micPermission, micTested, dismissed }),
    checking: micPermission === undefined,
    micDone() {
      markMicReady();
      setMicTested(true);
    },
    dismiss(items: PrepItem[]) {
      const next = [...new Set([...dismissed, ...items])];
      setDismissed(next);
      writeStored(DISMISSED_KEY, JSON.stringify(next));
    },
  };
}

// ---------- Vues ----------
const ROWS: Record<PrepItem, { label: string; icon: typeof Mic }> = {
  telephone: { label: "Votre numéro de rappel", icon: Phone },
  ville: { label: "Confirmez votre ville", icon: MapPin },
  micro: { label: "Tester le micro", icon: Mic },
};

const laterCls = "min-h-11 rounded-lg px-3 text-sm font-semibold text-ink-600 hover:bg-ink-100";

interface DriverSheetProps {
  reason: "telephone" | "ville";
  driver: ResolvedDriver;
  uid?: string;
  onClose: () => void;
  onLater: () => void;
}

function DriverSheet({ reason, driver, uid, onClose, onLater }: DriverSheetProps) {
  const toast = useToast();
  const [typed, setTyped] = useState<string | null>(null);
  const [ville, setVille] = useState<string | null>(null);
  const [errors, setErrors] = useState<NonNullable<DriverSave["errors"]>>({});
  const telephone = typed ?? driver.telephone;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const { patch, errors: found } = planDriverSave({ telephone, ville, driver, reason });
    setErrors(found ?? {});
    if (!patch) return;
    if (Object.keys(patch).length) {
      const done = patch.telephone ? "Numéro enregistré" : "Ville enregistrée";
      if (saveDriverInfo(patch, uid)) toast.success(done);
      else toast.info("Gardé jusqu'à la fermeture de l'application : le stockage du téléphone est indisponible.");
    }
    onClose();
  };

  return (
    <Modal open onClose={onClose} title={reason === "ville" ? "Confirmez votre ville" : "Votre numéro de rappel"}>
      <form onSubmit={submit} noValidate className="space-y-4">
        <p className="text-ink-600">Pour que l'avocat vous rappelle</p>
        <Input
          label="Téléphone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          value={telephone}
          onChange={(e) => setTyped(e.target.value)}
          placeholder="6 99 00 00 00"
          error={errors.telephone}
          hint="Conservé sur ce téléphone. Envoyé à l'avocat seulement si vous déclenchez un SOS."
        />
        <VilleSelect
          label="Ville (facultatif)"
          value={ville ?? (villeAConfirmer(driver) ? VILLE_A_CONFIRMER : driver.ville)}
          onChange={setVille}
          error={errors.ville}
        />
        {/* Emplacement réservé à l'information ou au consentement (décision V1, non tranchée). */}
        <div data-slot="consentement" />
        <Button type="submit" block size="lg">
          Enregistrer sur ce téléphone
        </Button>
        <div className="text-center">
          <button type="button" className={laterCls} onClick={onLater}>
            Plus tard
          </button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * Carte « À préparer » de l'accueil. À ne monter que hors contrôle : la démonter ferme la feuille.
 * La feuille reste ouverte quand sa ligne disparaît (résultat du test du micro à écouter).
 */
export function PrepCard({ prep, onMicReady }: { prep: ReturnType<typeof usePrep>; onMicReady?: () => void }) {
  const [sheet, setSheet] = useState<PrepItem | null>(null);
  const close = () => setSheet(null);
  const later = (item: PrepItem) => {
    prep.dismiss([item]);
    close();
  };

  return (
    <>
      {prep.items.length > 0 && (
        <Card className="animate-fade-up px-4 py-2">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-bold text-ink-900">À préparer</h2>
            <button type="button" className={`${laterCls} -mr-3`} onClick={() => prep.dismiss(prep.items)}>
              Plus tard
            </button>
          </div>
          <ul className="divide-y divide-ink-100">
            {prep.items.map((item) => {
              const { label, icon: Icon } = ROWS[item];
              return (
                <li key={item}>
                  <button type="button" onClick={() => setSheet(item)} className="flex min-h-12 w-full items-center gap-3 rounded-lg text-left">
                    <Icon className="h-5 w-5 shrink-0 text-brand-700" aria-hidden />
                    <span className="flex-1 font-semibold text-ink-800">{label}</span>
                    <ChevronRight className="h-5 w-5 shrink-0 text-ink-500" aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      {sheet === "micro" && (
        <Modal open onClose={close} title="Tester le micro">
          <div className="space-y-4">
            <p className="text-ink-600">Autorisez le micro maintenant, pas devant l'agent.</p>
            <MicTest
              onSuccess={() => {
                prep.micDone();
                onMicReady?.();
              }}
            />
            <div className="text-center">
              <button type="button" className={laterCls} onClick={() => later("micro")}>
                Plus tard
              </button>
            </div>
          </div>
        </Modal>
      )}
      {(sheet === "telephone" || sheet === "ville") && (
        <DriverSheet reason={sheet} driver={prep.driver} uid={prep.uid} onClose={close} onLater={() => later(sheet)} />
      )}
    </>
  );
}
