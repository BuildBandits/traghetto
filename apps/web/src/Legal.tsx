import type { ReactNode } from "react";
import { Wordmark } from "./ui";

// Public policy pages for a self-hosted installation. Google requires a privacy policy and terms
// URL on the OAuth consent screen before an app can be published. The installation's operator
// is the person who deployed it; Traghetto's authors do not operate or access it.

export const PROJECT_URL = "https://github.com/BuildBandits/traghetto";

function Page({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <header className="border-b border-line bg-surface">
        <a
          href="/"
          className="mx-auto flex max-w-2xl items-center gap-2.5 px-4 py-3 font-display text-lg font-semibold"
        >
          <img src="/icon-192.png" alt="" width={32} height={32} />
          <Wordmark />
        </a>
      </header>
      <main className="mx-auto max-w-2xl px-4 py-10 text-sm leading-6 [&_h2]:mt-6 [&_h2]:mb-2 [&_h2]:text-base [&_h2]:font-semibold [&_li]:ml-5 [&_li]:list-disc [&_p]:mb-3">
        <h1 className="mb-4 text-2xl font-semibold">{title}</h1>
        {children}
        <p className="mt-8 text-xs text-muted">
          <a href="/" className="underline">
            Traghetto
          </a>{" "}
          ·{" "}
          <a href="/privacy" className="underline">
            Privacy
          </a>{" "}
          ·{" "}
          <a href="/terms" className="underline">
            Terms
          </a>
        </p>
      </main>
    </>
  );
}

export function PrivacyPolicy() {
  return (
    <Page title="Privacy policy">
      <p>
        This is a self-hosted installation of Traghetto, open-source software that copies events
        between Microsoft 365 and Google calendars. It is run by its operator, the person who
        deployed it, for themselves and people they invite. The authors of Traghetto do not operate
        this installation and have no access to its data.
      </p>
      <h2>What is processed</h2>
      <ul>
        <li>
          Account identifiers returned at sign-in (a stable provider ID, name and e-mail address) to
          tell connected accounts apart.
        </li>
        <li>
          OAuth access and refresh tokens, stored encrypted, used only to read and, where you
          allowed it, write calendar events on your behalf.
        </li>
        <li>
          Calendar names and the event fields needed to synchronize the calendars you select. By
          default descriptions, locations and attendees are not copied.
        </li>
        <li>
          For each signed-in session: the browser&apos;s User-Agent, the IP address and the
          approximate location (country and city) reported by Cloudflare, so you can see and end
          your sessions. They are kept only while the session is active.
        </li>
      </ul>
      <h2>E-mail report (optional)</h2>
      <p>
        If you turn on the periodic e-mail report, Traghetto reads your upcoming events from the
        calendars you chose and sends you a message with their times, titles, places and meeting
        links, plus the synchronization status. Private and confidential events appear only as Busy.
        The message goes from this installation to the sending service its operator configured
        (Cloudflare Email Service or an SMTP server), which delivers it to the address you
        confirmed. Mail providers on the way can see the content. The report is off until you turn
        it on and confirm the address; turn it off in the report settings at any time, and no
        further message is sent.
      </p>
      <h2>Where it is stored</h2>
      <p>
        In the operator&apos;s own Cloudflare account (Workers and D1). Data is not sold, shared
        with third parties, used for advertising, or used to train AI models.
      </p>
      <h2>Google user data</h2>
      <p>
        Traghetto&apos;s use and transfer of information received from Google APIs adheres to the{" "}
        <a
          className="underline"
          href="https://developers.google.com/terms/api-services-user-data-policy"
        >
          Google API Services User Data Policy
        </a>
        , including the Limited Use requirements. Google data is used only to provide the calendar
        synchronization you configure.
      </p>
      <h2>Your control</h2>
      <ul>
        <li>
          Disconnecting an account in Traghetto deletes its stored tokens; for Google the grant is
          also revoked.
        </li>
        <li>
          You can revoke access at any time from your Google account (Security → Third-party access)
          or Microsoft account (My Apps).
        </li>
        <li>Disconnecting never deletes events from your calendars.</li>
      </ul>
      <h2>Contact</h2>
      <p>
        Contact the operator of this installation. Source code and documentation:{" "}
        <a className="underline" href={PROJECT_URL}>
          {PROJECT_URL}
        </a>
        .
      </p>
    </Page>
  );
}

export function TermsOfService() {
  return (
    <Page title="Terms of use">
      <p>
        This installation of Traghetto is operated privately by the person who deployed it, for
        themselves and people they invite. Access requires the operator&apos;s permission.
      </p>
      <h2>Use</h2>
      <ul>
        <li>Connect only accounts and calendars you are entitled to use.</li>
        <li>
          Respect your organization&apos;s policies before copying work calendar data to personal
          calendars.
        </li>
      </ul>
      <h2>No warranty</h2>
      <p>
        Traghetto is free software provided under the GNU Affero General Public License v3.0,
        without any warranty. Keep your own backups of important calendars.
      </p>
      <h2>Changes</h2>
      <p>The operator may change or stop this installation at any time.</p>
    </Page>
  );
}
