const AUTHORITY_LABELS: Record<string, string> = {
  POLICE: "Police Nationale",
  GENDARMERIE: "Gendarmerie",
  POLICE_MUNI: "Police Municipale",
};

/**
 * Message volontairement sans nom ni téléphone : Telegram est un service tiers.
 * Les données personnelles restent dans l'app, accessibles après connexion.
 */
export function sosMessage(p: { ville: string; authority: string | null; hasGps: boolean }): string {
  const time = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Douala" }).format(new Date());
  const lines = [
    `🚨 *Nouveau SOS à ${p.ville}* (${time})`,
    p.authority ? `Contrôle : ${AUTHORITY_LABELS[p.authority] ?? p.authority}` : null,
    p.hasGps ? "📍 Position GPS disponible" : null,
    "",
    "Le premier avocat qui clique sur « Je prends » est assigné.",
  ];
  return lines.filter((l) => l !== null).join("\n");
}

export async function sendTelegram(token: string, chatId: string, text: string, button?: { text: string; url: string }): Promise<void> {
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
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
