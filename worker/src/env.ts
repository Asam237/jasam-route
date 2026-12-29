import type { Hub } from "./hub";

export interface Env {
  DB: D1Database;
  /** Absent : l'audio est gardé dans D1. */
  AUDIO?: R2Bucket;
  HUB: DurableObjectNamespace<Hub>;
  ASSETS: Fetcher;
  APP_URL: string;
  ADMIN_TELEGRAM_IDS: string;
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_WEBHOOK_SECRET: string;
  /** Essais seulement : remplace https://api.telegram.org. */
  TELEGRAM_API?: string;
}

export type Role = "driver" | "lawyer" | "admin";

export interface User {
  uid: string;
  telegramId: string | null;
  name: string | null;
  role: Role;
  /** false : compte anonyme connu du seul téléphone, pas encore écrit en base. */
  registered: boolean;
  tokenHash: string;
}

export interface Ctx {
  env: Env;
  db: D1Database;
  req: Request;
  url: URL;
  user: User;
  params: string[];
  now: number;
  /** Travail poursuivi après la réponse. */
  later(work: Promise<unknown>): void;
  /** Prévient les écrans ouverts : ils relisent leurs données, aucune donnée ne passe par ce canal. */
  publish(...topics: (string | null | undefined | false)[]): void;
}

export const adminIds = (env: Env) => (env.ADMIN_TELEGRAM_IDS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
