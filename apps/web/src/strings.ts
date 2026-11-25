// UI strings kept in one place for future localization.
export const strings = {
  appName: "CalendarBridge",
  loading: "Loading…",
  nav: {
    overview: "Overview",
    accounts: "Accounts",
    profiles: "Sync Profiles",
    activity: "Activity",
    conflicts: "Conflicts",
    settings: "Settings",
  },
  theme: { label: "Theme", system: "System", light: "Light", dark: "Dark" },
  signOut: "Sign out",
  notImplemented: "Not implemented yet. Synchronization arrives in a later milestone.",
  overviewIntro:
    "Start in Accounts: set up Microsoft 365 and Google once, then connect both accounts.",
  apiStatus: "API status",
  apiChecking: "Checking…",
  apiUnreachable: "The CalendarBridge API is unreachable.",
  signIn: {
    password: "Password",
    submit: "Sign in",
    failed: "Sign-in failed. Check the password.",
    locked: "Too many failed attempts. Wait 15 minutes and try again.",
  },
  setup: {
    secretsTitle: "Finish the deployment",
    secretsIntro: "This installation is missing required secrets:",
    secretHelp: {
      ENCRYPTION_KEY:
        "at least 32 random characters, used to encrypt stored credentials. Generate one with `openssl rand -base64 32`.",
      ADMIN_PASSWORD: "the password you will use to sign in (at least 12 characters).",
    },
    secretsHow:
      "Add them in the Cloudflare dashboard (Workers → calendarbridge → Settings → Variables and Secrets, type Secret) or with Wrangler:",
    copy: "Copy",
    copied: "Copied",
    save: "Save",
    keepSecret: "Leave empty to keep the saved secret",
    publicUrls: {
      home: "Home page",
      privacy: "Privacy policy",
      terms: "Terms of service",
      domain: "Authorized domain",
    },
    cancel: "Cancel",
    change: "Change app registration",
    invalidFormat:
      "The client ID or secret does not have the expected format. Check that you copied the right values.",
    saveFailed: "Saving failed. Try again.",
    configuredWith: (clientId: string, source: string | null, tenantId: string | null) =>
      `App registration: ${clientId}${tenantId ? ` (tenant ${tenantId})` : ""}${source === "environment" ? " (from environment secrets)" : ""}`,
  },
  accounts: {
    loadFailed: "Could not load accounts.",
    allowWrite:
      "Allow CalendarBridge to create and change events in this account. Leave unticked if this account is only a source.",
    connect: (provider: string) => `Connect ${provider}`,
    connectFailed: "Could not start the sign-in. Try again.",
    connected: (provider: string) => `${provider} account connected.`,
    connectedTitle: "Connected accounts",
    none: "No accounts connected yet.",
    readOnly: "read-only",
    readWrite: "read and write",
    primary: "primary",
    reauthBadge: "sign-in expired: connect again",
    reauth: "Access to this account has expired or was revoked. Connect it again.",
    showCalendars: "Show calendars",
    calendarsFailed: "Could not load calendars. Try again later.",
    disconnect: "Disconnect",
    oauthErrors: {
      authorization_denied: "Sign-in was cancelled or permission was denied.",
      missing_permissions:
        "Calendar permissions were not granted. Connect again and allow all requested permissions.",
      invalid_state: "The sign-in link expired or was already used. Start again.",
      authentication_required: "Your CalendarBridge session ended. Sign in and start again.",
      instance_not_configured: "This provider is not set up yet.",
      default: "Connecting the account failed. Try again.",
    },
  },
} as const;
