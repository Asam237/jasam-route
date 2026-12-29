const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");

export const sha256 = async (data: string | ArrayBuffer) =>
  hex(await crypto.subtle.digest("SHA-256", typeof data === "string" ? new TextEncoder().encode(data) : data));

export const randomHex = (bytes: number) => hex(crypto.getRandomValues(new Uint8Array(bytes)));

/** Compare des empreintes : la durée ne dépend pas du contenu reçu. */
export async function sameSecret(received: string | null, expected: string | undefined): Promise<boolean> {
  if (!received || !expected) return false;
  return (await sha256(received)) === (await sha256(expected));
}

/** Sans caractères ambigus (0/O, 1/I/L) : 30 signes. */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
export function randomCode(length = 8): string {
  let code = "";
  while (code.length < length) {
    for (const b of crypto.getRandomValues(new Uint8Array(length * 2))) {
      // 240 est un multiple de 30 : tous les signes ont la même probabilité.
      if (b < 240 && code.length < length) code += ALPHABET[b % 30];
    }
  }
  return code;
}
