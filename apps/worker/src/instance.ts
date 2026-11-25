import type { OAuthClientCredentials, ProviderId } from "@calendarbridge/core";
import { createSecretBox, MIN_ROOT_SECRET_LENGTH, type SecretBox } from "@calendarbridge/security";

export const MIN_ADMIN_PASSWORD_LENGTH = 12;

export interface SecretsStatus {
  encryptionKey: boolean;
  adminPassword: boolean;
}

export function secretsStatus(env: Env): SecretsStatus {
  return {
    encryptionKey: (env.ENCRYPTION_KEY?.length ?? 0) >= MIN_ROOT_SECRET_LENGTH,
    adminPassword: (env.ADMIN_PASSWORD?.length ?? 0) >= MIN_ADMIN_PASSWORD_LENGTH,
  };
}

// Key derivation is the costliest crypto step; reuse it for the lifetime of the isolate.
let cachedBox: { root: string; keyId: string; box: Promise<SecretBox> } | null = null;

export function secretBox(env: Env): Promise<SecretBox> {
  if (!secretsStatus(env).encryptionKey) throw new Error("ENCRYPTION_KEY is not configured");
  const root = env.ENCRYPTION_KEY!;
  const keyId = env.ENCRYPTION_KEY_ID ?? "k1";
  if (cachedBox?.root !== root || cachedBox.keyId !== keyId) {
    cachedBox = { root, keyId, box: createSecretBox(root, keyId) };
  }
  return cachedBox.box;
}

const clientKey = (provider: ProviderId) => `oauth_client:${provider}`;

function envClient(env: Env, provider: ProviderId): OAuthClientCredentials | null {
  if (provider === "microsoft") {
    const { MICROSOFT_CLIENT_ID: id, MICROSOFT_CLIENT_SECRET: secret } = env;
    if (!id || !secret) return null;
    const tenantId = env.MICROSOFT_TENANT_ID;
    return { clientId: id, clientSecret: secret, ...(tenantId && { tenantId }) };
  }
  const { GOOGLE_CLIENT_ID: id, GOOGLE_CLIENT_SECRET: secret } = env;
  return id && secret ? { clientId: id, clientSecret: secret } : null;
}

export type ClientSource = "environment" | "wizard";

/** Resolves OAuth client credentials: environment secrets first, then wizard values in D1. */
export async function getOAuthClient(
  env: Env,
  provider: ProviderId,
): Promise<{ client: OAuthClientCredentials; source: ClientSource } | null> {
  const fromEnv = envClient(env, provider);
  if (fromEnv) return { client: fromEnv, source: "environment" };
  const row = await env.DB.prepare("SELECT value FROM instance_settings WHERE key = ?")
    .bind(clientKey(provider))
    .first<{ value: string }>();
  if (!row) return null;
  const box = await secretBox(env);
  const json = await box.decrypt(row.value, "oauth-client", clientKey(provider));
  return { client: JSON.parse(json) as OAuthClientCredentials, source: "wizard" };
}

export async function saveOAuthClient(
  env: Env,
  provider: ProviderId,
  client: OAuthClientCredentials,
  now: number,
): Promise<void> {
  const box = await secretBox(env);
  const sealed = await box.encrypt(JSON.stringify(client), "oauth-client", clientKey(provider));
  await env.DB.prepare(
    `INSERT INTO instance_settings (key, value, updated_at) VALUES (?1, ?2, ?3)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  )
    .bind(clientKey(provider), sealed, now)
    .run();
}

export async function deleteOAuthClient(env: Env, provider: ProviderId): Promise<void> {
  await env.DB.prepare("DELETE FROM instance_settings WHERE key = ?")
    .bind(clientKey(provider))
    .run();
}
