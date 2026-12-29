import type { AlertScope, City } from "./audience";

const AUTHORITY_LABELS = new Map<unknown, string>([
  ["POLICE", "Police Nationale"],
  ["GENDARMERIE", "Gendarmerie"],
  ["POLICE_MUNI", "Police Municipale"],
]);

/**
 * Message volontairement limité à la ville ou à la portée, à l'heure et au type d'agent : Telegram est
 * un service tiers. Il est envoyé en Markdown : aucun texte venu du téléphone n'y est recopié, la ville
 * sort de la liste officielle et un type d'agent inconnu est omis.
 */
export function sosMessage(p: { city: City | null; scope: AlertScope; authority: unknown; at: Date }): string {
  const time = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Douala" }).format(p.at);
  let title = "Nouveau SOS, ville non précisée (alerte nationale)";
  if (p.city) title = p.scope === "city" ? `Nouveau SOS à ${p.city}` : `Nouveau SOS à ${p.city}, aucun avocat joint sur place (alerte nationale)`;
  const authority = AUTHORITY_LABELS.get(p.authority);
  const lines = [
    `🚨 *${title}* (${time})`,
    authority ? `Contrôle : ${authority}` : null,
    "",
    "Le premier avocat qui clique sur « Je prends » est assigné.",
  ];
  return lines.filter((l) => l !== null).join("\n");
}

export async function sendTelegram(token: string, chatId: string, text: string, button?: { text: string; url: string }, api = "https://api.telegram.org"): Promise<void> {
  const res = await fetch(`${api}/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: "Markdown",
      disable_web_page_preview: true,
      ...(button ? { reply_markup: { inline_keyboard: [[button]] } } : {}),
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Telegram ${res.status}: ${body.slice(0, 200)}`);
  }
}
