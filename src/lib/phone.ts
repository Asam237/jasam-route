/** Format accepté par le serveur (worker/src/sos.ts) pour un numéro ajouté ou corrigé après le SOS : à changer des deux côtés. */
export const RULE_PHONE = /^\+?[0-9]{8,15}$/;

/** Normalise un numéro camerounais en format international (+237…). Null si la règle le refuserait. */
export function toIntl(raw: string | undefined | null): string | null {
  const n = normalize(raw);
  return n && RULE_PHONE.test(n) ? n : null;
}

function normalize(raw: string | undefined | null): string | null {
  if (!raw) return null;
  let d = raw.replace(/[^\d+]/g, "");
  if (d.startsWith("00")) d = "+" + d.slice(2);
  if (d.startsWith("+")) return d;
  if (d.startsWith("237") && d.length === 12) return "+" + d;
  if (d.length === 9) return "+237" + d;
  return d.length >= 8 ? d : null;
}

export function telHref(raw?: string | null): string | null {
  const n = toIntl(raw);
  return n ? `tel:${n}` : null;
}

export function waHref(raw?: string | null, text?: string): string | null {
  const n = toIntl(raw);
  if (!n) return null;
  const q = text ? `?text=${encodeURIComponent(text)}` : "";
  return `https://wa.me/${n.replace("+", "")}${q}`;
}

export function formatPhone(raw?: string | null): string {
  const n = toIntl(raw);
  if (!n) return raw ?? "";
  const m = n.match(/^\+237(\d)(\d{2})(\d{2})(\d{2})(\d{2})$/);
  return m ? `+237 ${m[1]} ${m[2]} ${m[3]} ${m[4]} ${m[5]}` : n;
}

export function isValidPhone(raw: string): boolean {
  return raw.trim() === "" || toIntl(raw) !== null;
}
