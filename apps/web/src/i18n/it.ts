import type { Strings } from "./en";

/** Italian UI strings. Typed against the English shape, so a missing or extra key fails typecheck. */
export const it: Strings = {
  appName: "Traghetto",
  loading: "Caricamento…",
  nav: {
    overview: "Panoramica",
    accounts: "Account",
    profiles: "Profili",
    activity: "Attività",
    conflicts: "Conflitti",
    report: "Report",
    settings: "Impostazioni",
  },
  profilesTitle: "Profili di sincronizzazione",
  notFound: {
    title: "Pagina non trovata",
    text: "Il traghetto si è arenato: questa pagina non è su nessuna mappa.",
    home: "Torna a Traghetto",
    imageAlt:
      "Il traghetto del logo e il suo calendario, che mostra 404, arenati accanto a un'isoletta deserta",
  },
  website: { label: "Sito di Traghetto", url: "https://traghetto.buildbandits.com/it/" },
  help: { label: "Aiuto", url: "https://traghetto.buildbandits.com/it/docs/" },
  theme: { label: "Tema", system: "Sistema", light: "Chiaro", dark: "Scuro" },
  signOut: "Esci",
  account: {
    owner: "Proprietario",
    member: "Membro",
    menu: "Menu",
  },
  notImplemented: "Non ancora disponibile.",
  overviewIntro:
    "Inizia da Account: configura Microsoft 365 e Google una volta sola, poi collega entrambi gli account.",
  apiStatus: "Stato dell'API",
  apiChecking: "Verifica in corso…",
  apiUnreachable: "L'API di Traghetto non è raggiungibile.",
  signIn: {
    title: "Accedi",
    password: "Password",
    submit: "Accedi",
    failed: "Accesso non riuscito. Controlla la password.",
    locked: "Troppi tentativi falliti. Attendi 15 minuti e riprova.",
    code: "Codice",
    codeHelp: "Dall'app di autenticazione, oppure uno dei codici di recupero.",
    codeFailed: "Codice errato o già usato.",
    passkey: "Accedi con una passkey",
    passkeyInstead: "Usa invece una passkey",
    passkeyFailed: "La passkey non è stata accettata, oppure la richiesta è stata annullata.",
    or: "oppure",
    recoveryHelp: "Uno dei tuoi codici di recupero.",
    noPasskeySupport: "Questo browser non supporta le passkey. Usane uno che le supporta.",
  },
  setup: {
    secretsTitle: "Completa l'installazione",
    secretsIntro: "A questa installazione mancano dei secret obbligatori:",
    secretHelp: {
      ENCRYPTION_KEY:
        "almeno 32 caratteri casuali, usati per cifrare le credenziali salvate. Generane uno con `openssl rand -base64 32`.",
      ADMIN_PASSWORD: "la password con cui accederai (almeno 12 caratteri).",
    },
    secretsHow:
      "Aggiungili nella dashboard di Cloudflare (Workers → traghetto → Settings → Variables and Secrets, tipo Secret) oppure con Wrangler:",
    copy: "Copia",
    copied: "Copiato",
    itRequest: "Non puoi registrare applicazioni?",
    itRequestHint:
      "Invia questo messaggio al reparto IT, poi inserisci qui sotto i valori che ti forniscono.",
    itRequestIcs:
      "Richiesta rifiutata? Copia un calendario pubblicato, a senso unico, con un link calendario",
    save: "Salva",
    keepSecret: "Lascia vuoto per mantenere il secret salvato",
    publicUrls: {
      home: "Home page",
      privacy: "Informativa privacy",
      terms: "Termini di servizio",
      domain: "Dominio autorizzato",
    },
    cancel: "Annulla",
    change: "Modifica la registrazione dell'app",
    invalidFormat:
      "Il client ID o il secret non hanno il formato previsto. Controlla di aver copiato i valori giusti.",
    saveFailed: "Salvataggio non riuscito. Riprova.",
    configuredWith: (clientId: string, source: string | null, tenantId: string | null) =>
      `Registrazione dell'app: ${clientId}${tenantId ? ` (tenant ${tenantId})` : ""}${source === "environment" ? " (dai secret di ambiente)" : ""}`,
  },
  accounts: {
    askOwner: (provider: string) =>
      `${provider} non è ancora configurato su questa installazione. Chiedi al proprietario di configurarlo, poi collega qui il tuo account.`,
    loadFailed: "Impossibile caricare gli account.",
    connectHint:
      "Collega con il permesso di leggere e modificare gli eventi. Dopo puoi mettere l'account in sola lettura.",
    connect: (provider: string) => `Collega ${provider}`,
    connectFailed: "Impossibile avviare l'accesso. Riprova.",
    connected: (provider: string) => `Account ${provider} collegato.`,
    connectAnother: "Collega un altro account",
    reconnect: "Ricollega",
    setUp: "Configura",
    setUpLabel: (provider: string) => `Configura ${provider}`,
    setupHint: "Serve prima la registrazione di un'app: circa 10 minuti, una volta sola.",
    state: {
      connected: "Collegato",
      expired: "Da ricollegare",
      none: "Non collegato",
      setup: "Da configurare",
    },
    readOnly: "sola lettura",
    readWrite: "lettura e scrittura",
    primary: "principale",
    reauthBadge: "accesso scaduto",
    reauth: "L'accesso a questo account è scaduto o è stato revocato. Ricollegalo.",
    showCalendars: "Mostra calendari",
    hideCalendars: "Nascondi calendari",
    calendarsFailed: "Impossibile caricare i calendari. Riprova più tardi.",
    disconnect: "Scollega",
    disconnectConfirm: "Scollegare questo account? Nessun profilo di sincronizzazione lo usa.",
    disconnectDeletes: (n: number) =>
      n === 1
        ? "Scollegandolo cancelli anche il profilo di sincronizzazione che usa questo account:"
        : `Scollegandolo cancelli anche i ${n} profili di sincronizzazione che usano questo account:`,
    disconnectKeeps:
      "Gli eventi già copiati restano nei calendari. Puoi ricollegare l'account in seguito.",
    disconnectYes: "Scollega",
    madeReadOnly: "Ora in sola lettura. I profili che scrivono su questo account sono in pausa.",
    changeFailed: "Impossibile cambiare l'accesso. Riprova.",
    accessLabel: "Accesso",
    madeWritable: "Ora in lettura e scrittura. Riavvia i profili in pausa da Profili.",
    readOnlyHint:
      "Solo sorgente: i profili che scrivono qui restano in pausa. Per tornare indietro potrebbe servire un nuovo accesso all'account.",
    oauthErrors: {
      authorization_denied: "L'accesso è stato annullato o il permesso è stato negato.",
      missing_permissions:
        "I permessi sul calendario non sono stati concessi. Ricollega l'account e consenti tutti i permessi richiesti.",
      invalid_state: "Il link di accesso è scaduto o è già stato usato. Ricomincia.",
      authentication_required: "La sessione di Traghetto è terminata. Accedi e ricomincia.",
      instance_not_configured: "Questo servizio non è ancora configurato.",
      default: "Collegamento dell'account non riuscito. Riprova.",
    },
  },
  ics: {
    title: "Link calendario (ICS)",
    intro:
      "Copia gli eventi da un calendario pubblicato, senza registrare un'applicazione né accedere a un account. Sola lettura: può essere solo la sorgente di un profilo a senso unico.",
    outlookTitle: "Dove trovare il link in Outlook",
    outlookSteps: [
      "Apri Outlook sul web, vai al calendario e seleziona Impostazioni (l'ingranaggio).",
      "Seleziona Calendario, poi Calendari condivisi.",
      "In «Pubblica un calendario» scegli il calendario e il livello con tutti i dettagli, poi seleziona Pubblica.",
      "Copia il link ICS, non quello HTML, e incollalo qui sotto.",
    ],
    outlookNotes: [
      "La finestra di condivisione e autorizzazioni, che chiede un indirizzo e-mail, non è il posto giusto: condivide con una persona e non fornisce un link.",
      "Se «Pubblica un calendario» non c'è, probabilmente la tua organizzazione ha disattivato la pubblicazione: solo il reparto IT può consentirla.",
    ],
    name: "Nome del calendario",
    link: "Link ICS",
    start: "Aggiungi un link",
    another: "Aggiungi un altro link",
    add: "Aggiungi calendario",
    checking: "Controllo del link…",
    found: (n: number) =>
      n === 1
        ? "Calendario aggiunto: 1 evento trovato."
        : `Calendario aggiunto: ${n} eventi trovati.`,
    notes: [
      "Chiunque abbia il link può leggere il calendario. Traghetto lo salva cifrato e non lo mostra più. Verifica che la tua organizzazione consenta la pubblicazione.",
      "Le modifiche arrivano quando chi pubblica aggiorna il link: possono servire da pochi minuti ad alcune ore.",
      "Non aggiungere il link di un calendario in cui Traghetto copia eventi.",
    ],
    replace: "Sostituisci link",
    replaceSave: "Salva nuovo link",
    replaced: (n: number) =>
      n === 1 ? "Link sostituito: 1 evento trovato." : `Link sostituito: ${n} eventi trovati.`,
    rowHint: "Sempre in sola lettura: solo sorgente di profili a senso unico.",
    errors: {
      invalid_request: "Inserisci un nome e un link pubblico https (o webcal).",
      feed_unavailable:
        "Nessun calendario a questo link. Controlla che sia il link ICS e che il calendario sia ancora pubblicato.",
      feed_invalid: "Il link risponde, ma non con un calendario completo in formato ICS.",
      default: "Impossibile leggere il link in questo momento. Riprova più tardi.",
    },
  },
  overview: {
    loadFailed: "Impossibile caricare la panoramica.",
    welcomeTitle: "Benvenuto in Traghetto",
    goToAccounts: "Configura gli account",
    open: "Apri",
    attention: {
      needs_preview: (name: string) => `«${name}» richiede un'anteprima prima di poter partire.`,
      confirm_deletes: (name: string) =>
        `«${name}» si è fermato prima di cancellare molte copie: conferma o mettilo in pausa.`,
      reconnect: (name: string) => `«${name}» aspetta che un account venga ricollegato.`,
      problem: (name: string) => `«${name}» ha avuto un problema nell'ultima sincronizzazione.`,
      stale: (name: string) => `«${name}» non viene eseguito da un po'.`,
    },
    reconnect: (account: string) => `Ricollega ${account}: l'accesso è scaduto o è stato revocato.`,
    statProfiles: "Profili di sincronizzazione",
    statProfilesDetail: (running: number, other: number) =>
      `${running} sincronizzati · ${other} da controllare o in pausa`,
    statAccounts: "Account",
    statAccountsOk: "Tutti collegati",
    statAccountsReconnect: (n: number) => `${n} da ricollegare`,
    statDay: "Ultime 24 ore",
    statDayDetail: (failures: number) =>
      `modifiche copiate · ${failures} sincronizzazioni non riuscite`,
    allProfiles: "Tutti i profili",
    recentActivity: "Attività recente",
    allActivity: "Tutte le attività",
    lastRun: (when: string) => `ultima sincronizzazione ${when}`,
    changes: (c: number, u: number, d: number) =>
      c + u + d === 0 ? "Nessuna modifica" : `${c} creati · ${u} aggiornati · ${d} cancellati`,
    state: {
      needs_preview: "Anteprima richiesta",
      confirm_deletes: "Conferma cancellazioni",
      reconnect: "Ricollega account",
      problem: "Problema",
      stale: "Ferma",
      paused: "In pausa",
      in_sync: "Sincronizzato",
    },
  },
  profiles: {
    loadFailed: "Impossibile caricare i profili di sincronizzazione.",
    none: "Ancora nessun profilo di sincronizzazione.",
    create: "Nuovo profilo di sincronizzazione",
    createButton: "Nuovo",
    defaultName: "Lavoro verso famiglia",
    name: "Nome",
    source: "Copia da",
    sourceAccount: "Account di origine",
    sourceCalendar: "Calendario di origine",
    destination: "Copia in",
    destinationAccount: "Account di destinazione",
    destinationCalendar: "Calendario di destinazione",
    chooseCalendar: "Scegli un calendario",
    pickCalendars: "Scegli entrambi i calendari.",
    needAccounts:
      "La destinazione deve essere un account dell'altro servizio collegato in scrittura. Collegalo prima in Account.",
    providerName: { microsoft: "Microsoft 365", google: "Google", ics: "Link calendario (ICS)" },
    pastDays: "Giorni nel passato (0–365)",
    futureDays: "Giorni nel futuro (1–365)",
    privateEvents: "Eventi privati",
    privateBusy: "Mostra come «Occupato»",
    privateSkip: "Non copiare",
    privateCopy: "Copia l'oggetto",
    birthdays: "Compleanni Google",
    birthdaysNote:
      "Google segna ogni compleanno come privato e non permette di cambiarlo: per questo i compleanni hanno una scelta a parte.",
    privateCopiesOn: (calendar: string) => `Segna come private le copie in «${calendar}»`,
    privateCopiesNote:
      "Chi vede un calendario segnato così, per esempio un responsabile, vede solo l'orario delle copie.",
    privateCopiesTwoWayNote:
      "In un profilo a due vie, se lo disattivi in seguito le copie esistenti restano private.",
    prefix: "Prefisso dell'oggetto (facoltativo)",
    skipDeclined: "Salta le riunioni che ho rifiutato",
    copyLocation: "Copia il luogo",
    occurrencesNote:
      "Le copie contengono oggetto e orari, e il luogo se lo attivi; mai partecipanti, descrizioni o link alle riunioni. Traghetto modifica o cancella solo le copie che ha creato.",
    save: "Crea profilo",
    createFailed: "Impossibile creare il profilo.",
    actionFailed: "Operazione non riuscita. Riprova.",
    windowLabel: (past: number, future: number) =>
      `Finestra: ${past} giorni indietro, ${future} giorni avanti`,
    every: (minutes: number) =>
      minutes < 60
        ? `ogni ${minutes} minuti`
        : minutes === 60
          ? "ogni ora"
          : minutes === 1440
            ? "una volta al giorno"
            : `ogni ${minutes / 60} ore`,
    disabled: "Non attivo",
    health: {
      unknown: "Attivo",
      healthy: "Attivo · tutto bene",
      degraded: "Attivo · problemi",
      reauth_required: "Ricollega un account",
      paused: "In pausa",
    },
    bulkDelete:
      "L'ultima sincronizzazione avrebbe cancellato molte copie insieme, quindi si è fermata. Conferma solo se te lo aspetti (per esempio se hai svuotato o accorciato il calendario di origine).",
    confirmDeletes: "Cancella queste copie",
    emptyFeed:
      "Il link calendario non contiene più nessun evento, quindi il profilo si è fermato prima di cancellare le copie. Se non hai svuotato il calendario, pubblicalo di nuovo e usa Sostituisci link in Account. Se confermi, le copie degli eventi futuri e delle serie ancora in corso vengono cancellate, a meno che il profilo conservi le copie.",
    problem: (reason: string) =>
      reason === "feed_unavailable"
        ? "Il link calendario non funziona più. Pubblica di nuovo il calendario, poi usa Sostituisci link in Account."
        : reason === "feed_invalid"
          ? "Il link calendario non ha restituito un calendario completo. Nulla è stato modificato; Traghetto riprova più tardi."
          : `Problema nell'ultima sincronizzazione: ${reason}`,
    stale: (minutes: number) =>
      `Nessuna sincronizzazione eseguita da ${minutes} minuti. Se continua, controlla Attività e i log di Cloudflare.`,
    lastRun: "Ultima sincronizzazione",
    lastSuccess: "Ultima sincronizzazione completa",
    preview: "Anteprima",
    runNow: "Esegui ora",
    runAll: (n: number) => `Esegui tutti (${n})`,
    running: "In esecuzione…",
    queued: "In coda…",
    runProgress: (status: "queued" | "running", seconds: number, typical: number | null) =>
      `${status === "queued" ? "In attesa di partire" : "In esecuzione"} · ${seconds} s` +
      (typical ? ` (di solito circa ${typical} s)` : ""),
    runFinished: "Esecuzione completata.",
    runStalled: "L'esecuzione non è ancora partita. Riprova Esegui ora tra poco.",
    pause: "Metti in pausa",
    enable: "Avvia la sincronizzazione",
    needTwoAccounts:
      "Un nuovo profilo richiede due account collegati di tipo diverso: uno da cui copiare e uno in lettura e scrittura in cui copiare. Collegali in Account.",
    noWritableAccount:
      "Nessun account collegato consente la scrittura, quindi nessun profilo può copiare eventi. In Account metti almeno un account in lettura e scrittura.",
    readOnlyBlocked:
      "In pausa: un account su cui questo profilo scrive è in sola lettura. Mettilo in lettura e scrittura in Account per avviarlo.",
    delete: "Elimina profilo",
    previewFirst:
      "Mostra l'anteprima prima di avviare. Eliminare un profilo non cancella le copie già fatte.",
    previewSummary: (c: number, u: number, r: number, same: number) =>
      `Verrebbero creati ${c}, aggiornati ${u}, rimossi ${r}; ${same} già allineati.`,
    toVerify: (n: number) =>
      `${n} copie non hanno più una sorgente nella finestra e verranno verificate una per una.`,
    skipped: "Saltati",
    skipReasons: {
      cancelled: "annullati",
      declined: "rifiutati",
      free: "liberi",
      all_day: "giornata intera",
      private: "privati",
      birthday: "compleanni",
      series_master: "serie",
      unsupported_recurrence: "ripetizione non supportata",
      unknown_zone: "fuso orario sconosciuto",
      copy: "copie di Traghetto",
    },
    previewBulk: "Applicando ora verrebbero cancellate molte copie: ti verrà chiesta conferma.",
    findDuplicates: "Trova doppioni",
    findDuplicatesHelp:
      "Per calendari che contengono già copie fatte da un altro strumento. Abbina oggetto e orari uguali; nulla cambia finché non confermi.",
    tools: "Strumenti",
    findDuplicatesButton: "Cerca",
    deleteHelp:
      "Ferma il profilo per sempre. Le copie che ha fatto restano, oppure puoi rimuoverle insieme.",
    deleteButton: "Elimina",
    moreInfo: "Maggiori informazioni",
    wizardSteps: "Passi",
    wizard: ["Calendari", "Cosa copiare", "Privacy", "Frequenza", "Crea"],
    back: "Indietro",
    next: (step: string) => `Avanti: ${step}`,
    wizardAfter:
      "Dopo averlo creato, mostra una volta l'anteprima e poi avvia la sincronizzazione.",
    deleteKeepsCopies: "Le copie già fatte restano nel calendario di destinazione.",
    deleteTitle: "Eliminare questo profilo?",
    deleteCopies: (n: number | null) =>
      n === null
        ? "Rimuovi anche le copie create da questo profilo"
        : `Rimuovi anche le copie create da questo profilo (${n})`,
    deleteCopiesHelp:
      "Vengono cancellati solo gli eventi creati da Traghetto e ancora marcati come copie, anche fuori dalla finestra; gli originali non vengono mai toccati. Con molti eventi servono alcuni minuti.",
    deleteCopiesReadOnly:
      "Non disponibile: un account su cui questo profilo scrive è in sola lettura. Mettilo prima in lettura e scrittura in Account.",
    deleteWithCopies: "Elimina profilo e copie",
    removingBadge: "In rimozione",
    removingLeft: (n: number) =>
      `Rimozione delle copie in background: ne restano ${n}. Il profilo sparisce a lavoro finito.`,
    removingFailed: (reason: string) => `Rimozione interrotta (${reason}); riprova fra 30 minuti.`,
    removeNow: "Elimina subito, lascia le copie rimaste",
    removeNowHelp: "Le copie non ancora rimosse restano nel calendario.",
    stepPreviewTitle: "Passo 1 di 2: mostra l'anteprima",
    stepPreviewText:
      "L'anteprima mostra cosa verrà creato, modificato o rimosso prima di scrivere qualsiasi cosa. Poi avvia il profilo.",
    startHint:
      "Mostra prima l'anteprima. Avvia diventa disponibile dopo che hai visto cosa cambierà.",
    recurrence: "Eventi ricorrenti",
    recurrenceSeries: "Copia come serie",
    recurrenceOccurrences: "Copia ogni occorrenza",
    seriesSummary: (create: number, update: number) =>
      `Serie ricorrenti: ${create} da creare, ${update} da aggiornare (gli schemi non convertibili vengono copiati come occorrenze).`,
    seriesUnchecked: (n: number) =>
      `Altre ${n} serie ricorrenti verranno controllate durante la sincronizzazione.`,
    edit: "Modifica",
    twoWay:
      "Bidirezionale: modifiche e cancellazioni su uno dei due calendari vengono applicate all'altro",
    twoWayNote:
      "Vengono copiati anche gli eventi già presenti nell'altro calendario. Le riunioni organizzate da altri non vengono mai modificate né cancellate. Controlla l'anteprima prima di avviare.",
    twoWaySummary: (p: {
      onA: number;
      onB: number;
      nameA: string;
      nameB: string;
      updates: number;
      conflicts: number;
      same: number;
    }) =>
      `Verrebbero creati ${p.onB} in ${p.nameB} e ${p.onA} in ${p.nameA}, aggiornate ${p.updates} coppie (${p.conflicts} conflitti); ${p.same} già allineati.`,
    newIn: (name: string) => `Nuovi in ${name}`,
    interval: "Controlla le modifiche",
    editNote:
      "Salvando queste modifiche il profilo va in pausa: rifai l'anteprima e poi riavvialo. Le copie esistenti vengono aggiornate alle nuove impostazioni.",
    duplicatesIntro: (pairs: number, unmatched: number) =>
      `${pairs} copie hanno un evento identico già presente nella destinazione (stesso oggetto e orari). ${unmatched} copie non hanno corrispondenze.`,
    adoptExplain:
      "Adottando, l'evento esistente resta e la copia di Traghetto viene rimossa. Da quel momento Traghetto aggiorna l'evento esistente quando cambia la sorgente, sostituendone note e promemoria. Nient'altro viene toccato.",
    recurringExisting: "parte di una serie ricorrente",
    adoptSelected: (n: number) => `Adotta ${n} selezionati`,
    adopted: (n: number) => `${n} eventi adottati.`,
  },
  security: {
    title: "Sicurezza",
    twoStepOn: "Accesso in due passi attivo",
    passkeysCount: (n: number) =>
      n === 1 ? "1 passkey. Aggiungine una su ogni dispositivo che usi." : `${n} passkey.`,
    totpOn: "Codice richiesto dopo la password.",
    passwordOff: "Disattiva l'accesso con password",
    passwordNeedsPasskey: "Prima aggiungi una passkey. Poi potranno accedere solo le passkey.",
    intro:
      "Un secondo passo dopo la password protegge i calendari che questa installazione può raggiungere.",
    loadFailed: "Impossibile caricare i metodi di accesso.",
    failed: "Non ha funzionato. Riprova.",
    signInAgain: "Sono passati i 15 minuti. Conferma di nuovo che sei tu qui sopra.",
    totp: "App di autenticazione",
    totpHelp:
      "Un codice di 6 cifre da un'app come Microsoft Authenticator, Google Authenticator o 1Password.",
    on: "Attiva",
    setUp: "Configura",
    remove: "Rimuovi",
    replace: "Sostituisci",
    replacing:
      "Inquadra il codice con la nuova app e inserisci un codice generato da lei. Fino ad allora l'app attuale continua a funzionare.",
    replaced: "La nuova app è attiva. I codici di recupero restano gli stessi.",
    scan: "Inquadra questo codice QR con l'app di autenticazione, poi inserisci il codice che mostra.",
    manual: "Oppure inserisci questa chiave a mano:",
    qrLabel: "Codice QR per l'app di autenticazione",
    code: "Codice",
    confirm: "Attiva",
    recoveryCodes: "Codici di recupero",
    recoveryLeft: (n: number) =>
      `${n} su 10 rimasti. Ognuno vale una volta, al posto del secondo passo.`,
    newCodes: "Crea nuovi codici",
    codesTitle: "Salva ora i codici di recupero",
    codesHelp:
      "Non verranno mostrati di nuovo. Ogni codice ti fa accedere una volta se perdi il telefono. I nuovi codici sostituiscono i vecchi.",
    saved: "Li ho salvati",
    passkeys: "Passkey",
    passkeysHelp:
      "Accedi con impronta, volto o PIN del dispositivo, senza password. Consigliato. Aggiungine una su ogni dispositivo che usi.",
    passkeyDates: (created: string, used: string | null) =>
      used ? `Aggiunta il ${created} · ultimo uso ${used}` : `Aggiunta il ${created} · mai usata`,
    passkeyName: "Nome della nuova passkey",
    passkeyNamePlaceholder: "Portatile di lavoro",
    passkeyDefault: "Passkey",
    addPasskey: "Aggiungi passkey",
    confirmFirst: "Conferma che sei tu per cambiare i metodi di accesso.",
    confirmWindow: "Le modifiche restano sbloccate per 15 minuti.",
    confirmPasskey: "Conferma con passkey",
    confirmAction: "Conferma che sei tu per continuare.",
    confirmButton: "Conferma",
    confirmCode: "Usa un codice",
    confirmCodePlaceholder: "Codice",
    confirmCodeLabel: "Codice dell'app o di recupero",
    createPasskey: "Crea passkey",
    enrollTitle: "Configura un secondo passo",
    enrollIntro:
      "L'accesso con password richiede sempre un secondo passo. Aggiungi una passkey (consigliata) o un'app di autenticazione per continuare.",
    noPasskeySupport: "Questo browser non supporta le passkey.",
    password: "Accesso con password",
    passwordOnHelp:
      "La password dell'installazione funziona ancora, seguita da un secondo passo. Disattivala quando hai una passkey.",
    passwordOffHelp:
      "Funzioneranno solo le passkey. Chi controlla l'account Cloudflare può sempre azzerare l'accesso (vedi la guida self-hosting).",
    off: "Disattivata",
    turnOff: "Disattiva",
    turnOn: "Attiva",
    otherSessions: "Sessioni",
    sessionsHelp:
      "Browser e dispositivi collegati a questo account. Disconnetti quelli che non riconosci.",
    thisBrowser: "Questo browser",
    browserOn: (browser: string, os: string) => `${browser} su ${os}`,
    unknownDevice: "Browser sconosciuto",
    lastActive: (when: string) => `attivo ${when}`,
    signedInAt: (when: string) => `Accesso ${when}`,
    signOutSession: "Disconnetti",
    otherSessionsHelp: "Esce da tutti gli altri browser e dispositivi. Questo resta connesso.",
    signOutOthers: "Esci da tutti gli altri",
    signedOutOthers: "Altre sessioni chiuse.",
  },
  landing: {
    headline: "I tuoi calendari Microsoft 365 e Google, sincronizzati.",
    intro:
      "Traghetto copia gli eventi tra Microsoft 365 e Google Calendar, così ogni calendario mostra quando sei impegnato.",
    points: [
      [
        "In una direzione o in entrambe",
        "Copia un calendario di lavoro in uno personale, oppure tieni sincronizzati due calendari tra loro.",
      ],
      [
        "Scegli tu cosa condividere",
        "Le copie riportano titolo e orari, e il luogo se lo scegli. Gli eventi privati possono diventare un semplice blocco occupato.",
      ],
      [
        "Anteprima prima di ogni modifica",
        "Ogni profilo parte da un'anteprima di cosa verrà creato, modificato o rimosso.",
      ],
      [
        "Self-hosted e open source",
        "Gira nell'account Cloudflare del proprietario o in un container (AGPL-3.0). I token degli account sono cifrati e restano in questa installazione.",
      ],
    ] as [string, string][],
    privacy: "Privacy",
    personalTitle: "Un'installazione personale",
    personalText:
      "Questa è un'installazione privata di Traghetto, gestita dal suo proprietario. Gli account sono solo su invito. Il progetto Traghetto non gestisce questa istanza e non ne vede i dati.",
    projectLinks: [
      ["Scopri Traghetto", "https://traghetto.buildbandits.com/it/"],
      ["Installa il tuo Traghetto", "https://traghetto.buildbandits.com/it/docs/self-hosting/"],
      ["Codice su GitHub", "https://github.com/BuildBandits/traghetto"],
    ] as [string, string][],
    terms: "Termini",
  },
  invite: {
    title: "Entra in Traghetto",
    intro:
      "Sei stato invitato in questa installazione di Traghetto. Scegli come appare il tuo nome, poi crea una passkey: da ora accedi con quella, senza password.",
    yourName: "Il tuo nome",
    join: "Crea passkey ed entra",
    passkeyName: "Prima passkey",
    invalid: "Questo link d'invito non è più valido. Chiedine uno nuovo.",
    noPasskeySupport:
      "Questo browser non supporta le passkey. Apri il link in un browser aggiornato.",
    failed: "Non ha funzionato. Riprova, oppure chiedi un nuovo link.",
  },
  people: {
    profileTitle: "Il tuo profilo",
    displayName: "Nome visualizzato",
    saveFailed: "Salvataggio non riuscito. Riprova.",
    title: "Persone",
    intro: "Ognuno in questa installazione ha i propri account, profili e impostazioni.",
    loadFailed: "Impossibile caricare le persone.",
    failed: "Non ha funzionato. Riprova.",
    invite: "Invita qualcuno",
    inviteName: "Il suo nome (facoltativo)",
    createLink: "Crea link",
    linkReady: "Link d'invito creato",
    linkHelp: (expires: string) =>
      `Invialo in privato. Funziona una volta, fino a ${expires}. Viene mostrato solo ora.`,
    done: "Fatto",
    unnamed: "Senza nome",
    unnamedInvite: "Invito",
    joined: (when: string) => `Entrato ${when}`,
    pending: "In attesa",
    expires: (when: string) => `Scade ${when}`,
    revoke: "Revoca",
    remove: "Rimuovi",
    removeExplain: (name: string) =>
      `Rimuovere ${name}? Viene disconnesso ovunque e i suoi profili vengono messi in pausa. Le copie già fatte restano nei calendari.`,
    removeConfirm: "Rimuovi",
  },
  settingsPage: {
    chooseTimeZone: "Scegli un fuso orario",
    retention: "Conserva l'attività per",
    retentionHelp: "Le esecuzioni e i conflitti più vecchi vengono eliminati.",
    days: (n: number) => `${n} giorni`,
    dataTitle: "I tuoi dati",
    dataHelp:
      "Esporta profili e impostazioni in JSON. Eliminare i dati dell'installazione non elimina mai eventi dai tuoi calendari.",
    export: "Esporta",
    exportFailed: "Esportazione non riuscita. Riprova.",
    deleteAll: "Elimina tutti i dati",
    deleteExplain:
      "Scollega i tuoi account (revocando l'accesso di Google) ed elimina profili, attività, conflitti e impostazioni. Gli eventi già nei calendari restano. Metodi di accesso e registrazioni delle app restano.",
    typeDelete: "Scrivi DELETE per confermare",
    deleteConfirm: "Elimina tutto",
    deleteFailed: "Eliminazione non riuscita, in tutto o in parte. Riprova.",
    language: "Lingua",
    timeZone: "Fuso orario",
    timeZoneHelp:
      "Usato per mostrare gli orari in Traghetto e scritto sulle copie nel calendario di destinazione. Se lo cambi, le copie esistenti vengono aggiornate una volta.",
    suggested: (tz: string) => `Non ancora salvato. Suggerito da questo browser: ${tz}.`,
    saved: "Salvato.",
    saveFailed: "Salvataggio non riuscito. Riprova.",
    notice:
      "Imposta il fuso orario prima di avviare una sincronizzazione, così le copie mostrano il fuso giusto.",
    detected: (tz: string) => `Questo browser usa ${tz}.`,
    useZone: (tz: string) => `Usa ${tz}`,
    otherZone: "Scegline un altro",
  },
  mailPage: {
    channelTitle: "Invio e-mail",
    channelHelp: "Come Traghetto invia i report. Puoi cambiarlo solo tu.",
    method: "Invia con",
    cloudflare: "Cloudflare Email Service",
    cloudflareMissing: "Serve il binding EMAIL facoltativo.",
    guideUrl: "https://traghetto.buildbandits.com/it/docs/self-hosting/email-sending/",
    guideLink: "Guida al self-hosting",
    smtp: "Server SMTP",
    from: "Mittente",
    host: "Server",
    port: "Porta",
    tls: "Sicurezza",
    tlsImplicit: "TLS (porta 465)",
    tlsStarttls: "STARTTLS (porta 587)",
    user: "Utente",
    password: "Password",
    passwordUnchanged: "Invariata",
    passwordKeep: "Lascia vuoto per mantenere la password salvata.",
    save: "Salva",
    testTo: "Invia una prova a",
    sendTest: "Invia e-mail di prova",
    testSent: "E-mail di prova inviata.",
    badge: {
      notSetUp: "Non configurato",
      notTested: "Da provare",
      ready: "Pronto",
      off: "Spento",
      pending: "Da confermare",
      active: "Attivo",
      suspended: "In pausa",
    },
    edit: "Modifica",
    cancel: "Annulla",
    notReady: "Non ancora provato: invia un'e-mail di prova.",
    turnOff: "Spegni il report",
    turnedOff: "Report spento.",
    schedule: "Pianificazione",
    nextReport: "Prossimo report",
    nextSoon: "Entro pochi minuti",
    lastReport: "Ultimo invio",
    never: "Mai",
    previewTitle: "Anteprima",
    previewHelp:
      "Il report come partirebbe adesso. Legge i tuoi calendari, quindi può servire qualche secondo.",
    previewShow: "Mostra anteprima",
    previewRefresh: "Aggiorna",
    reportTitle: "Report via e-mail",
    reportHelp: "I tuoi prossimi appuntamenti e lo stato della sincronizzazione, per e-mail.",
    notSetUp: "L'invio delle e-mail non è ancora configurato.",
    notTested:
      "L'invio delle e-mail è configurato ma non ancora provato. I report partono dopo un'e-mail di prova riuscita.",
    needsZone: "Prima imposta il fuso orario.",
    frequency: "Frequenza",
    off: "Spento",
    daily: "Giornaliero: oggi e domani",
    weekly: "Settimanale: prossimi 7 giorni",
    weekday: "Giorno",
    hour: "Ora",
    address: "Invia a",
    calendars: (n: number) => `Calendari (${n} di 10)`,
    includeBirthdays: "Includi i compleanni Google",
    includeBirthdaysNote:
      "Google segna ogni compleanno come privato. Se li includi, il report li mostra con il nome.",
    birthdaysIncluded: "Compleanni Google inclusi, con il nome.",
    birthdaysExcluded: "Compleanni Google esclusi.",
    pending: "Inserisci il codice che ti abbiamo inviato per confermare l'indirizzo.",
    code: "Codice",
    confirm: "Conferma",
    resend: "Invia un nuovo codice",
    codeSent: "Nuovo codice inviato.",
    codeNotSent: "Non è stato possibile inviare il codice. Puoi chiederne uno nuovo tra un minuto.",
    everyDay: (time: string) => `Ogni giorno alle ${time}`,
    everyWeek: (day: string, time: string) => `Ogni ${day} alle ${time}`,
    calendarCount: (n: number) => `${n} ${n === 1 ? "calendario" : "calendari"}`,
    sendNow: "Invia ora",
    sendNowQueued: "Report in invio: arriva entro pochi minuti. La pianificazione non cambia.",
    sendNowWait: "Hai appena chiesto un report. Riprova tra qualche minuto.",
    unavailable: "(non disponibile)",
    suspended: "In pausa: l'indirizzo ha rifiutato l'e-mail. Controllalo e salva di nuovo.",
  },
  conflictsPage: {
    loadFailed: "Impossibile caricare i conflitti.",
    none: "Nessun conflitto finora.",
    intro:
      "Compare quando lo stesso campo cambia su entrambi i lati tra due sincronizzazioni. Vince il lato dove l'evento è stato creato; l'altra modifica è riportata qui.",
    kept: "Tenuto",
    discarded: "Scartato",
    time: "Orario",
    free: "libero",
    busy: "occupato",
    cancelledValue: "annullata",
    fields: {
      subject: "Oggetto",
      start: "Inizio",
      end: "Fine",
      free: "Libero/occupato",
      location: "Luogo",
      rule: "Ricorrenza",
      cancelled: "Occorrenza annullata",
    },
    resolution: { origin_wins: "risolto automaticamente", pending: "richiede una tua decisione" },
  },
  pager: {
    label: "Pagine",
    perPage: "Righe per pagina",
    range: (from: number, to: number, total: number) => `${from}–${to} di ${total}`,
    previous: "Pagina precedente",
    next: "Pagina successiva",
    page: (n: number) => `Pagina ${n}`,
  },
  activity: {
    loadFailed: "Impossibile caricare l'attività.",
    none: "Ancora nessuna sincronizzazione eseguita.",
    summary: "Riepilogo",
    statRuns: "Esecuzioni",
    period: (days: number) => `Ultimi ${days} giorni`,
    statOk: "Riuscite",
    okOf: (ok: number, runs: number) => `${ok} su ${runs} esecuzioni`,
    statFailed: "Fallite",
    pausedDetail: (paused: number) => (paused ? `${paused} in pausa` : "Nessuna pausa"),
    statChanges: "Modifiche scritte",
    changes: (c: number, u: number, d: number) => `${c} create · ${u} aggiornate · ${d} cancellate`,
    perDay: "Esecuzioni al giorno",
    legendOk: "Riuscite",
    legendFailed: "Fallite",
    max: (n: number) => `Massimo: ${n} esecuzioni`,
    chartLabel: (runs: number, ok: number, failed: number, days: number) =>
      `Esecuzioni al giorno negli ultimi ${days} giorni: ${runs} in tutto, ${ok} riuscite, ${failed} fallite.`,
    dayRuns: (runs: number, ok: number, failed: number) =>
      `${runs} ${runs === 1 ? "esecuzione" : "esecuzioni"}: ${ok} riuscite, ${failed} fallite`,
    columns: [
      "Avvio",
      "Profilo",
      "Esito",
      "Creati",
      "Aggiornati",
      "Cancellati",
      "Saltati",
      "Durata",
      "Errore",
    ],
    outcome: {
      succeeded: "Completata",
      partial: "In corso",
      failed: "Non riuscita",
      paused: "In pausa",
      running: "In esecuzione",
    },
  },
  serverErrors: {
    "Not found": "Non trovato",
    "Cross-origin request refused": "Richiesta da un'altra origine rifiutata",
    "Sign in required": "Accesso richiesto",
    "Only the owner can do this": "Solo il proprietario può farlo",
    "Sign in again to change this": "Accedi di nuovo per cambiarlo",
    "Required secrets are not configured": "I secret richiesti non sono configurati",
    "Password required": "Password obbligatoria",
    "Password sign-in is turned off": "L'accesso con password è disattivato",
    "Too many failed attempts. Try again later.": "Troppi tentativi falliti. Riprova più tardi.",
    "Wrong password": "Password errata",
    "Unknown provider": "Servizio sconosciuto",
    "OAuth client is not set up yet": "Il client OAuth non è ancora configurato",
    "Connection not found": "Account non trovato",
    "Sign in to the account to grant write access":
      "Accedi all'account per concedere l'accesso in scrittura",
    "Reconnect this account first": "Prima ricollega questo account",
    "Reconnect this account": "Ricollega questo account",
    "The provider request failed": "La richiesta al servizio non è riuscita",
    "Type DELETE to confirm": "Scrivi DELETE per confermare",
    "Invalid mail settings": "Impostazioni e-mail non valide",
    "The EMAIL binding is not configured": "Il binding EMAIL non è configurato",
    "SMTP password required": "Password SMTP obbligatoria",
    "Invalid address": "Indirizzo non valido",
    "The stored mail settings could not be read":
      "Impossibile leggere le impostazioni e-mail salvate",
    "No mail channel configured": "Nessun canale e-mail configurato",
    "Sending failed": "Invio non riuscito",
    "SMTP failed": "Invio SMTP non riuscito",
    "SMTP server timed out": "Il server SMTP non ha risposto in tempo",
    "SMTP connection closed": "Il server SMTP ha chiuso la connessione",
    "Malformed SMTP reply": "Risposta SMTP non valida",
    "Sign-in expired. Start again.": "Accesso scaduto. Ricomincia.",
    "Wrong code": "Codice errato",
    "Start the setup again": "Ricomincia la configurazione",
    "Add a passkey before removing the app": "Aggiungi una passkey prima di rimuovere l'app",
    "Only the owner can change this": "Solo il proprietario può cambiarlo",
    "Add a passkey first": "Prima aggiungi una passkey",
    "Set up a second factor first": "Prima configura un secondo fattore",
    "Use sign out for this session": "Per questa sessione usa Esci",
    "Start again": "Ricomincia",
    "Passkey not accepted": "Passkey non accettata",
    "Add another passkey before removing this one":
      "Aggiungi un'altra passkey prima di rimuovere questa",
    "Turn password sign-in back on first": "Prima riattiva l'accesso con password",
    "Set up the authenticator app first": "Prima configura l'app di autenticazione",
    "Keep at least one way to sign in": "Tieni almeno un modo per accedere",
    "No passkey": "Nessuna passkey",
    "Invalid report settings": "Impostazioni del report non valide",
    "No mail channel is ready": "Nessun canale e-mail è pronto",
    "Set a time zone first": "Prima imposta un fuso orario",
    "Unknown calendar": "Calendario sconosciuto",
    "Wait a minute": "Aspetta un minuto",
    "The confirmation e-mail could not be sent": "Impossibile inviare l'e-mail di conferma",
    "Nothing to confirm": "Niente da confermare",
    "Code expired or too many attempts: send a new one":
      "Codice scaduto o troppi tentativi: inviane uno nuovo",
    "Too many attempts": "Troppi tentativi",
    "The address changed: confirm the new code": "L'indirizzo è cambiato: conferma il nuovo codice",
    "The report is off": "Il report è spento",
    "The report is not active": "Il report non è attivo",
    "Wait a few minutes": "Aspetta qualche minuto",
    "The report could not be queued": "Impossibile mettere in coda il report",
    "Invalid settings": "Impostazioni non valide",
    "Configured through environment secrets": "Configurato tramite i secret dell'ambiente",
    "Client ID or client secret has the wrong format":
      "Client ID o client secret nel formato sbagliato",
    "Client secret required": "Client secret obbligatorio",
    "Invalid profile": "Profilo non valido",
    "Source and destination must use different providers":
      "Origine e destinazione devono usare servizi diversi",
    "The destination account must be connected with write access":
      "L'account di destinazione deve essere collegato con accesso in scrittura",
    "At most # profiles per person": "Al massimo # profili per persona",
    "A profile already copies these calendars the other way; turn on two-way there instead":
      "Un profilo copia già questi calendari nell'altro verso: attiva lì la sincronizzazione bidirezionale",
    "A profile for these calendars already exists": "Esiste già un profilo per questi calendari",
    "Profile not found": "Profilo non trovato",
    "Invalid changes": "Modifiche non valide",
    "Two-way sync needs both accounts connected with write access":
      "La sincronizzazione bidirezionale richiede entrambi gli account collegati con accesso in scrittura",
    "Switch the account to read and write first": "Prima passa l'account a lettura e scrittura",
    "Show the preview before enabling": "Guarda l'anteprima prima di attivare",
    "Reconnect the account with write access first":
      "Prima ricollega l'account con accesso in scrittura",
    "Enable the profile first": "Prima attiva il profilo",
    "Duplicate detection supports Google destinations":
      "La ricerca dei duplicati funziona solo con destinazioni Google",
    "Invalid selection": "Selezione non valida",
    "A sync is running; try again shortly": "È in corso una sincronizzazione: riprova tra poco",
    "Name must be # to # characters": "Il nome deve avere da # a # caratteri",
    "You cannot remove yourself": "Non puoi rimuovere te stesso",
    "This invitation is no longer valid": "Questo invito non è più valido",
    "Start again from the invitation link": "Ricomincia dal link dell'invito",
    "Request failed (#)": "Richiesta non riuscita (#)",
  },
};
