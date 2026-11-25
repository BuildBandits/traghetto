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
  error: { category: ErrorCategory | "not_found" | "invalid_request"; message: string };
}

export interface HealthResponse {
  status: "ok";
  version: string;
}

export const SYNC_DIRECTIONS = ["a_to_b", "b_to_a", "bidirectional"] as const;
export type SyncDirection = (typeof SYNC_DIRECTIONS)[number];
