/**
 * Web Crypto helpers shared by the Worker. No secrets are logged or returned in errors.
 * See ADR 0007 for the encryption format.
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64UrlDecode(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

/** Cryptographically random URL-safe token. 32 bytes = 256 bits by default. */
export function randomToken(bytes = 32): string {
  return base64UrlEncode(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function sha256(value: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}

export async function sha256Hex(value: string): Promise<string> {
  return Array.from(await sha256(value), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time comparison for equal-length byte arrays. */
export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

/** Compares two strings in constant time by hashing both first (hides length too). */
export async function secretEquals(given: string, expected: string): Promise<boolean> {
  return timingSafeEqual(await sha256(given), await sha256(expected));
}

/** PKCE S256 challenge for a verifier (RFC 7636). */
export async function pkceChallenge(verifier: string): Promise<string> {
  return base64UrlEncode(await sha256(verifier));
}

export async function createPkcePair(): Promise<{ verifier: string; challenge: string }> {
  const verifier = randomToken(32);
  return { verifier, challenge: await pkceChallenge(verifier) };
}

export type EncryptionPurpose = "oauth-token" | "oauth-client" | "mfa" | "mail" | "ics-url";

export const MIN_ROOT_SECRET_LENGTH = 32;

export interface SecretBox {
  encrypt(plaintext: string, purpose: EncryptionPurpose, aad: string): Promise<string>;
  decrypt(sealed: string, purpose: EncryptionPurpose, aad: string): Promise<string>;
}

/**
 * AES-256-GCM with per-purpose keys derived by HKDF-SHA-256 from the root secret.
 * Sealed format: v1.<keyId>.<nonce>.<ciphertext> (base64url).
 */
export async function createSecretBox(rootSecret: string, keyId: string): Promise<SecretBox> {
  if (rootSecret.length < MIN_ROOT_SECRET_LENGTH) {
    throw new Error(`Encryption key must be at least ${MIN_ROOT_SECRET_LENGTH} characters`);
  }
  if (!/^[A-Za-z0-9_-]+$/.test(keyId)) throw new Error("Invalid encryption key id");

  const root = await crypto.subtle.importKey("raw", encoder.encode(rootSecret), "HKDF", false, [
    "deriveKey",
  ]);
  const keys = new Map<EncryptionPurpose, Promise<CryptoKey>>();
  const keyFor = (purpose: EncryptionPurpose) => {
    let key = keys.get(purpose);
    if (!key) {
      key = crypto.subtle.deriveKey(
        {
          name: "HKDF",
          hash: "SHA-256",
          // Old project name (CalendarBridge): changing the salt makes stored secrets unreadable.
          salt: encoder.encode("calendarbridge/v1"),
          info: encoder.encode(purpose),
        },
        root,
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"],
      );
      keys.set(purpose, key);
    }
    return key;
  };

  return {
    async encrypt(plaintext, purpose, aad) {
      const nonce = crypto.getRandomValues(new Uint8Array(12));
      const ciphertext = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv: nonce, additionalData: encoder.encode(aad) },
        await keyFor(purpose),
        encoder.encode(plaintext),
      );
      return `v1.${keyId}.${base64UrlEncode(nonce)}.${base64UrlEncode(new Uint8Array(ciphertext))}`;
    },

    async decrypt(sealed, purpose, aad) {
      const parts = sealed.split(".");
      if (parts.length !== 4 || parts[0] !== "v1") throw new Error("Unsupported sealed format");
      if (parts[1] !== keyId) throw new Error("Sealed with an unknown encryption key id");
      const plaintext = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: base64UrlDecode(parts[2]!), additionalData: encoder.encode(aad) },
        await keyFor(purpose),
        base64UrlDecode(parts[3]!),
      );
      return decoder.decode(plaintext);
    },
  };
}

/**
 * Decodes a JWT payload without verifying its signature. Only for ID tokens received directly
 * from the provider's token endpoint over TLS with client authentication (OpenID Connect Core
 * 3.1.3.7, item 6); the caller must still validate iss, aud, exp and nonce.
 */
export function decodeJwtPayload(jwt: string): Record<string, unknown> {
  const parts = jwt.split(".");
  if (parts.length !== 3) throw new Error("Malformed JWT");
  const payload: unknown = JSON.parse(new TextDecoder().decode(base64UrlDecode(parts[1]!)));
  if (typeof payload !== "object" || payload === null) throw new Error("Malformed JWT payload");
  return payload as Record<string, unknown>;
}
export * from "./totp";
