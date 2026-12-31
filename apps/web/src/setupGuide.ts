import type { ProviderId } from "@traghetto/shared";
import { language } from "./strings";

// Step-by-step provider registration guides shown in the setup wizard (ADR 0005).
// Kept as data so they can be localized and reviewed in one place.

export interface GuideStep {
  text: string;
  link?: { label: string; href: string };
  /** Show this installation's redirect URI with a copy button. */
  showRedirectUri?: boolean;
  /** Show this installation's public page URLs (home, privacy, terms) and its domain. */
  showPublicUrls?: boolean;
}

export interface ProviderGuide {
  title: string;
  intro: string;
  steps: GuideStep[];
  clientIdLabel: string;
  clientIdPlaceholder: string;
  clientSecretLabel: string;
  /** Microsoft only: optional tenant field. */
  tenantLabel?: string;
  notes: string[];
  /** Microsoft only: a message for the IT department, for users who cannot register apps. */
  itRequest?: (redirectUri: string) => string;
}

const en: Record<ProviderId, ProviderGuide> = {
  microsoft: {
    title: "Microsoft 365",
    intro:
      "Register Traghetto as an application in Microsoft Entra ID. For a work calendar, register it in your organization's directory. If you are not allowed to, ask your IT department with the message below the steps.",
    steps: [
      {
        text: "Open App registrations in the Microsoft Entra admin center and choose New registration.",
        link: {
          label: "Open App registrations",
          href: "https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade",
        },
      },
      {
        text: 'Name it "Traghetto". Under Supported account types, choose "Accounts in this organizational directory only" if you will only connect accounts from that directory (recommended for a work account), or "Accounts in any organizational directory and personal Microsoft accounts" otherwise.',
      },
      {
        text: 'Under Redirect URI select the platform "Web" and paste this address exactly:',
        showRedirectUri: true,
      },
      {
        text: 'Select Register. On the Overview page copy "Application (client) ID" into the first field below. If you chose "this organizational directory only", also copy "Directory (tenant) ID" into the tenant field.',
      },
      {
        text: 'Open Certificates & secrets, choose New client secret, then copy the secret "Value" (not the "Secret ID") into the second field below. Note the expiry date: you will need a new secret before it expires.',
      },
    ],
    clientIdLabel: "Application (client) ID",
    clientIdPlaceholder: "00000000-0000-0000-0000-000000000000",
    clientSecretLabel: "Client secret value",
    tenantLabel: "Directory (tenant) ID — only for single-tenant registrations",
    notes: [
      "Your organization may require an administrator to approve Traghetto before you can connect a work account. If sign-in reports that admin approval is required, ask your IT department; Traghetto cannot bypass this.",
      "Registering the app in another directory usually does not help: by default, Microsoft requires an administrator of your organization to approve calendar access.",
    ],
    itRequest: (redirectUri) => `Hello,

I would like to connect my work calendar to Traghetto, an open-source calendar synchronization app (https://github.com/BuildBandits/traghetto) that runs on a self-hosted installation. Could you create an app registration for it in Microsoft Entra ID?

- Name: Traghetto
- Supported account types: accounts in this organizational directory only (single tenant)
- Redirect URI (platform "Web"): ${redirectUri}
- Microsoft Graph delegated permissions, with admin consent: Calendars.ReadWrite, offline_access, openid, profile
- A client secret

The permissions are delegated: the app acts as the signed-in user and has no access of its own to other mailboxes. You can also limit it to my account with "Assignment required" in the enterprise application.

Please send me the application (client) ID and the directory (tenant) ID, and the client secret value with its expiry date through a secure channel.

Thank you`,
  },
  google: {
    title: "Google Calendar",
    intro:
      "Create an OAuth client in a Google Cloud project you own. A free Google account is enough; no billing is needed.",
    steps: [
      {
        text: "Create a Google Cloud project (or pick an existing one).",
        link: {
          label: "Create a project",
          href: "https://console.cloud.google.com/projectcreate",
        },
      },
      {
        text: "Enable the Google Calendar API for that project.",
        link: {
          label: "Google Calendar API",
          href: "https://console.cloud.google.com/apis/library/calendar-json.googleapis.com",
        },
      },
      {
        text: 'Open Google Auth Platform and choose Get started. Enter "Traghetto" as the app name and your e-mail address, choose the audience "External", and finish.',
        link: {
          label: "Google Auth Platform",
          href: "https://console.cloud.google.com/auth/overview",
        },
      },
      {
        text: 'Open Clients, choose Create client, select the type "Web application", and add this address under Authorized redirect URIs:',
        link: { label: "OAuth clients", href: "https://console.cloud.google.com/auth/clients" },
        showRedirectUri: true,
      },
      {
        text: "Select Create, then copy the Client ID and Client secret into the fields below.",
      },
      {
        text: "Open Branding and fill in the app home page, privacy policy and terms of service links with these pages of your installation, and add its domain under Authorized domains. Do not upload a logo: a logo makes Google require brand verification.",
        link: { label: "Branding", href: "https://console.cloud.google.com/auth/branding" },
        showPublicUrls: true,
      },
      {
        text: 'Open Audience and choose Publish app so the status becomes "In production". This step is required: in Testing mode only listed test users can sign in, and access expires after 7 days.',
        link: { label: "Audience", href: "https://console.cloud.google.com/auth/audience" },
      },
    ],
    clientIdLabel: "Client ID",
    clientIdPlaceholder: "123456789012-abc123.apps.googleusercontent.com",
    clientSecretLabel: "Client secret",
    notes: [
      'Publishing matters: while the app is in "Testing", Google expires access after 7 days and synchronization stops.',
      'Because your app is not verified by Google, the sign-in page shows "Google hasn\'t verified this app". This is expected for a personal installation: choose Advanced, then continue to Traghetto.',
    ],
  },
};

const it: Record<ProviderId, ProviderGuide> = {
  microsoft: {
    title: "Microsoft 365",
    intro:
      "Registra Traghetto come applicazione in Microsoft Entra ID. Per un calendario di lavoro, registrala nella directory della tua organizzazione. Se non ti è consentito, chiedi al reparto IT con il messaggio che trovi sotto i passaggi.",
    steps: [
      {
        text: "Apri «App registrations» nel Microsoft Entra admin center e scegli «New registration».",
        link: {
          label: "Apri App registrations",
          href: "https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade",
        },
      },
      {
        text: "Chiamala «Traghetto». In «Supported account types» scegli «Accounts in this organizational directory only» se collegherai solo account di quella directory (consigliato per un account di lavoro), altrimenti «Accounts in any organizational directory and personal Microsoft accounts».",
      },
      {
        text: "In «Redirect URI» seleziona la piattaforma «Web» e incolla esattamente questo indirizzo:",
        showRedirectUri: true,
      },
      {
        text: "Seleziona «Register». Nella pagina «Overview» copia «Application (client) ID» nel primo campo qui sotto. Se hai scelto «this organizational directory only», copia anche «Directory (tenant) ID» nel campo del tenant.",
      },
      {
        text: "Apri «Certificates & secrets», scegli «New client secret» e copia il «Value» del secret (non il «Secret ID») nel secondo campo qui sotto. Annota la scadenza: dovrai creare un nuovo secret prima che scada.",
      },
    ],
    clientIdLabel: "Application (client) ID",
    clientIdPlaceholder: "00000000-0000-0000-0000-000000000000",
    clientSecretLabel: "Valore del client secret",
    tenantLabel: "Directory (tenant) ID: solo per registrazioni single-tenant",
    notes: [
      "La tua organizzazione può richiedere che un amministratore approvi Traghetto prima di poter collegare un account di lavoro. Se l'accesso segnala che serve l'approvazione di un amministratore, rivolgiti al tuo reparto IT: Traghetto non può aggirare questo controllo.",
      "Registrare l'app in un'altra directory di solito non aiuta: per impostazione predefinita Microsoft richiede che un amministratore della tua organizzazione approvi l'accesso ai calendari.",
    ],
    itRequest: (redirectUri) => `Buongiorno,

vorrei collegare il mio calendario di lavoro a Traghetto, un'app open source per la sincronizzazione dei calendari (https://github.com/BuildBandits/traghetto) che gira su un'installazione self-hosted. Potete creare una app registration in Microsoft Entra ID?

- Nome: Traghetto
- Supported account types: solo account di questa directory (single tenant)
- Redirect URI (piattaforma «Web»): ${redirectUri}
- Permessi delegati Microsoft Graph, con consenso dell'amministratore: Calendars.ReadWrite, offline_access, openid, profile
- Un client secret

I permessi sono delegati: l'app agisce come l'utente che ha eseguito l'accesso e non ha un accesso proprio ad altre caselle. Potete anche limitarla al mio account con «Assignment required» nella enterprise application.

Vi chiedo di inviarmi l'Application (client) ID e il Directory (tenant) ID e, tramite un canale sicuro, il valore del client secret con la sua scadenza.

Grazie`,
  },
  google: {
    title: "Google Calendar",
    intro:
      "Crea un client OAuth in un progetto Google Cloud di tua proprietà. Basta un account Google gratuito, non serve la fatturazione.",
    steps: [
      {
        text: "Crea un progetto Google Cloud (o scegline uno esistente).",
        link: { label: "Crea un progetto", href: "https://console.cloud.google.com/projectcreate" },
      },
      {
        text: "Abilita la Google Calendar API per quel progetto.",
        link: {
          label: "Google Calendar API",
          href: "https://console.cloud.google.com/apis/library/calendar-json.googleapis.com",
        },
      },
      {
        text: "Apri «Google Auth Platform» e scegli «Get started». Inserisci «Traghetto» come nome dell'app e il tuo indirizzo e-mail, scegli il pubblico «External» e completa.",
        link: {
          label: "Google Auth Platform",
          href: "https://console.cloud.google.com/auth/overview",
        },
      },
      {
        text: "Apri «Clients», scegli «Create client», seleziona il tipo «Web application» e aggiungi questo indirizzo in «Authorized redirect URIs»:",
        link: { label: "Client OAuth", href: "https://console.cloud.google.com/auth/clients" },
        showRedirectUri: true,
      },
      {
        text: "Seleziona «Create», poi copia Client ID e Client secret nei campi qui sotto.",
      },
      {
        text: "Apri «Branding» e inserisci come home page, informativa privacy e termini di servizio queste pagine della tua installazione, e aggiungi il suo dominio in «Authorized domains». Non caricare un logo: con un logo Google richiede la verifica del brand.",
        link: { label: "Branding", href: "https://console.cloud.google.com/auth/branding" },
        showPublicUrls: true,
      },
      {
        text: "Apri «Audience» e scegli «Publish app», così lo stato diventa «In production». È obbligatorio: in modalità «Testing» possono accedere solo gli utenti di test indicati e l'accesso scade dopo 7 giorni.",
        link: { label: "Audience", href: "https://console.cloud.google.com/auth/audience" },
      },
    ],
    clientIdLabel: "Client ID",
    clientIdPlaceholder: "123456789012-abc123.apps.googleusercontent.com",
    clientSecretLabel: "Client secret",
    notes: [
      "La pubblicazione è importante: finché l'app è in «Testing», Google fa scadere l'accesso dopo 7 giorni e la sincronizzazione si ferma.",
      "Dato che la tua app non è verificata da Google, la pagina di accesso mostra «Google non ha verificato questa app». Per un'installazione personale è normale: scegli «Avanzate» e prosegui verso Traghetto.",
    ],
  },
};

/** Guides in the current language. */
export function guides(): Record<ProviderId, ProviderGuide> {
  return language === "it" ? it : en;
}
