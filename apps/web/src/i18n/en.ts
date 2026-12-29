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
    report: "Report",
    settings: "Settings",
  },
  /** Title of the Profiles page; the sidebar uses nav.profiles, which can be shorter. */
  profilesTitle: "Sync Profiles",
  notFound: {
    title: "Page not found",
    text: "The ferry ran aground: this page is not on any map.",
    home: "Back to Traghetto",
    imageAlt:
      "The Traghetto ferry and its calendar, showing 404, run aground next to a tiny desert island",
  },
  website: { label: "Traghetto website", url: "https://traghetto.buildbandits.com/" },
  help: { label: "Help", url: "https://traghetto.buildbandits.com/docs/" },
  theme: { label: "Theme", system: "System", light: "Light", dark: "Dark" },
  signOut: "Sign out",
  account: {
    owner: "Owner",
    member: "Member",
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
    itRequest: "Not allowed to register applications?",
    itRequestHint:
      "Send this message to your IT department, then enter the values they give you below.",
    itRequestIcs: "Refused? Copy a published calendar one way with a calendar link",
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
    connectAnother: "Connect another account",
    reconnect: "Reconnect",
    setUp: "Set up",
    setUpLabel: (provider: string) => `Set up ${provider}`,
    setupHint: "Needs an app registration first: about 10 minutes, once.",
    state: {
      connected: "Connected",
      expired: "Reconnect needed",
      none: "Not connected",
      setup: "Not set up",
    },
    readOnly: "read-only",
    readWrite: "read and write",
    primary: "primary",
    reauthBadge: "sign-in expired",
    reauth: "Access to this account has expired or was revoked. Connect it again.",
    showCalendars: "Show calendars",
    hideCalendars: "Hide calendars",
    calendarsFailed: "Could not load calendars. Try again later.",
    disconnect: "Disconnect",
    disconnectConfirm: "Disconnect this account? No sync profile uses it.",
    disconnectDeletes: (n: number) =>
      n === 1
        ? "Disconnecting also deletes the sync profile that uses this account:"
        : `Disconnecting also deletes the ${n} sync profiles that use this account:`,
    disconnectKeeps:
      "Events already copied stay in your calendars. You can connect the account again later.",
    disconnectYes: "Disconnect",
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
  ics: {
    title: "Calendar link (ICS)",
    intro:
      "Copies events from a published calendar, without registering an application or signing in to an account. Read-only: it can only be the source of a one-way profile.",
    outlookTitle: "Where to find the link in Outlook",
    outlookSteps: [
      "Open Outlook on the web, go to the calendar and select Settings (the gear).",
      "Select Calendar, then Shared calendars.",
      "Under “Publish a calendar”, choose the calendar and the level with all details, then select Publish.",
      "Copy the ICS link, not the HTML one, and paste it below.",
    ],
    outlookNotes: [
      "The “Sharing and permissions” window, which asks for an e-mail address, is not the right place: it shares with a person and gives no link.",
      "If “Publish a calendar” is missing, your organization has probably turned publishing off: only your IT department can allow it.",
    ],
    name: "Calendar name",
    link: "ICS link",
    start: "Add a link",
    another: "Add another link",
    add: "Add calendar",
    checking: "Checking the link…",
    found: (n: number) =>
      n === 1 ? "Calendar added: 1 event found." : `Calendar added: ${n} events found.`,
    notes: [
      "Anyone who has the link can read the calendar. Traghetto stores it encrypted and never shows it again. Check that your organization allows publishing.",
      "Changes arrive when the publisher updates the link, which can take from minutes to hours.",
      "Do not add the link of a calendar Traghetto copies events to.",
    ],
    replace: "Replace link",
    replaceSave: "Save new link",
    replaced: (n: number) =>
      n === 1 ? "Link replaced: 1 event found." : `Link replaced: ${n} events found.`,
    rowHint: "Always read-only: only a source for one-way profiles.",
    errors: {
      invalid_request: "Enter a name and a public https (or webcal) link.",
      feed_unavailable:
        "No calendar at this link. Check that it is the ICS link and that the calendar is still published.",
      feed_invalid: "The link answers, but not with a complete calendar in ICS format.",
      default: "The link could not be read right now. Try again later.",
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
    createButton: "New",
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
    providerName: { microsoft: "Microsoft 365", google: "Google", ics: "Calendar link (ICS)" },
    pastDays: "Days in the past (0–365)",
    futureDays: "Days ahead (1–365)",
    privateEvents: "Private events",
    privateBusy: 'Show as "Busy"',
    privateSkip: "Do not copy",
    privateCopy: "Copy the subject",
    birthdays: "Google birthdays",
    birthdaysNote:
      "Google marks every birthday private and does not let you change it, so birthdays have their own choice here.",
    privateCopiesOn: (calendar: string) => `Mark copies in "${calendar}" as private`,
    privateCopiesNote:
      "People who can see a calendar marked this way, such as a manager, see only the time of the copies.",
    privateCopiesTwoWayNote:
      "In a two-way profile, turning it off later leaves existing copies private.",
    prefix: "Subject prefix (optional)",
    skipDeclined: "Skip meetings I declined",
    copyLocation: "Copy the location",
    occurrencesNote:
      "Copies contain the subject and times, and the location if you turn it on; never attendees, descriptions or meeting links. Traghetto only changes or deletes copies it created.",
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
    emptyFeed:
      "The calendar link has no events at all any more, so the profile stopped before deleting the copies. If you did not empty the calendar, publish it again and use Replace link in Accounts. If you confirm, the copies of future events, and of series still going on, are deleted unless the profile keeps copies.",
    problem: (reason: string) =>
      reason === "feed_unavailable"
        ? "The calendar link no longer works. Publish the calendar again, then use Replace link in Accounts."
        : reason === "feed_invalid"
          ? "The calendar link did not return a complete calendar. Nothing was changed; Traghetto tries again later."
          : `Last run problem: ${reason}`,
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
    needTwoAccounts:
      "A new profile needs two connected accounts of different kinds: one to copy from and one with write access to copy to. Connect them in Accounts.",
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
      birthday: "birthdays",
      series_master: "series",
      unsupported_recurrence: "repeat pattern not supported",
      unknown_zone: "unknown time zone",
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
        "Copies carry the title and times, and the location if you choose. Private events can become a plain busy block.",
      ],
      [
        "Preview before anything changes",
        "Every profile starts with a preview of what will be created, changed or removed.",
      ],
      [
        "Self-hosted and open source",
        "Runs in its owner's Cloudflare account or in a container (AGPL-3.0). Account tokens are encrypted and stay in this installation.",
      ],
    ] as [string, string][],
    privacy: "Privacy",
    personalTitle: "A personal installation",
    personalText:
      "This is a private Traghetto installation run by its owner. Accounts are by invitation only. The Traghetto project does not run this instance and cannot see its data.",
    projectLinks: [
      ["Discover Traghetto", "https://traghetto.buildbandits.com/"],
      ["Run your own Traghetto", "https://traghetto.buildbandits.com/docs/self-hosting/"],
      ["Source code on GitHub", "https://github.com/BuildBandits/traghetto"],
    ] as [string, string][],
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
  mailPage: {
    channelTitle: "E-mail sending",
    channelHelp: "How Traghetto sends reports. Only you can change it.",
    method: "Send with",
    cloudflare: "Cloudflare Email Service",
    cloudflareMissing: "Needs the optional EMAIL binding.",
    guideUrl: "https://traghetto.buildbandits.com/docs/self-hosting/email-sending/",
    guideLink: "Self-hosting guide",
    smtp: "SMTP server",
    from: "From",
    host: "Server",
    port: "Port",
    tls: "Security",
    tlsImplicit: "TLS (port 465)",
    tlsStarttls: "STARTTLS (port 587)",
    user: "User",
    password: "Password",
    passwordUnchanged: "Unchanged",
    passwordKeep: "Leave it empty to keep the saved password.",
    save: "Save",
    testTo: "Send a test to",
    sendTest: "Send test e-mail",
    testSent: "Test e-mail sent.",
    badge: {
      notSetUp: "Not set up",
      notTested: "Not tested",
      ready: "Ready",
      off: "Off",
      pending: "To confirm",
      active: "Active",
      suspended: "Paused",
    },
    edit: "Edit",
    cancel: "Cancel",
    notReady: "Not tested yet: send a test e-mail.",
    turnOff: "Turn off the report",
    turnedOff: "Report turned off.",
    schedule: "Schedule",
    nextReport: "Next report",
    nextSoon: "Within a few minutes",
    lastReport: "Last sent",
    never: "Never",
    previewTitle: "Preview",
    previewHelp:
      "The report as it would be sent now. It reads your calendars, so it can take a few seconds.",
    previewShow: "Show preview",
    previewRefresh: "Refresh",
    reportTitle: "E-mail report",
    reportHelp: "Your upcoming appointments and the sync status, by e-mail.",
    notSetUp: "E-mail sending is not set up yet.",
    notTested:
      "E-mail sending is set up but not tested yet. Reports start after a test e-mail goes through.",
    needsZone: "Set your time zone first.",
    frequency: "Frequency",
    off: "Off",
    daily: "Daily: today and tomorrow",
    weekly: "Weekly: next 7 days",
    weekday: "Day",
    hour: "Time",
    address: "Send to",
    calendars: (n: number) => `Calendars (${n} of 10)`,
    includeBirthdays: "Include Google birthdays",
    includeBirthdaysNote:
      "Google marks every birthday private. When included, the report shows them with their name.",
    birthdaysIncluded: "Google birthdays included, with their name.",
    birthdaysExcluded: "Google birthdays left out.",
    pending: "Enter the code we sent to confirm the address.",
    code: "Code",
    confirm: "Confirm",
    resend: "Send a new code",
    codeSent: "New code sent.",
    codeNotSent: "The code could not be sent. You can ask for a new one in a minute.",
    everyDay: (time: string) => `Every day at ${time}`,
    everyWeek: (day: string, time: string) => `Every ${day} at ${time}`,
    calendarCount: (n: number) => `${n} calendar${n === 1 ? "" : "s"}`,
    sendNow: "Send now",
    sendNowQueued:
      "Report on its way: it arrives within a few minutes. The schedule does not change.",
    sendNowWait: "A report was just requested. Try again in a few minutes.",
    unavailable: "(not available)",
    suspended: "Paused: the address refused the e-mail. Check it and save again.",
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
  /** Server error messages (English, numbers replaced by #) translated in other languages. */
  serverErrors: {} as Record<string, string>,
};

export type Strings = typeof en;
