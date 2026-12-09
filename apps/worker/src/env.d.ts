// Secrets and optional variables not declared in wrangler.jsonc (set with `wrangler secret put`
// or prompted by the Deploy to Cloudflare flow from .dev.vars.example).
declare global {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- declaration merging
  interface Env extends TraghettoSecrets {}
  namespace Cloudflare {
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- declaration merging
    interface Env extends TraghettoSecrets {}
  }
  interface TraghettoSecrets {
    /**
     * Optional Cloudflare Email Service binding (ADR 0014). Not in wrangler.jsonc: deploying it
     * needs Email Routing and a verified address, so self-hosters with a domain add it.
     */
    EMAIL?: SendEmail;
    /** Root secret for encryption at rest (ADR 0007). Required. */
    ENCRYPTION_KEY?: string;
    /** Identifier stored with ciphertexts. Defaults to "k1". */
    ENCRYPTION_KEY_ID?: string;
    /** Owner sign-in password (ADR 0006). Required. */
    ADMIN_PASSWORD?: string;
    /**
     * Canonical public URL, e.g. https://calendar.example.com. Defaults to the request origin.
     * Set it as a secret so deploys do not remove it.
     */
    PUBLIC_URL?: string;
    /** Optional overrides for the setup wizard values (ADR 0005). */
    MICROSOFT_CLIENT_ID?: string;
    MICROSOFT_CLIENT_SECRET?: string;
    /** Optional: tenant GUID for a single-tenant Entra app registration. */
    MICROSOFT_TENANT_ID?: string;
    GOOGLE_CLIENT_ID?: string;
    GOOGLE_CLIENT_SECRET?: string;
  }
}

export {};
