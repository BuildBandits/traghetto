import type { InstanceStatus } from "@traghetto/shared";
import { type ReactNode, useEffect, useState } from "react";
import { api } from "./api";
import { type Language, useLanguage } from "./strings";
import { Wordmark } from "./ui";

// Public policy pages for a self-hosted installation. Google requires a privacy policy and terms
// URL on the OAuth consent screen before an app can be published. The installation's operator
// is the person who deployed it; Traghetto's authors do not operate or access it.

export const PROJECT_URL = "https://github.com/BuildBandits/traghetto";

/**
 * Language of these pages: the chosen one for a signed-in person, English for everyone else
 * (e.g. whoever reviews the OAuth app). Null until the session is known.
 */
function useLegalLanguage(): Language | null {
  const chosen = useLanguage();
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  useEffect(() => {
    api<InstanceStatus>("/status")
      .then((status) => setSignedIn(status.signedIn))
      .catch(() => setSignedIn(false));
  }, []);
  const shown = chosen === "en" || signedIn === false ? "en" : signedIn ? chosen : null;
  useEffect(() => {
    if (shown) document.documentElement.lang = shown;
  }, [shown]);
  return shown;
}

export function PrivacyPolicy() {
  const lang = useLegalLanguage();
  return lang && (lang === "it" ? <PrivacyIt /> : <PrivacyEn />);
}

export function TermsOfService() {
  const lang = useLegalLanguage();
  return lang && (lang === "it" ? <TermsIt /> : <TermsEn />);
}

function Page({
  title,
  terms = "Terms",
  children,
}: {
  title: string;
  terms?: string;
  children: ReactNode;
}) {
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
            {terms}
          </a>
        </p>
      </main>
    </>
  );
}

function PrivacyEn() {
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
          Calendar links (ICS) you add, stored encrypted and never shown again. The published
          calendar is read at each synchronization and is not kept.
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

function TermsEn() {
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

function PrivacyIt() {
  return (
    <Page title="Informativa privacy" terms="Termini">
      <p>
        Questa è un&apos;installazione self-hosted di Traghetto, software open source che copia gli
        eventi tra i calendari Microsoft 365 e Google. La gestisce il suo operatore, cioè la persona
        che l&apos;ha installata, per sé e per le persone che invita. Gli autori di Traghetto non
        gestiscono questa installazione e non hanno accesso ai suoi dati.
      </p>
      <h2>Cosa viene trattato</h2>
      <ul>
        <li>
          Gli identificativi dell&apos;account restituiti all&apos;accesso (un ID stabile del
          servizio, nome e indirizzo e-mail), per distinguere gli account collegati.
        </li>
        <li>
          I token OAuth di accesso e di aggiornamento, conservati cifrati e usati solo per leggere
          e, dove l&apos;hai consentito, scrivere eventi di calendario per tuo conto.
        </li>
        <li>
          I nomi dei calendari e i campi degli eventi necessari a sincronizzare i calendari che
          scegli. Per impostazione predefinita descrizioni, luoghi e partecipanti non vengono
          copiati.
        </li>
        <li>
          Per ogni sessione di accesso: lo User-Agent del browser, l&apos;indirizzo IP e la
          posizione approssimativa (Paese e città) indicata da Cloudflare, per permetterti di vedere
          e chiudere le tue sessioni. Sono conservati solo finché la sessione è attiva.
        </li>
        <li>
          I link calendario (ICS) che aggiungi, salvati cifrati e mai più mostrati. Il calendario
          pubblicato viene letto a ogni sincronizzazione e non viene conservato.
        </li>
      </ul>
      <h2>Report via e-mail (facoltativo)</h2>
      <p>
        Se attivi il report periodico via e-mail, Traghetto legge i prossimi eventi dai calendari
        che hai scelto e ti invia un messaggio con orari, titoli, luoghi e link alle riunioni, oltre
        allo stato della sincronizzazione. Gli eventi privati e riservati compaiono solo come
        Occupato. Il messaggio passa da questa installazione al servizio di invio configurato dal
        suo operatore (Cloudflare Email Service o un server SMTP), che lo consegna
        all&apos;indirizzo che hai confermato. I servizi di posta attraversati possono vederne il
        contenuto. Il report è disattivato finché non lo attivi e non confermi l&apos;indirizzo;
        puoi disattivarlo in qualsiasi momento nelle impostazioni del report, e non verrà inviato
        nessun altro messaggio.
      </p>
      <h2>Dove sono conservati i dati</h2>
      <p>
        Nell&apos;account Cloudflare dell&apos;operatore (Workers e D1). I dati non vengono venduti,
        condivisi con terzi, usati per pubblicità o per addestrare modelli di IA.
      </p>
      <h2>Dati degli utenti Google</h2>
      <p>
        L&apos;uso e il trasferimento da parte di Traghetto delle informazioni ricevute dalle API di
        Google rispettano le{" "}
        <a
          className="underline"
          href="https://developers.google.com/terms/api-services-user-data-policy"
        >
          norme sui dati utente dei servizi API di Google
        </a>
        , compresi i requisiti di uso limitato (Limited Use). I dati Google sono usati solo per
        fornire la sincronizzazione dei calendari che configuri.
      </p>
      <h2>Il tuo controllo</h2>
      <ul>
        <li>
          Scollegando un account da Traghetto ne cancelli i token conservati; per Google viene
          revocata anche l&apos;autorizzazione.
        </li>
        <li>
          Puoi revocare l&apos;accesso in qualsiasi momento dal tuo account Google (Sicurezza →
          Accesso di terze parti) o Microsoft (App personali).
        </li>
        <li>Scollegare un account non elimina mai eventi dai tuoi calendari.</li>
      </ul>
      <h2>Contatti</h2>
      <p>
        Contatta l&apos;operatore di questa installazione. Codice sorgente e documentazione:{" "}
        <a className="underline" href={PROJECT_URL}>
          {PROJECT_URL}
        </a>
        .
      </p>
    </Page>
  );
}

function TermsIt() {
  return (
    <Page title="Termini di utilizzo" terms="Termini">
      <p>
        Questa installazione di Traghetto è gestita privatamente dalla persona che l&apos;ha
        installata, per sé e per le persone che invita. Per accedere serve il permesso
        dell&apos;operatore.
      </p>
      <h2>Uso</h2>
      <ul>
        <li>Collega solo account e calendari che hai il diritto di usare.</li>
        <li>
          Rispetta le regole della tua organizzazione prima di copiare dati dei calendari di lavoro
          in calendari personali.
        </li>
      </ul>
      <h2>Nessuna garanzia</h2>
      <p>
        Traghetto è software libero distribuito con licenza GNU Affero General Public License v3.0,
        senza alcuna garanzia. Tieni una tua copia di backup dei calendari importanti.
      </p>
      <h2>Modifiche</h2>
      <p>
        L&apos;operatore può modificare o interrompere questa installazione in qualsiasi momento.
      </p>
    </Page>
  );
}
