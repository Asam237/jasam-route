import type { Env } from "./env";

/** D1 limite une ligne à 2 Mo ; un segment de 30 s en pèse environ 0,1. */
export const maxAudioBytes = (env: Env) => (env.AUDIO ? 5_000_000 : 1_900_000);

/** Réécrire le même segment est sans effet : le chemin contient l'empreinte du contenu. */
export async function putAudio(env: Env, path: string, data: ArrayBuffer, mime: string): Promise<void> {
  if (env.AUDIO) await env.AUDIO.put(path, data, { httpMetadata: { contentType: mime } });
  else await env.DB.prepare("INSERT OR IGNORE INTO audio_blobs (path, data) VALUES (?, ?)").bind(path, data).run();
}

export async function getAudio(env: Env, path: string): Promise<BodyInit | null> {
  const file = await env.AUDIO?.get(path);
  if (file) return file.body;
  // Aussi quand R2 est relié : l'audio reçu avant son ajout reste dans D1.
  const row = await env.DB.prepare("SELECT data FROM audio_blobs WHERE path = ?").bind(path).first<{ data: number[] }>();
  return row ? new Uint8Array(row.data) : null;
}
