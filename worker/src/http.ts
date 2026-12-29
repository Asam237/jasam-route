import type { z } from "zod";

export type ErrorCode =
  | "unauthenticated" | "permission-denied" | "not-found" | "invalid-argument" | "failed-precondition"
  | "resource-exhausted" | "already-taken" | "conflict" | "internal";

const STATUS: Record<ErrorCode, number> = {
  unauthenticated: 401, "permission-denied": 403, "not-found": 404, "invalid-argument": 400, "failed-precondition": 409,
  "resource-exhausted": 429, "already-taken": 409, conflict: 409, internal: 500,
};

/** Erreur destinée à l'utilisateur : le message, en français, est affiché tel quel. */
export class ApiError extends Error {
  constructor(readonly code: ErrorCode, message: string, readonly details?: Record<string, unknown>) {
    super(message);
  }
}

export const denied = (message = "Accès refusé. Votre compte n'a pas les droits nécessaires.") => new ApiError("permission-denied", message);
export const missing = (message = "Élément introuvable.") => new ApiError("not-found", message);

const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

export const json = (body: unknown, status = 200) => Response.json(body, { status, headers: HEADERS });

export const errorResponse = (e: ApiError) =>
  json({ error: { code: e.code, message: e.message, ...(e.details ? { details: e.details } : {}) } }, STATUS[e.code]);

const MAX_JSON = 200_000;

export async function readBody<T extends z.ZodType>(req: Request, schema: T): Promise<z.infer<T>> {
  const text = await req.text();
  if (text.length > MAX_JSON) throw new ApiError("invalid-argument", "Données trop volumineuses.");
  let value: unknown;
  try {
    value = JSON.parse(text || "{}");
  } catch {
    throw new ApiError("invalid-argument", "Données illisibles.");
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ApiError("invalid-argument", "Données invalides.", { fields: parsed.error.issues.map((i) => i.path.join(".")) });
  return parsed.data;
}

export const errorName = (e: unknown): string => String((e as Error)?.name ?? "unknown");

/** Aucun identifiant ni donnée personnelle dans les journaux. */
export const logError = (message: string, detail: unknown) => console.warn(message, String((detail as Error)?.message ?? detail).slice(0, 200));
