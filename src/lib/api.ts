import { currentAccount, ensureAccount, setAccount } from "./account";

/** `unavailable` : serveur non joint ou en panne, à réessayer. Les autres codes viennent du serveur (worker/src/http.ts). */
export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export const errorCode = (e: unknown): string | undefined => (e as { code?: string } | null)?.code;

/** Le serveur n'a pas pu répondre : rien ne dit que la demande est refusée. */
export const isTransient = (e: unknown) => ["unavailable", "timeout", "internal"].includes(errorCode(e) ?? "");

export interface RequestOptions {
  json?: unknown;
  body?: Blob;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 20_000;

/** Réponse valide du serveur, sinon une `ApiError`. Crée le compte anonyme au besoin. */
export async function send(method: string, path: string, options: RequestOptions = {}): Promise<Response> {
  const { token } = await ensureAccount();
  const abort = new AbortController();
  let late = false;
  const timer = setTimeout(() => ((late = true), abort.abort()), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const cancel = () => abort.abort();
  options.signal?.addEventListener("abort", cancel);
  try {
    const res = await fetch(`/api/${path}`, {
      method,
      cache: "no-store",
      signal: abort.signal,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(options.json !== undefined ? { "Content-Type": "application/json" } : {}),
        ...options.headers,
      },
      body: options.json !== undefined ? JSON.stringify(options.json) : options.body,
    });
    if (res.ok) {
      // Lu en entier ici : une coupure pendant la lecture compte comme une panne de réseau.
      return new Response(await res.blob(), { status: res.status, headers: res.headers });
    }
    const error = ((await res.json().catch(() => null)) as { error?: { code?: string; message?: string; details?: Record<string, unknown> } } | null)?.error;
    if (!error?.code) throw new ApiError("unavailable", `HTTP ${res.status}`);
    // Compte supprimé ou session fermée ailleurs : le téléphone repart sans compte.
    if (error.code === "unauthenticated") await setAccount(null, token);
    throw new ApiError(error.code, error.message ?? "", error.details);
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(late ? "timeout" : "unavailable", late ? "timeout" : "network");
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", cancel);
  }
}

export async function request<T>(method: string, path: string, options?: RequestOptions): Promise<T> {
  return (await send(method, path, options)).json() as Promise<T>;
}

const RETRY_MS = 15_000;
const waiting = new Map<string, symbol>();

/**
 * Réessaie tant que le serveur n'est pas joint et que l'application reste ouverte.
 * Une demande plus récente de même clé remplace l'ancienne ; un changement de compte l'abandonne.
 */
export async function untilReachable<T>(key: string, op: () => Promise<T>): Promise<T | undefined> {
  const mine = Symbol(key);
  waiting.set(key, mine);
  const { uid } = await ensureAccount();
  for (;;) {
    try {
      return await op();
    } catch (e) {
      if (!isTransient(e)) throw e;
    }
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        globalThis.removeEventListener?.("online", done);
        resolve();
      };
      const timer = setTimeout(done, RETRY_MS);
      globalThis.addEventListener?.("online", done);
    });
    if (waiting.get(key) !== mine) return undefined;
    if (currentAccount()?.uid !== uid) throw new ApiError("permission-denied", "account changed");
  }
}
