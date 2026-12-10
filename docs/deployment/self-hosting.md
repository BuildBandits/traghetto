# Self-hosting Traghetto

Status: covers 0.7.0 (one-way and two-way sync, recurring series, passkeys, invitations). For
Docker, see [container.md](container.md).

You need a Cloudflare account (the free plan is enough), and accounts you can use to register an
app with Microsoft and Google. Plan for about 10 minutes per provider, once.

## 1. Deploy the Worker

**Option A: Deploy to Cloudflare button**.
The flow creates the Worker, the D1 database and the queue in your account and asks for two
secrets:

| Secret           | What to enter                                                               |
| ---------------- | --------------------------------------------------------------------------- |
| `ENCRYPTION_KEY` | At least 32 random characters, e.g. the output of `openssl rand -base64 32` |
| `ADMIN_PASSWORD` | The password you will use to sign in, at least 12 characters                |

Keep a copy of `ENCRYPTION_KEY` in your password manager. If it is lost, every account must be
connected again and the OAuth app registrations entered again. No calendar data is lost.

**Option B: from a clone**

```sh
pnpm install
npx wrangler login
npx wrangler secret put ENCRYPTION_KEY
npx wrangler secret put ADMIN_PASSWORD
pnpm run deploy          # builds, applies D1 migrations, deploys
```

`pnpm run deploy` (not `pnpm deploy`, which is a different pnpm command).

Before the first deploy, `wrangler secret put` offers to create the Worker: answer yes. The first
`pnpm run deploy` then creates the D1 database and the queue and applies all migrations.

## 2. Sign in and run the setup wizard

Open the Worker URL (for example `https://traghetto.<your-subdomain>.workers.dev`), sign in
with `ADMIN_PASSWORD`, and go to **Accounts**. Each provider card walks you through registering
your own OAuth app and shows the exact redirect URI for your installation.

The redirect URI depends on the URL you open the dashboard with. If you later add a custom
domain, set `PUBLIC_URL` (see below) and update the redirect URIs in both provider consoles.

### Microsoft 365

- Supported account types: "Accounts in this organizational directory only" when you connect
  accounts from that directory only (enter its Directory (tenant) ID in the wizard), otherwise
  "Accounts in any organizational directory and personal Microsoft accounts".
- A single-tenant registration used without a tenant ID fails with `AADSTS50194`.
- Platform "Web", redirect URI as shown in the wizard.
- Copy the Application (client) ID and a client secret **value**. Client secrets expire (at most
  24 months); create a new one before expiry and enter it in the wizard.
- Many organizations require an administrator to approve third-party apps. If sign-in says
  admin approval is required, an administrator must grant consent. Traghetto does not
  bypass tenant policy.

### Google

- Enable the Google Calendar API in your project.
- Google Auth Platform: audience **External**.
- Client type **Web application**, redirect URI as shown in the wizard.
- **Publish the app** (Audience → Publish app). In Testing mode Google expires refresh tokens
  after 7 days and unattended sync stops.
- Your app is unverified, so Google shows "Google hasn't verified this app" at sign-in. Choose
  Advanced and continue. Unverified apps are limited to 100 users, which is plenty for personal
  use.
- On a `workers.dev` address the authorized domain is your own subdomain
  (`<your-subdomain>.workers.dev`, shown in the wizard): `workers.dev` is a public suffix. Google
  accepts it for a published, unverified app; the consent screen then shows that domain instead
  of the app name. Brand verification needs every authorized domain verified in Search Console,
  which is not possible for `workers.dev`: adding it to a project whose branding was verified
  makes the branding unverified again. For a verified app use a custom domain, and a separate
  Google Cloud project for test installations.
- A test installation can reuse an existing app registration: add its redirect URI and create a
  separate client secret. Accounts that already consented are not asked again.

## 3. Connect accounts

Back in **Accounts**, use **Connect Microsoft 365** and **Connect Google Calendar**. Accounts
connect with write access. Each connected account has a switch between **read and write** and
**read-only**, saved at once:

- **Read-only** makes the account a source only. Profiles that write to it are paused and cannot
  be started until it has write access again. The permissions already granted to Traghetto
  stay; to remove them, revoke the app in the account's settings.
- **Read and write** comes back without a new sign-in. An account connected read-only by an
  earlier version asks to sign in again to grant write access.

Permissions requested:

| Provider  | Read-only                                                                                  | With write access                                             |
| --------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| Microsoft | `Calendars.Read`, `openid`, `profile`, `offline_access`                                    | `Calendars.ReadWrite` instead of `Calendars.Read`             |
| Google    | `calendar.calendarlist.readonly`, `calendar.events.readonly`, `openid`, `email`, `profile` | `calendar.events.owned` instead of `calendar.events.readonly` |

`calendar.events.owned` only allows changes in calendars you own.

## 4. Create a sync profile

In **Sync Profiles**, create a profile: source and destination calendars, one-way or two-way,
what to copy, privacy (for example copy only "Busy" with no details), and how often to check for
changes. A new profile does not run until you open its **Preview** once and then start it. The
preview lists what will be created, changed or removed; nothing is written before that. The **Activity** page
shows each run; **Conflicts** lists the automatic decisions of two-way profiles.

Deleting a profile asks for confirmation. By default the copies it already made stay. Tick
"Also remove the copies this profile made" to delete them first: only events Traghetto
created and still marked as this profile's copies are deleted, on both sides for a two-way
profile, also outside the window; originals and events adopted by Find duplicates are never
touched. The removal runs in the background (about 20 copies per step, a few minutes for a large
calendar); the profile shows how many are left and disappears when done. It needs the accounts
the profile writes to in read and write mode.

## Updating

Installed with the Deploy to Cloudflare button: the button copied this repository into your
GitHub or GitLab account and connected the copy to Workers Builds, so a push to its main branch
builds and deploys (the `deploy` script applies new D1 migrations first). Your copy is not a
fork and does not follow this repository by itself. To update, pull the new version into it:

```sh
git clone <your copy>
cd <your copy>
git remote add upstream https://github.com/BuildBandits/traghetto.git
git pull upstream main
git push
```

From a clone (option B):

```sh
git pull
pnpm install
pnpm run deploy          # builds, applies new D1 migrations, deploys
```

Migrations run before the new code is deployed, so the new code never meets an old schema.
Read the release notes in `CHANGELOG.md` first: "Known limitations" lists what changed in
behavior.

## Removing Traghetto

1. In **Accounts**, disconnect each account. This revokes the stored tokens where the provider
   allows it (Google). Microsoft has no revocation endpoint for one app's tokens: remove
   the consent yourself at https://myapps.microsoft.com for work or school accounts,
   https://account.live.com/consent/Manage for personal ones (an administrator can also delete
   the enterprise application in Microsoft Entra).
2. Delete the Cloudflare resources. The Worker is the queue's consumer, so detach it first;
   from your clone:

   ```sh
   npx wrangler queues consumer remove traghetto-sync traghetto
   npx wrangler delete
   npx wrangler queues delete traghetto-sync
   npx wrangler d1 delete traghetto
   ```

3. Delete the app registrations in the Microsoft Entra admin center and in the Google Cloud
   console.

Copies already made stay in your calendars.

## Custom domain (optional)

Attach a hostname from a zone in your Cloudflare account once, and pin it as the canonical URL:

```sh
npx wrangler deploy --domain calendar.example.com
npx wrangler secret put PUBLIC_URL     # enter https://calendar.example.com
```

- The domain stays attached on later `pnpm run deploy` runs; the flag is only needed once.
- Set `PUBLIC_URL` as a **secret**: plain variables not listed in `wrangler.jsonc` are removed
  on every deploy.
- With `PUBLIC_URL` set, sign-in and changes only work on that hostname. The `workers.dev`
  address still serves the page but refuses sign-in (Origin check). To turn that address off,
  deploy with `pnpm run deploy --no-workers-dev` (every time: a plain deploy turns it back on),
  or add `"workers_dev": false` to `wrangler.jsonc`.
- Use a hostname with no existing DNS record. Attaching the zone apex replaces whatever it
  currently serves.
- Register the new redirect URIs (shown in the wizard) in both provider consoles.

## Optional settings

| Name                                             | Type    | Purpose                                                                      |
| ------------------------------------------------ | ------- | ---------------------------------------------------------------------------- |
| `PUBLIC_URL`                                     | secret  | Canonical URL (e.g. a custom domain); used for redirect URIs and CSRF checks |
| `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` | secrets | Provide the Microsoft app registration instead of using the wizard           |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`       | secrets | Provide the Google OAuth client instead of using the wizard                  |

## E-mail report (optional)

Each user can get a daily or weekly e-mail with their upcoming appointments and the sync
status (Settings, E-mail report). The owner first sets how Traghetto sends mail (Settings,
E-mail sending). Choose one of the two ways below. Without either, the report stays unavailable.

### Cloudflare Email Service

1. In the Cloudflare dashboard open Compute, Email Service, Email Sending, and onboard a domain
   that uses Cloudflare DNS (Cloudflare adds the DNS records; allow up to 24 hours, usually
   minutes). See [Email Service](https://developers.cloudflare.com/email-service/).
2. On the Workers Free plan Cloudflare delivers only to verified destination addresses: add and
   verify each recipient address in your account first.
3. Add the binding to your `wrangler.jsonc` (it is not in the default one) and deploy:

   ```jsonc
   "send_email": [{ "name": "EMAIL", "remote": true }]
   ```

   Or keep `wrangler.jsonc` as it is and deploy with `pnpm run deploy --with-email`, every time:
   a plain deploy removes the binding again.

4. In Traghetto open Settings, E-mail sending, choose Cloudflare Email Service, enter a sender
   such as `report@<your domain>` and send a test.

### SMTP

Open Settings, E-mail sending, choose SMTP server and fill in server, port, security, user,
password and sender. Use port 465 (TLS) or 587 (STARTTLS); port 25 does not work on Cloudflare
and is refused. Example with [Resend](https://resend.com/docs/send-with-smtp): server
`smtp.resend.com`, port 465 with TLS, user `resend`, password = your API key, sender on a
domain you verified in Resend.

Send a test message after saving. If sending later fails with an authentication or
configuration error, the channel is marked not ready and no report is sent until you send a new
test.

### What a report contains

Upcoming events from up to 10 calendars the user chose (times, titles, places, meeting links;
private and confidential events show as Busy; copies made by Traghetto are left out), and the
sync status. The address is confirmed with a 6-digit code. See
[ADR 0014](../adr/0014-email-report.md).

## Hardening

- **Choose a long random `ADMIN_PASSWORD`** (for example `openssl rand -base64 24`) and set up a
  passkey or an authenticator app right after the first deploy. Until a second step exists, the
  password alone is enough to set one up and take over the installation.
- **Rate-limit the public sign-in endpoints.** Sign-in, passkey and invitation endpoints answer
  without a session, and some of them write a row to D1 for each request. The app limits failed
  attempts per IP address, but requests from many addresses can still use up the D1 Free plan's
  daily write limit, which stops synchronization until the limit resets. If you serve
  Traghetto on a custom domain, add a Cloudflare WAF rate limiting rule for that zone
  (Security → WAF → Rate limiting rules). The Free plan allows one rule, counted per IP over
  10 seconds. For example: URI path starts with `/api/v1/auth/` or `/api/v1/invitations/`, more
  than 20 requests in 10 seconds, block for 10 seconds. Rate limiting rules are configured per
  zone, so they do not cover the `workers.dev` address.
- **HSTS** (SSL/TLS → Edge Certificates) is optional. Turn on `includeSubDomains` only if every
  subdomain of the zone is served over HTTPS: browsers then refuse plain HTTP for all of them.

## Sign-in security and recovery

In **Settings → Sign-in security** you can add passkeys and an authenticator app (TOTP).

- The first sign-in with `ADMIN_PASSWORD` only lets you set up a second step: a passkey or an
  authenticator app. Nothing else is reachable until one exists, and the last one cannot be removed.
- A passkey signs in on its own, without the password.
- Once any of them is set up, the password must be followed by a second step: a passkey, a
  6-digit code, or one of the ten recovery codes shown at setup.
- With at least one passkey, the owner can turn password sign-in off.
- **Replace** moves the authenticator app to a new phone or app: the current one keeps working
  until a code from the new one confirms it, and the recovery codes stay the same.
- Changing sign-in methods needs a sign-in from the last 15 minutes.

If you lose your second factors and recovery codes, whoever controls the Cloudflare account can
reset sign-in (ADR 0011). Run from a clone of the repository:

```sh
pnpm exec wrangler d1 execute traghetto --remote --command "DELETE FROM auth_totp WHERE user_id = (SELECT value FROM instance_settings WHERE key = 'owner_user_id'); DELETE FROM auth_recovery_codes WHERE user_id = (SELECT value FROM instance_settings WHERE key = 'owner_user_id'); DELETE FROM auth_passkeys WHERE user_id = (SELECT value FROM instance_settings WHERE key = 'owner_user_id'); DELETE FROM instance_settings WHERE key = 'password_sign_in';"
```

Keep the command on one line: on Windows, `pnpm exec` rejects arguments that span lines. It
resets the owner only; invited people keep their passkeys.

Then sign in with `ADMIN_PASSWORD` alone and set up your sign-in methods again. To also sign out
every browser, add `UPDATE sessions SET revoked_at = unixepoch() * 1000;` to the command.

## Inviting other people

In **Settings → People** the owner creates an invitation link (single use, valid 72 hours). The
invitee opens it, chooses a display name and creates a passkey. Each person has their own
connected accounts, profiles and settings; the app registrations from the setup wizard are shared.
Removing someone needs a sign-in from the last 15 minutes, like creating an invitation. It signs
them out and disconnects their accounts, which deletes their profiles; copies already made stay.

## Verification status

- Install from a clone (option B) was run end to end on 2026-12-02 with new resources under a
  separate name: secrets before the first deploy, resource provisioning, all migrations,
  `workers.dev` sign-in, second-step setup, the sign-in reset above and removal.
- Synchronization with real Microsoft 365 and Google accounts runs daily on the maintainer's
  instance.
- Connecting real accounts on a brand-new `workers.dev` install was run on 2026-12-03: setup
  wizard with a new Google client and the existing Microsoft registration, both accounts
  connected, a one-way profile created, previewed and run (copy created, a second run changed
  nothing), read-only switch pausing and blocking the profile, write access restored at once.
  Google accepted the `workers.dev` redirect URI and authorized domain for the published,
  unverified app (see Google above).
- Not verified yet: the Deploy to Cloudflare button and the update steps for an installation
  made with it (both need the public repository).
