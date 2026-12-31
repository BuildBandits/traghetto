/** Error categories exposed to users and logs. */
export const ERROR_CATEGORIES = [
  "authentication_required",
  "authorization_denied",
  "rate_limited",
  "provider_unavailable",
  "invalid_sync_cursor",
  "feed_unavailable",
  "feed_invalid",
  "unsupported_recurrence",
  "conflict_detected",
  "resource_budget_exceeded",
  "unexpected_error",
] as const;

export type ErrorCategory = (typeof ERROR_CATEGORIES)[number];

export interface ApiError {
  error: {
    category:
      | ErrorCategory
      | "not_found"
      | "invalid_request"
      | "instance_not_configured"
      | "reauthentication_required";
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
/** Where events come from: an account, or a published calendar link (read-only). */
export type SourceId = ProviderId | "ics";

export interface InstanceStatus {
  version: string;
  /** Whether the required deploy-time secrets are present and long enough. */
  secrets: { encryptionKey: boolean; adminPassword: boolean };
  signedIn: boolean;
  /** Signed in with the password but no second factor exists yet: set one up first. */
  enrollmentRequired: boolean;
  /** False when the owner turned ADMIN_PASSWORD sign-in off (passkeys only). */
  passwordSignIn: boolean;
}

/** 200 body of a password sign-in that still needs a second factor; 204 means signed in. */
export interface LoginResponse {
  secondFactor: ("totp" | "passkey" | "recovery_code")[];
}

/** The signed-in user's sign-in methods (ADR 0011). */
export interface SignInMethods {
  totp: boolean;
  recoveryCodesLeft: number;
  /** Whether the session is young enough to change sign-in methods. */
  recentSignIn: boolean;
  passkeys: { id: string; name: string; createdAt: string; lastUsedAt: string | null }[];
  /** ADMIN_PASSWORD sign-in on or off; null for users other than the owner. */
  password: boolean | null;
}

export type UserRole = "owner" | "member";

export interface Me {
  userId: string;
  displayName: string | null;
  role: UserRole;
}

/** Settings → People (owner only). */
export interface PeopleSummary {
  users: { id: string; displayName: string | null; role: UserRole; createdAt: string }[];
  invitations: { id: string; name: string | null; createdAt: string; expiresAt: string }[];
}

/** Returned once when an invitation is created: the link carries the only copy of the token. */
export interface InvitationCreated {
  link: string;
  expiresAt: string;
}

/** A signed-in browser or device (Settings → Sessions). */
export interface SessionSummary {
  /** Short public id of the session; never the token or its full hash. */
  id: string;
  current: boolean;
  userAgent: string | null;
  ip: string | null;
  country: string | null;
  city: string | null;
  createdAt: string;
  lastSeenAt: string;
}

/** "Edge on Windows" style summary of a User-Agent header, for display only. */
export function describeUserAgent(ua: string | null): { browser: string; os: string } {
  const s = ua ?? "";
  const browser = /Edg\//.test(s)
    ? "Edge"
    : /OPR\/|Opera/.test(s)
      ? "Opera"
      : /Firefox\/|FxiOS/.test(s)
        ? "Firefox"
        : /CriOS|Chrome\//.test(s)
          ? "Chrome"
          : /Safari\//.test(s)
            ? "Safari"
            : "";
  const os = /iPhone|iPad|iPod/.test(s)
    ? "iOS"
    : /Android/.test(s)
      ? "Android"
      : /Windows/.test(s)
        ? "Windows"
        : /Mac OS X|Macintosh/.test(s)
          ? "macOS"
          : /CrOS/.test(s)
            ? "ChromeOS"
            : /Linux/.test(s)
              ? "Linux"
              : "";
  return { browser, os };
}

/** Recovery codes are issued with the first second factor; null when some already exist. */
export interface PasskeyCreated {
  recoveryCodes: string[] | null;
}

/** Shown once, right after enabling the authenticator app or regenerating codes. */
export interface RecoveryCodes {
  recoveryCodes: string[];
}

export interface TotpEnrollment {
  secret: string;
  uri: string;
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
  provider: SourceId;
  displayName: string | null;
  email: string | null;
  access: "read" | "readwrite";
  status: "active" | "reauth_required";
  createdAt: string;
}

export interface CalendarSummary {
  provider: SourceId;
  id: string;
  name: string;
  isPrimary: boolean;
  canWrite: boolean;
  timeZone?: string;
}

/** Copy options as stored per profile (mirrors CopyOptions in core). */
/** Sync interval choices in minutes: 5 minutes to 1 day. Default 30. */
export const SYNC_INTERVAL_PRESETS = [5, 10, 15, 30, 60, 120, 240, 480, 720, 1440] as const;
export const DEFAULT_SYNC_INTERVAL = 30;

export interface ProfileOptions {
  copyDescription: boolean;
  copyLocation: boolean;
  privateEvents: "busy_placeholder" | "copy_subject" | "skip";
  privatePlaceholder: string;
  /** Google birthdays: Google marks them private, so they have their own option. */
  birthdays: "skip" | "busy_placeholder" | "copy_subject";
  skipDeclined: boolean;
  skipFree: boolean;
  skipAllDay: boolean;
  subjectPrefix: string;
  subjectSuffix: string;
  propagateDeletes: boolean;
  recurrence: "series" | "occurrences";
  /** Copies written on side A (source) or B (destination) are marked private. */
  privateCopiesA: boolean;
  privateCopiesB: boolean;
}

export interface ProfileSide {
  connectionId: string;
  provider: SourceId;
  calendarId: string;
  calendarName: string;
}

export interface SyncProfileSummary {
  id: string;
  name: string;
  direction: "a_to_b" | "b_to_a" | "bidirectional";
  source: ProfileSide;
  destination: ProfileSide;
  windowPastDays: number;
  windowFutureDays: number;
  intervalMinutes: number;
  options: ProfileOptions;
  enabled: boolean;
  previewedAt: string | null;
  lastRunAt: string | null;
  lastSuccessAt: string | null;
  nextRunAt: string | null;
  health: "unknown" | "healthy" | "degraded" | "reauth_required" | "paused";
  healthReason: string | null;
  /** The run in progress, live from the job table; null when idle. */
  activeRun: { status: "queued" | "running"; since: string } | null;
  /** Duration of the last finished run, for "usually ~N s". */
  typicalSeconds: number | null;
  /** Set while the profile's copies are being removed before deleting it. */
  removing: { remaining: number } | null;
}

export interface SyncPreview {
  window: { timeMin: string; timeMax: string };
  creates: number;
  updates: number;
  removals: number;
  /** Copies whose source is gone from the window; checked individually during a real run. */
  toVerify: number;
  unchanged: number;
  skipped: Record<string, number>;
  /** Up to 50 events that would be created, in start order. */
  sample: { subject: string; start: string; allDay: boolean }[];
  /** True if applying now would trip the bulk-delete guard. */
  bulkDeleteGuard: boolean;
  /** Series mode (ADR 0010): series copies to create or update. */
  series?: { create: number; update: number };
}

export interface SyncRunSummary {
  id: string;
  profileId: string;
  profileName: string;
  trigger: "schedule" | "manual" | "continuation";
  startedAt: string;
  finishedAt: string | null;
  outcome: "succeeded" | "partial" | "failed" | "paused" | null;
  created: number;
  updated: number;
  deleted: number;
  skipped: number;
  providerCalls: number;
  errorCategory: string | null;
  errorMessage: string | null;
}

/** Runs of one UTC day, for the Activity summary. */
export interface SyncRunDay {
  /** YYYY-MM-DD (UTC). */
  day: string;
  runs: number;
  /** Finished, or continuing in a next step. */
  ok: number;
  failed: number;
  paused: number;
  created: number;
  updated: number;
  deleted: number;
}

export interface SyncJobMessage {
  profileId: string;
  trigger: "schedule" | "manual" | "continuation";
}

export type ReportFrequency = "daily" | "weekly";

/** One calendar included in the e-mail report. */
export interface ReportCalendar {
  connectionId: string;
  calendarId: string;
  name: string;
}

/** GET /api/v1/report. `status` "off" when the user has no report row. */
export interface ReportSettings {
  status: "off" | "pending" | "active" | "suspended";
  frequency: ReportFrequency;
  /** ISO weekday 1–7, weekly only. */
  weekday: number | null;
  hour: number;
  language: "en" | "it";
  address: string | null;
  calendars: ReportCalendar[];
  /** Google birthdays appear in the report, with their title. */
  includeBirthdays: boolean;
  suspendedReason: string | null;
  /** False until the owner configured and tested a send channel. */
  channelReady: boolean;
  /** True once the owner saved a send channel, tested or not. */
  channelConfigured: boolean;
  /** Last report sent (scheduled or "send now"), epoch ms. */
  lastSentAt: number | null;
  /** When the next scheduled report goes out (active reports with a time zone), epoch ms. */
  nextAt: number | null;
}

/** GET /api/v1/mail-channel (owner). The SMTP password is never returned. */
export interface MailChannelStatus {
  /** True when the Worker has the optional `send_email` binding named EMAIL. */
  cloudflareAvailable: boolean;
  kind: "cloudflare" | "smtp" | null;
  from: string | null;
  ready: boolean;
  smtp: {
    host: string;
    port: number;
    tls: "implicit" | "starttls";
    user: string;
    passwordSet: boolean;
  } | null;
}

export interface ReportJobMessage {
  kind: "report";
  userId: string;
  /** Local date (YYYY-MM-DD) of the period being sent. */
  period: string;
}

/** Everything the queue carries. Sync messages have no `kind` (older messages in flight). */
export type QueueMessage = SyncJobMessage | ReportJobMessage;

export const ACTIVITY_RETENTION_DAYS = [7, 30, 90] as const;

export interface UserSettings {
  /** IANA time zone, e.g. Europe/Rome. Null until set. */
  timeZone: string | null;
  /** How long sync runs and conflicts are kept. */
  activityRetentionDays: (typeof ACTIVITY_RETENTION_DAYS)[number];
}

/** Everything a user configured, without secrets or tokens (Settings → Your data). */
export interface DataExport {
  exportedAt: string;
  version: string;
  settings: UserSettings;
  connections: {
    provider: SourceId;
    email: string | null;
    displayName: string | null;
    access: string;
  }[];
  profiles: unknown[];
  /** The e-mail report setup; never the confirmation code, attempts or expiry. */
  emailReport: {
    status: "pending" | "active" | "suspended";
    frequency: ReportFrequency;
    weekday: number | null;
    hour: number;
    language: "en" | "it";
    address: string;
    calendars: ReportCalendar[];
    includeBirthdays: boolean;
  } | null;
}

/** A Traghetto copy and a pre-existing destination event that look identical. */
export interface DuplicatePair {
  sourceEventId: string;
  copyId: string;
  existingId: string;
  subject: string;
  start: string;
  allDay: boolean;
  /** The existing event is an occurrence of a recurring series in the destination. */
  existingRecurring: boolean;
}

export interface DuplicateScan {
  pairs: DuplicatePair[];
  /** Copies with no matching pre-existing event. */
  unmatchedCopies: number;
}

/** Preview of a two-way profile (ADR 0009). */
export interface TwoWayPreview {
  createOnA: number;
  createOnB: number;
  updates: number;
  conflicts: number;
  toVerify: number;
  unchanged: number;
  sampleOnA: { subject: string; start: string; allDay: boolean }[];
  sampleOnB: { subject: string; start: string; allDay: boolean }[];
  /**
   * Series mode only: recurring series to create on the other side and to update; `unchecked`
   * series did not fit the preview's call budget and are checked during the sync.
   */
  series?: { create: number; update: number; unchecked: number };
}

/** One page of conflicts, newest first, and how many there are in all. */
export interface ConflictPage {
  items: ConflictSummary[];
  total: number;
}

/** A same-field conflict resolved by the two-way engine (ADR 0009). */
export interface ConflictSummary {
  id: string;
  profileName: string;
  /** Opaque key of the event pair, to group conflicts of the same event. */
  eventKey: string;
  field: "subject" | "start" | "end" | "free" | "location" | "rule" | "cancelled";
  /** Values as stored: strings, booleans, or time keys "d:YYYY-MM-DD" / "t:<epoch ms>". */
  originValue: unknown;
  otherValue: unknown;
  resolution: "origin_wins" | "pending";
  createdAt: string;
}
