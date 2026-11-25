/** Error categories exposed to users and logs (spec section 25). */
export const ERROR_CATEGORIES = [
  "authentication_required",
  "authorization_denied",
  "rate_limited",
  "provider_unavailable",
  "invalid_sync_cursor",
  "unsupported_recurrence",
  "conflict_detected",
  "resource_budget_exceeded",
  "unexpected_error",
] as const;

export type ErrorCategory = (typeof ERROR_CATEGORIES)[number];

export interface ApiError {
  error: {
    category: ErrorCategory | "not_found" | "invalid_request" | "instance_not_configured";
    message: string;
  };
}

export interface HealthResponse {
  status: "ok";
  version: string;
}

export const SYNC_DIRECTIONS = ["a_to_b", "b_to_a", "bidirectional"] as const;
export type SyncDirection = (typeof SYNC_DIRECTIONS)[number];

export type ProviderId = "microsoft" | "google";

export interface InstanceStatus {
  version: string;
  /** Whether the required deploy-time secrets are present and long enough. */
  secrets: { encryptionKey: boolean; adminPassword: boolean };
  signedIn: boolean;
}

export interface OAuthClientStatus {
  configured: boolean;
  /** "environment" values come from Cloudflare secrets and cannot be edited in the wizard. */
  source: "environment" | "wizard" | null;
  clientId: string | null;
  /** Microsoft only: tenant GUID when the app registration is single-tenant. */
  tenantId: string | null;
  redirectUri: string;
}

export type OAuthSetupStatus = Record<ProviderId, OAuthClientStatus>;

export interface ConnectionSummary {
  id: string;
  provider: ProviderId;
  displayName: string | null;
  email: string | null;
  access: "read" | "readwrite";
  status: "active" | "reauth_required";
  createdAt: string;
}

export interface CalendarSummary {
  provider: ProviderId;
  id: string;
  name: string;
  isPrimary: boolean;
  canWrite: boolean;
  timeZone?: string;
}
