/** English UI strings: the source of truth. Every other language must have the same shape. */
export const en = {
  appName: "Traghetto",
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
  account: {
    owner: "Owner",
    member: "Member",
    preferences: "Theme and language",
    language: "Language",
    menu: "Menu",
  },
  notImplemented: "Not implemented yet. Synchronization arrives in a later milestone.",
  overviewIntro:
    "Start in Accounts: set up Microsoft 365 and Google once, then connect both accounts.",
  apiStatus: "API status",
  apiChecking: "Checking…",
  apiUnreachable: "The Traghetto API is unreachable.",
  signIn: {
    title: "Sign in",
    password: "Password",
    submit: "Sign in",
    failed: "Sign-in failed. Check the password.",
    locked: "Too many failed attempts. Wait 15 minutes and try again.",
    code: "Code",
    codeHelp: "From your authenticator app, or one of your recovery codes.",
    codeFailed: "Wrong or already used code.",
    passkey: "Sign in with a passkey",
    passkeyInstead: "Use a passkey instead",
    passkeyFailed: "The passkey was not accepted, or the request was cancelled.",
    or: "or",
    recoveryHelp: "One of your recovery codes.",
    noPasskeySupport: "This browser does not support passkeys. Use one that does.",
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
      "Add them in the Cloudflare dashboard (Workers → traghetto → Settings → Variables and Secrets, type Secret) or with Wrangler:",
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
    askOwner: (provider: string) =>
      `${provider} is not set up on this installation yet. Ask the owner to set it up, then connect your account here.`,
    loadFailed: "Could not load accounts.",
    connectHint:
      "Connects with permission to read and change events. You can make the account read-only afterwards.",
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
    hideCalendars: "Hide calendars",
    calendarsFailed: "Could not load calendars. Try again later.",
    disconnect: "Disconnect",
    madeReadOnly: "Now read-only. Profiles that write to this account are paused.",
    changeFailed: "Could not change the access. Try again.",
    accessLabel: "Access",
    madeWritable: "Now read and write. Start the paused profiles from Profiles.",
    readOnlyHint:
      "Only a source: profiles that write here stay paused. Switching back may ask you to sign in to the account again.",
    oauthErrors: {
      authorization_denied: "Sign-in was cancelled or permission was denied.",
      missing_permissions:
        "Calendar permissions were not granted. Connect again and allow all requested permissions.",
      invalid_state: "The sign-in link expired or was already used. Start again.",
      authentication_required: "Your Traghetto session ended. Sign in and start again.",
      instance_not_configured: "This provider is not set up yet.",
      default: "Connecting the account failed. Try again.",
    },
  },
  overview: {
    loadFailed: "Could not load the overview.",
    welcomeTitle: "Welcome to Traghetto",
    goToAccounts: "Set up accounts",
    open: "Open",
    attention: {
      needs_preview: (name: string) => `“${name}” needs a preview before it can start.`,
      confirm_deletes: (name: string) =>
        `“${name}” stopped before deleting many copies: confirm or pause it.`,
      reconnect: (name: string) => `“${name}” is waiting for an account to be reconnected.`,
      problem: (name: string) => `“${name}” had a problem in its last run.`,
      stale: (name: string) => `“${name}” has not run for a while.`,
    },
    reconnect: (account: string) => `Reconnect ${account}: access expired or was revoked.`,
    statProfiles: "Sync profiles",
    statProfilesDetail: (running: number, other: number) =>
      `${running} in sync · ${other} need attention or paused`,
    statAccounts: "Accounts",
    statAccountsOk: "All connected",
    statAccountsReconnect: (n: number) => `${n} to reconnect`,
    statDay: "Last 24 hours",
    statDayDetail: (failures: number) => `changes copied · ${failures} failed runs`,
    allProfiles: "All profiles",
    recentActivity: "Recent activity",
    allActivity: "All activity",
    lastRun: (when: string) => `last run ${when}`,
    changes: (c: number, u: number, d: number) =>
      c + u + d === 0 ? "No changes" : `${c} created · ${u} updated · ${d} deleted`,
    state: {
      needs_preview: "Preview needed",
      confirm_deletes: "Confirm deletions",
      reconnect: "Reconnect account",
      problem: "Problem",
      stale: "Not running",
      paused: "Paused",
      in_sync: "In sync",
    },
  },
  profiles: {
    loadFailed: "Could not load sync profiles.",
    none: "No sync profiles yet.",
    create: "New sync profile",
    defaultName: "Work to family",
    name: "Name",
    source: "Copy from",
    sourceAccount: "Source account",
    sourceCalendar: "Source calendar",
    destination: "Copy to",
    destinationAccount: "Destination account",
    destinationCalendar: "Destination calendar",
    chooseCalendar: "Choose a calendar",
    pickCalendars: "Choose both calendars.",
    needAccounts:
      "The destination must be an account of the other provider connected with write access. Connect it in Accounts first.",
    providerName: { microsoft: "Microsoft 365", google: "Google" },
    pastDays: "Days in the past (0–365)",
    futureDays: "Days ahead (1–365)",
    privateEvents: "Private events",
    privateBusy: 'Show as "Busy"',
    privateSkip: "Do not copy",
    privateCopy: "Copy the subject",
    privateCopiesOn: (calendar: string) => `Mark copies in "${calendar}" as private`,
    privateCopiesNote:
      "People who can see a calendar marked this way, such as a manager, see only the time of the copies.",
    privateCopiesTwoWayNote:
      "In a two-way profile, turning it off later leaves existing copies private.",
    prefix: "Subject prefix (optional)",
    skipDeclined: "Skip meetings I declined",
    copyLocation: "Copy the location",
    occurrencesNote:
      "Copies contain the subject and times only, without attendees, descriptions or meeting links. Traghetto only changes or deletes copies it created.",
    save: "Create profile",
    createFailed: "Could not create the profile.",
    actionFailed: "The action failed. Try again.",
    windowLabel: (past: number, future: number) =>
      `Window: ${past} days back, ${future} days ahead`,
    every: (minutes: number) =>
      minutes < 60
        ? `every ${minutes} minutes`
        : minutes === 60
          ? "every hour"
          : minutes === 1440
            ? "once a day"
            : `every ${minutes / 60} hours`,
    disabled: "Not active",
    health: {
      unknown: "Active",
      healthy: "Active · healthy",
      degraded: "Active · problems",
      reauth_required: "Reconnect an account",
      paused: "Paused",
    },
    bulkDelete:
      "The last run would delete many copies at once, so it stopped. Confirm only if you expect this (for example, you cleared or shortened the source calendar).",
    confirmDeletes: "Delete these copies",
    problem: (reason: string) => `Last run problem: ${reason}`,
    stale: (minutes: number) =>
      `No synchronization has run for ${minutes} minutes. If this persists, check Activity and the Cloudflare logs.`,
    lastRun: "Last run",
    lastSuccess: "Last complete run",
    preview: "Preview",
    runNow: "Run now",
    runAll: (n: number) => `Run all (${n})`,
    running: "Running…",
    queued: "Queued…",
    runProgress: (status: "queued" | "running", seconds: number, typical: number | null) =>
      `${status === "queued" ? "Waiting to start" : "Running"} · ${seconds} s` +
      (typical ? ` (usually about ${typical} s)` : ""),
    runFinished: "Run finished.",
    runStalled: "The run has not started yet. Try Run now again in a moment.",
    pause: "Pause",
    enable: "Start synchronizing",
    noWritableAccount:
      "No connected account allows writing, so no profile can copy events. In Accounts, switch at least one account to read and write.",
    readOnlyBlocked:
      "Paused: an account this profile writes to is read-only. Switch it to read and write in Accounts to start it.",
    delete: "Delete profile",
    previewFirst:
      "Show the preview once before starting. Deleting a profile keeps existing copies.",
    previewSummary: (c: number, u: number, r: number, same: number) =>
      `Would create ${c}, update ${u}, remove ${r}; ${same} already up to date.`,
    toVerify: (n: number) =>
      `${n} copies have no source in the window and will be checked one by one.`,
    skipped: "Skipped",
    skipReasons: {
      cancelled: "cancelled",
      declined: "declined",
      free: "free",
      all_day: "all-day",
      private: "private",
      series_master: "series",
      copy: "copies made by Traghetto",
    },
    previewBulk: "Applying now would delete many copies and will ask for confirmation.",
    findDuplicates: "Find duplicates",
    findDuplicatesHelp:
      "For calendars that already contain copies made by another tool. Matches the same subject and times; nothing changes until you confirm.",
    tools: "Tools",
    findDuplicatesButton: "Scan",
    deleteHelp: "Stops the profile for good. The copies it made stay, or you can remove them too.",
    deleteButton: "Delete",
    moreInfo: "More information",
    wizardSteps: "Steps",
    wizard: ["Calendars", "What to copy", "Privacy", "Schedule", "Create"],
    back: "Back",
    next: (step: string) => `Next: ${step}`,
    wizardAfter: "After creating it, show the preview once, then start synchronizing.",
    deleteKeepsCopies: "Copies already made stay in the destination calendar.",
    deleteTitle: "Delete this profile?",
    deleteCopies: (n: number | null) =>
      n === null
        ? "Also remove the copies this profile made"
        : `Also remove the copies this profile made (${n})`,
    deleteCopiesHelp:
      "Only events Traghetto created and still marked as copies are deleted, also outside the window; originals are never touched. Large calendars take a few minutes.",
    deleteCopiesReadOnly:
      "Not available: an account this profile writes to is read-only. Switch it to read and write in Accounts first.",
    deleteWithCopies: "Delete profile and copies",
    removingBadge: "Removing",
    removingLeft: (n: number) =>
      `Removing the copies in the background: ${n} left. The profile disappears when it is done.`,
    removingFailed: (reason: string) => `Removal stopped (${reason}); it retries in 30 minutes.`,
    removeNow: "Delete now, keep what is left",
    removeNowHelp: "Copies not removed yet stay in the calendar.",
    stepPreviewTitle: "Step 1 of 2: show the preview",
    stepPreviewText:
      "The preview shows what will be created, changed or removed before anything is written. Then start the profile.",
    startHint:
      "Show the preview first. Start becomes available after you have seen what will change.",
    recurrence: "Recurring events",
    recurrenceSeries: "Copy as series",
    recurrenceOccurrences: "Copy each occurrence",
    seriesSummary: (create: number, update: number) =>
      `Recurring series: ${create} to create, ${update} to update (patterns that cannot be converted are copied as occurrences).`,
    seriesUnchecked: (n: number) => `${n} more recurring series will be checked during the sync.`,
    edit: "Edit",
    twoWay: "Two-way: changes and deletions on either calendar are applied to the other",
    twoWayNote:
      "Events already in the other calendar are copied too. Meetings organized by someone else are never changed or deleted. Check the preview before starting.",
    twoWaySummary: (p: {
      onA: number;
      onB: number;
      nameA: string;
      nameB: string;
      updates: number;
      conflicts: number;
      same: number;
    }) =>
      `Would create ${p.onB} in ${p.nameB} and ${p.onA} in ${p.nameA}, update ${p.updates} pairs (${p.conflicts} conflicts); ${p.same} already in sync.`,
    newIn: (name: string) => `New in ${name}`,
    interval: "Check for changes",
    editNote:
      "Saving these changes pauses the profile: show the preview again, then start it. Existing copies are updated to the new settings.",
    duplicatesIntro: (pairs: number, unmatched: number) =>
      `${pairs} copies have an identical event that already existed in the destination (same subject and times). ${unmatched} copies have no match.`,
    adoptExplain:
      "Adopting keeps the existing event and removes the Traghetto copy. From then on Traghetto updates the existing event when the source changes, replacing its notes and reminders. Nothing else is touched.",
    recurringExisting: "part of a recurring series",
    adoptSelected: (n: number) => `Adopt ${n} selected`,
    adopted: (n: number) => `${n} events adopted.`,
  },
  security: {
    title: "Security",
    twoStepOn: "Two-step sign-in on",
    passkeysCount: (n: number) =>
      n === 1 ? "1 passkey. Add one on each device you use." : `${n} passkeys.`,
    totpOn: "Codes required after your password.",
    passwordOff: "Turn off password sign-in",
    passwordNeedsPasskey: "Add a passkey first. Then only passkeys can sign in.",
    intro: "A second step after the password protects the calendars this installation can reach.",
    loadFailed: "Could not load sign-in methods.",
    failed: "That did not work. Try again.",
    signInAgain: "The 15 minutes have passed. Confirm it's you again above.",
    totp: "Authenticator app",
    totpHelp:
      "A 6-digit code from an app such as Microsoft Authenticator, Google Authenticator or 1Password.",
    on: "On",
    setUp: "Set up",
    remove: "Remove",
    replace: "Replace",
    replacing:
      "Scan the code with the new app and enter a code from it. Until then the current app keeps working.",
    replaced: "The new app is active. Your recovery codes are unchanged.",
    scan: "Scan this QR code with your authenticator app, then enter the code it shows.",
    manual: "Or enter this key by hand:",
    qrLabel: "QR code for the authenticator app",
    code: "Code",
    confirm: "Turn on",
    recoveryCodes: "Recovery codes",
    recoveryLeft: (n: number) => `${n} of 10 left. Each works once, in place of the second step.`,
    newCodes: "Create new codes",
    codesTitle: "Save your recovery codes now",
    codesHelp:
      "They will not be shown again. Each code signs you in once if you lose your phone. New codes replace the old ones.",
    saved: "I have saved them",
    passkeys: "Passkeys",
    passkeysHelp:
      "Sign in with your fingerprint, face or device PIN, without a password. Recommended. Add one on each device you use.",
    passkeyDates: (created: string, used: string | null) =>
      used ? `Added ${created} · last used ${used}` : `Added ${created} · not used yet`,
    passkeyName: "Name for the new passkey",
    passkeyNamePlaceholder: "Work laptop",
    passkeyDefault: "Passkey",
    addPasskey: "Add passkey",
    confirmFirst: "Confirm it's you to change sign-in methods.",
    confirmWindow: "Changes stay unlocked for 15 minutes.",
    confirmPasskey: "Confirm with passkey",
    confirmAction: "Confirm it's you to continue.",
    confirmButton: "Confirm",
    confirmCode: "Use a code instead",
    confirmCodePlaceholder: "Code",
    confirmCodeLabel: "Authenticator or recovery code",
    createPasskey: "Create passkey",
    enrollTitle: "Set up a second step",
    enrollIntro:
      "Signing in with the password always needs a second step. Add a passkey (recommended) or an authenticator app to continue.",
    noPasskeySupport: "This browser does not support passkeys.",
    password: "Password sign-in",
    passwordOnHelp:
      "The deployment password still works, followed by a second step. Turn it off once you have a passkey.",
    passwordOffHelp:
      "Only passkeys will work. Whoever controls the Cloudflare account can always reset sign-in (see the self-hosting guide).",
    off: "Off",
    turnOff: "Turn off",
    turnOn: "Turn on",
    otherSessions: "Sessions",
    sessionsHelp:
      "Browsers and devices signed in to this account. Sign out any you do not recognize.",
    thisBrowser: "This browser",
    browserOn: (browser: string, os: string) => `${browser} on ${os}`,
    unknownDevice: "Unknown browser",
    lastActive: (when: string) => `active ${when}`,
    signedInAt: (when: string) => `Signed in ${when}`,
    signOutSession: "Sign out",
    otherSessionsHelp: "Signs out every other browser and device. This one stays signed in.",
    signOutOthers: "Sign out everywhere else",
    signedOutOthers: "Other sessions signed out.",
  },
  landing: {
    headline: "Your Microsoft 365 and Google calendars, in sync.",
    intro:
      "Traghetto copies events between Microsoft 365 and Google Calendar, so each calendar shows where you are busy.",
    points: [
      [
        "One way or both ways",
        "Copy a work calendar to a personal one, or keep two calendars in sync with each other.",
      ],
      [
        "You choose what is shared",
        "Copies can show the full event, only its title, or just a busy block.",
      ],
      [
        "Preview before anything changes",
        "Every profile starts with a preview of what will be created, changed or removed.",
      ],
      [
        "Runs in your own Cloudflare account",
        "Self-hosted and open source (AGPL-3.0). Account tokens are encrypted and never leave it.",
      ],
    ] as [string, string][],
    privacy: "Privacy",
    terms: "Terms",
  },
  invite: {
    title: "Join Traghetto",
    intro:
      "You were invited to this Traghetto installation. Choose how your name appears, then create a passkey: you sign in with it from now on, no password needed.",
    yourName: "Your name",
    join: "Create passkey and join",
    passkeyName: "First passkey",
    invalid: "This invitation link is no longer valid. Ask for a new one.",
    noPasskeySupport: "This browser does not support passkeys. Open the link in a current browser.",
    failed: "That did not work. Try again, or ask for a new link.",
  },
  people: {
    profileTitle: "Your profile",
    displayName: "Display name",
    saveFailed: "Saving failed. Try again.",
    title: "People",
    intro: "Everyone on this installation has their own accounts, profiles and settings.",
    loadFailed: "Could not load people.",
    failed: "That did not work. Try again.",
    invite: "Invite someone",
    inviteName: "Their name (optional)",
    createLink: "Create link",
    linkReady: "Invitation link created",
    linkHelp: (expires: string) =>
      `Send it privately. It works once, until ${expires}. It is shown only now.`,
    done: "Done",
    unnamed: "No name yet",
    unnamedInvite: "Invitation",
    joined: (when: string) => `Joined ${when}`,
    pending: "Pending",
    expires: (when: string) => `Expires ${when}`,
    revoke: "Revoke",
    remove: "Remove",
    removeExplain: (name: string) =>
      `Remove ${name}? They are signed out everywhere and their profiles pause. Copies already made stay in the calendars.`,
    removeConfirm: "Remove",
  },
  settingsPage: {
    chooseTimeZone: "Choose a time zone",
    retention: "Keep activity for",
    retentionHelp: "Synchronization runs and conflicts older than this are deleted.",
    days: (n: number) => `${n} days`,
    dataTitle: "Your data",
    dataHelp:
      "Export profiles and settings as JSON. Deleting the installation's data never deletes events from your calendars.",
    export: "Export",
    exportFailed: "Export failed. Try again.",
    deleteAll: "Delete all data",
    deleteExplain:
      "This disconnects your accounts (revoking Google's access), and deletes your sync profiles, activity, conflicts and settings. Events already in your calendars stay. Sign-in methods and app registrations stay.",
    typeDelete: "Type DELETE to confirm",
    deleteConfirm: "Delete everything",
    deleteFailed: "Deleting failed. Nothing or only part was deleted; try again.",
    language: "Language",
    timeZone: "Time zone",
    timeZoneHelp:
      "Used to show times in Traghetto and written on the copies in your destination calendar. Changing it updates existing copies once.",
    suggested: (tz: string) => `Not saved yet. Suggested from this browser: ${tz}.`,
    saved: "Saved.",
    saveFailed: "Saving failed. Try again.",
    notice: "Set your time zone before starting a sync so copies show the right zone.",
    detected: (tz: string) => `This browser is set to ${tz}.`,
    useZone: (tz: string) => `Use ${tz}`,
    otherZone: "Choose another",
  },
  conflictsPage: {
    loadFailed: "Could not load conflicts.",
    none: "No conflicts so far.",
    intro:
      "Shown when the same field changed on both sides between two runs. The side where the event was created wins; the other change is listed here.",
    kept: "Kept",
    discarded: "Discarded",
    time: "Time",
    free: "free",
    busy: "busy",
    cancelledValue: "cancelled",
    fields: {
      subject: "Subject",
      start: "Start",
      end: "End",
      free: "Free/busy",
      location: "Location",
      rule: "Recurrence",
      cancelled: "Cancelled occurrence",
    },
    resolution: { origin_wins: "resolved automatically", pending: "needs your decision" },
  },
  pager: {
    label: "Pages",
    perPage: "Rows per page",
    range: (from: number, to: number, total: number) => `${from}–${to} of ${total}`,
    previous: "Previous page",
    next: "Next page",
    page: (n: number) => `Page ${n}`,
  },
  activity: {
    loadFailed: "Could not load activity.",
    none: "No synchronization runs yet.",
    summary: "Summary",
    statRuns: "Runs",
    period: (days: number) => `Last ${days} days`,
    statOk: "Succeeded",
    okOf: (ok: number, runs: number) => `${ok} of ${runs} runs`,
    statFailed: "Failed",
    pausedDetail: (paused: number) => (paused ? `${paused} paused` : "No pauses"),
    statChanges: "Changes written",
    changes: (c: number, u: number, d: number) => `${c} created · ${u} updated · ${d} deleted`,
    perDay: "Runs per day",
    legendOk: "Succeeded",
    legendFailed: "Failed",
    max: (n: number) => `Top: ${n} runs`,
    chartLabel: (runs: number, ok: number, failed: number, days: number) =>
      `Runs per day over the last ${days} days: ${runs} in all, ${ok} succeeded, ${failed} failed.`,
    dayRuns: (runs: number, ok: number, failed: number) =>
      `${runs} ${runs === 1 ? "run" : "runs"}: ${ok} succeeded, ${failed} failed`,
    columns: [
      "Started",
      "Profile",
      "Result",
      "Created",
      "Updated",
      "Deleted",
      "Skipped",
      "Duration",
      "Error",
    ],
    outcome: {
      succeeded: "Done",
      partial: "Continuing",
      failed: "Failed",
      paused: "Paused",
      running: "Running",
    },
  },
};

export type Strings = typeof en;
