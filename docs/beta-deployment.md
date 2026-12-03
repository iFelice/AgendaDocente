# Prima beta su Render — guida per Felice

Questa guida descrive il deployment previsto, ma non crea o certifica una pubblicazione. Il deploy Firebase richiede un progetto, credenziali autorizzate e Firebase CLI configurata; regole e indice qui definiti vanno distribuiti separatamente. Prima seleziona il branch di rilascio che contiene queste modifiche e poi segui la checklist.

## Configurazione scelta

Un **Render Web Service**, runtime **Node**, serve React/Vite/PWA e Express dalla stessa origine. Nessun disco persistente Render: agenda e dati personali restano nell'IndexedDB del browser. Firestore, se configurato, ospita la sync account esistente e — separatamente — il minimo necessario per la consegna push (sottoscrizione dispositivo, date e pianificazioni, senza titoli o note). Cambiare dominio/browser non trasferisce i dati locali: esporta il backup sul vecchio indirizzo e importalo sul nuovo.

Configurazione manuale, senza render.yaml: il nome definitivo, il piano e l'eventuale controllo di accesso al sito sono da scegliere. Un Web Service con URL raggiungibile resta pubblico per l'agenda locale. Gli endpoint di analisi (`/api/analyze-circular`, `/api/analyze-timetable`, `/api/analyze-student-document`) accettano solo un ID token Firebase di un'email verificata presente in `ANALYSIS_ALLOWED_EMAILS`. Il resto dell'app funziona senza accesso.

## Passi su Render

1. Accedi a [Render](https://dashboard.render.com/) con il tuo account.
2. Seleziona **New → Web Service**, collega GitHub e autorizza l'accesso al repository necessario.
3. Scegli **iFelice/AgendaDocente**.
4. Scegli un nome del servizio e una regione; conserva l'URL assegnato, senza inserirlo nel codice.
5. Imposta runtime **Node**, branch **main** e directory radice vuota (root del repository). Prima del deploy verifica che main includa questa preparazione.
6. Build command: `npm ci && npm run build`.
7. Start command: `npm start`.
8. Health check path: `/api/health`.
9. Nelle variabili ambiente inserisci `NODE_ENV=production`, `NODE_VERSION=24.12.0`, `NPM_CONFIG_INCLUDE=dev`. Quest'ultima mantiene disponibili TypeScript/esbuild/plugin PWA durante `npm ci`, anche con NODE_ENV production. Il runtime Render indicato è Node 24.12.0; in questo checkout lint, test e build sono stati verificati con Node 22.22.3, quindi la compatibilità del runtime target va confermata durante il primo deploy.
10. **PORT:** usa il valore fornito da Render; il server ascolta `0.0.0.0` sulla porta assegnata. Non occorre impostarlo manualmente. In produzione assenza/valore non valido ferma l'avvio con un messaggio esplicito; in sviluppo il fallback resta 3000.
11. Per un primo deploy senza funzionalità cloud puoi lasciare AI, Firebase e push non configurati: agenda e parser testuale restano utilizzabili. La consegna push richiede invece i passaggi dedicati nella sezione **Notifiche push** qui sotto.
12. Se vuoi Gemini, aggiungi `GEMINI_API_KEY` come variabile segreta del servizio. Non incollarla nel repository, nei log o in variabili `VITE_*`.
13. Scegli il piano, controlla eventuali costi e avvia **Create Web Service / Deploy**. Questa guida non ha creato o acquistato alcun servizio.
14. Attendi il completamento build e lo stato Live. Apri `https://<dominio-del-servizio>/api/health`: deve rispondere HTTP 200 con **solo** `{"status":"ok"}`. Non verifica Gemini/Google e non ne rivela la configurazione.
15. Apri l'URL principale, completa il profilo e crea un evento di prova. Ricarica e controlla che rimanga. In una seconda scheda verifica l'aggiornamento automatico.
16. Controlla `/manifest.webmanifest`, `/sw.js` e una route come `/planning/week` (deve caricare l'app; non è una nuova vista). `/api/inesistente` deve rispondere 404 JSON, non HTML.

## Variabili: cosa inserire e dove

| Variabile | Dove viene letta | Segreta? | Uso |
| --- | --- | --- | --- |
| `GEMINI_API_KEY` | Express, runtime | **Sì** | Facoltativa; vuota/assente disabilita l'AI cloud. |
| `GEMINI_CANDIDATE_MODELS` | Express, runtime | No (solo nomi di modello) | Facoltativa: elenco separato da virgole per verificare la disponibilità di un modello senza rifare il build. Valori non ammissibili ricadono sui predefiniti. |
| `PORT` | Express, runtime | No | Fornita da Render; fallback 3000 solo in sviluppo. |
| `NODE_ENV` | Server/toolchain | No | `production` su Render. |
| `NODE_VERSION` | Render | No | `24.12.0`, versione verificata. |
| `NPM_CONFIG_INCLUDE` | npm durante installazione | No | `dev`, necessario per i tool di build. |
| `DISABLE_HMR` | Vite/server sviluppo | No | Opzionale `true`, inutile su Render production. |
| `VITE_FIREBASE_API_KEY` | Client, build Vite | No: configurazione web pubblica | Browser API key della web app Firebase, **non** chiave Gemini. |
| `VITE_FIREBASE_AUTH_DOMAIN` | Client, build Vite | No | Dominio Auth Firebase, normalmente `<project-id>.firebaseapp.com`. |
| `VITE_FIREBASE_PROJECT_ID` | Client, build Vite | No | ID del progetto Firebase scelto. |
| `VITE_FIREBASE_APP_ID` | Client, build Vite | No | App ID della web app Firebase. |
| `VITE_WEB_PUSH_VAPID_PUBLIC_KEY` | Client, build Vite | No (chiave pubblica) | Chiave pubblica VAPID; deve corrispondere a quella server. Una nuova build è necessaria dopo averla cambiata. |
| `FIREBASE_PROJECT_ID` | Express, runtime | No | ID progetto per verificare `aud`/`iss` degli ID token e inizializzare Firestore Admin. Preferita rispetto a `VITE_FIREBASE_PROJECT_ID`; se assente si usa quella. |
| `ANALYSIS_ALLOWED_EMAILS` | Express, runtime | No (elenco email, non un segreto di API) | Email autorizzate all'analisi, separate da virgole, confronto senza maiuscole, solo se `email_verified`. Vuota o assente → 503, l'accesso non si apre a tutti. |
| `WEB_PUSH_VAPID_PUBLIC_KEY` | Express, runtime | No | Stessa chiave pubblica VAPID inserita in `VITE_WEB_PUSH_VAPID_PUBLIC_KEY`. |
| `WEB_PUSH_VAPID_PRIVATE_KEY` | Express, runtime | **Sì** | Chiave privata VAPID: solo nel secret store del server, mai in variabili `VITE_*`. |
| `WEB_PUSH_VAPID_SUBJECT` | Express, runtime | No | Contatto `mailto:` o URL HTTPS del mittente, richiesto dal protocollo VAPID. |
| `FIREBASE_ADMIN_SERVICE_ACCOUNT` | Express, runtime | **Sì** | JSON completo del service account Firebase, conservato come secret; in alternativa credenziali separate o Application Default Credentials. |

Le quattro variabili Firebase vanno configurate insieme: se incomplete Google è disabilitato e il pulsante restituisce un messaggio controllato; l'app locale parte comunque. Ogni modifica `VITE_*` richiede **una nuova build**, non basta riavviare il processo. Non esiste un client secret nel frontend.

Per l'analisi documenti su Render imposta anche `FIREBASE_PROJECT_ID` (lo stesso project id della web app) e `ANALYSIS_ALLOWED_EMAILS` con le email Google verificate dei tester. Senza l'elenco gli endpoint di analisi rispondono 503 e non chiamano Gemini/Groq. Non impostare `ANALYSIS_AUTH_TEST_HOOK` né `ANALYSIS_AUTH_TEST_CERTS_FILE`: servono solo ai test locali. Non serve un service account né firebase-admin: il server verifica la firma RS256 con le chiavi pubbliche di `securetoken@system.gserviceaccount.com`.

`.env.example` contiene solo valori di sviluppo non sensibili e campi vuoti. `.gitignore` esclude `.env*`, eccetto questo esempio: include .env, .env.local, .env.production e relative varianti. Non usare `git add -f` per eludere l'esclusione.

`APP_URL` era documentata ma non usata: eliminata dall'esempio. Non servono `VITE_API_URL`, `GOOGLE_CLIENT_ID` o `VITE_GEMINI_API_KEY`. Le chiamate AI sono relative (`/api/analyze-circular`); Calendar usa l'endpoint pubblico Google per `primary`, non un callback locale. Nessun URL Render è hardcoded.

Express legge le variabili del processo: copiare `.env.example` non carica automaticamente Gemini nel server. Per sviluppo locale puoi esportare le variabili nella shell prima di `npm run dev`; Vite carica invece le proprie variabili client dai file .env. Su Render usa la sezione Environment.

## Google OAuth: configurazione successiva, nessun login reale eseguito

Il metodo effettivo è **Firebase Auth `GoogleAuthProvider` + `signInWithPopup`**, non Google Identity Services diretto. Il client ID/secret OAuth è configurato nel provider Google della console Firebase/Google Cloud; non è un parametro Vite indipendente. Scegliere le variabili Firebase seleziona il progetto/provider configurato. Non è stato cambiato il flusso popup.

1. Nella console Firebase scegli/crea il tuo progetto e registra una **Web app**. In Project settings → General copia solo apiKey, authDomain, projectId e appId nelle quattro variabili pubbliche sopra. Il vecchio file di configurazione del progetto AI Studio è stato rimosso.
2. Authentication → Sign-in method → Google: abilita il provider e configura email di supporto. Verifica il **Web client ID** nella configurazione Web SDK del provider. L'eventuale client secret resta nella console del provider, mai nel repository o nelle variabili Vite.
3. Authentication → Settings → Authorized domains: aggiungi il **solo hostname** Render definitivo, senza `https://` e senza percorsi; aggiungi anche ogni eventuale dominio personalizzato dell'app. Conserva il dominio Firebase Auth. Per sviluppo locale autorizza esplicitamente `localhost` se necessario.
4. Nel progetto Google Cloud corrispondente, abilita Google Calendar API e apri il client OAuth Web effettivamente associato al provider Firebase. Negli **Authorized JavaScript origins** aggiungi `https://<dominio-del-servizio>` e gli eventuali domini personalizzati effettivi (nessun percorso).
5. Negli **Authorized redirect URIs**, verifica `https://<VITE_FIREBASE_AUTH_DOMAIN>/__/auth/handler`. Con la configurazione consigliata è il dominio Firebase, **non il dominio Render**. Express non ospita l'handler Firebase: non impostare authDomain al dominio Render soltanto per uniformare gli URL.
6. Nella consent screen configura nome applicazione, contatto di supporto, audience e account tester. Richiediamo email, profilo e `https://www.googleapis.com/auth/calendar.events.owned` (scritture sul calendario primario di proprietà). Eventuali restrizioni Workspace e requisiti di verifica dipendono dal progetto/account: vanno verificati prima di estendere la beta.
7. Esegui una nuova build dopo le variabili client; prova popup, consenso Calendar, evento opt-in, sync, disattivazione e logout con un account tester. I token Calendar restano in memoria e una nuova autorizzazione può essere necessaria dopo reload/scadenza.

Per la sola agenda locale e per l'analisi documenti non sono richiesti Firestore o Firebase Admin. Le **notifiche push in background** usano invece Firestore come pianificazione persistente e un service account server con accesso limitato a Firestore; non serve un servizio Firebase Functions separato. Le chiavi web Firebase sono pubbliche ma vanno limitate/configurate secondo le indicazioni Firebase. Il controllo degli endpoint di analisi non usa quelle chiavi: usa l'ID token dell'utente e l'elenco `ANALYSIS_ALLOWED_EMAILS`.

## Notifiche push (app chiusa)

Il browser mostra e conserva la sottoscrizione push per ciascun dispositivo; l'app invia a Firestore, con l'account Firebase autenticato, soltanto date, completamento, fuso orario e istanti pianificati. Titoli, classi, note, contenuti circolari e dati degli alunni non vengono caricati nel mirror notifiche. Un worker persistente nel processo Express cerca i job in Firestore ogni 20 secondi, li rivendica con transazione e invia Web Push con testo generico; retry e pianificazioni restano in Firestore anche dopo un riavvio del server. I job più vecchi di 24 ore vengono scartati, non inviati in ritardo.

Per attivare la funzione nel progetto Firebase scelto:

1. Abilita Auth Google e Cloud Firestore nello stesso progetto configurato in `VITE_FIREBASE_*`. Crea una credenziale server dedicata (service account) con il minimo ruolo IAM necessario a leggere/scrivere Firestore, ad esempio **Cloud Datastore User** (`roles/datastore.user`). Inserisci il JSON come secret `FIREBASE_ADMIN_SERVICE_ACCOUNT` in Render; non salvarlo nel repo o nel browser. In alternativa usa un secret file via `GOOGLE_APPLICATION_CREDENTIALS` o ADC del runtime.
2. Genera una sola coppia di chiavi VAPID (`npx web-push generate-vapid-keys`) e conservala stabilmente: imposta la chiave pubblica sia in `VITE_WEB_PUSH_VAPID_PUBLIC_KEY` (build) sia in `WEB_PUSH_VAPID_PUBLIC_KEY` (server), la privata in `WEB_PUSH_VAPID_PRIVATE_KEY` (secret server-only), e `WEB_PUSH_VAPID_SUBJECT` a un contatto reale `mailto:` o URL HTTPS. Una coppia nuova invalida le sottoscrizioni precedenti: non rigenerarla a ogni deploy.
3. Imposta `FIREBASE_PROJECT_ID` allo stesso project id della web app. Dopo aver configurato le variabili client, esegui una nuova build.
4. Distribuisci regole e indice: `firebase deploy --only firestore:rules,firestore:indexes --project <project-id>`. Il file `firestore.rules` limita sottoscrizioni, eventi minimali e job all'uid proprietario; il solo indice aggiuntivo serve al job runner.
5. Verifica `GET /api/notifications/status`: deve restituire `{"configured":true}`. Apri la PWA su un browser/device che supporta Web Push, accedi con Firebase Google, installa su Home se richiesto (in particolare iOS), quindi attiva Notifiche dal Profilo e invia una prova.

L'impostazione è per dispositivo/browser; l'eventuale sync generale dell'account rimane facoltativa. Quando l'app è aperta, aggiunte, modifiche, completamenti ed eliminazioni riconciliano le pianificazioni online; offline le variazioni restano locali e vengono caricate alla riconnessione. Se Google Calendar invia già un avviso, può arrivare un doppione: Agenda Docente non modifica eventi né promemoria o impostazioni in Google. Gli eventi importati sono inclusi. Per le date senza orario e le scadenze, l'ora di riferimento iniziale è 09:00; il badge è separato dalle push e conta gli eventi incompleti già iniziati o con scadenza arrivata, una volta per evento. Le normali lezioni ricorrenti della griglia oraria (`sourceType: "orario"`) sono escluse; gli impegni puntuali inseriti in agenda o importati da circolari restano inclusi, anche se classificati come lezione.

Per i test, i testi push sono generici: “Hai un impegno in agenda da verificare” o “Hai una scadenza da verificare”. Il server usa tag opachi e non inserisce titolo o dettagli personali nella notifica.

## PWA su Android e offline

Render fornisce HTTPS al dominio del servizio. La configurazione usa `start_url=/`, `scope=/`, icone 192/512/maskable e service worker alla radice. Il servizio deve essere pubblicato alla radice del dominio, non sotto un sottopercorso. Le API sono escluse dal fallback di navigazione del service worker; i chunk locali sono precached.

Su Android apri l'URL HTTPS in Chrome, attendi il caricamento, poi usa **Installa App** se disponibile oppure menu browser → Installa app/Aggiungi a schermata Home. Avvia l'icona, crea un evento, chiudi/riapri e verifica i dati. Dopo un primo caricamento riuscito, prova modalità aereo e reload: agenda, studenti, note, backup e parser testuale devono funzionare. Google e PDF/immagini cloud richiedono rete. L'installazione effettiva va verificata sul dispositivo dopo il deployment, non è certificata da una build locale.

Non cancellare i dati del sito per aggiornare la PWA: perderesti IndexedDB. Esporta un backup prima delle prove. Un'origine nuova crea un archivio distinto.

## Disabilitare Gemini senza rompere l'agenda

Rimuovi o svuota `GEMINI_API_KEY` in Environment, salva e riavvia/ridistribuisci il servizio. Il processo riparte senza AI; non serve cambiare il codice. Il testo viene elaborato dal parser locale/server quando previsto; PDF/immagini ricevono il messaggio controllato di indisponibilità. Health resta identico. Non usare una chiave fittizia per disabilitare: causerebbe tentativi cloud inutili.

L'endpoint conserva limiti payload, rate limiting e errori sanitizzati, senza upload persistente. Il limite di 10 richieste/minuto è per uid dell'ID token già verificato, non per IP: dietro Render gli utenti non condividono più il budget del proxy. Restano i tetti globali e di concorrenza. Non usiamo `X-Forwarded-For`. L'autenticazione protegge il costo AI; non è un controllo di accesso all'intera agenda.

## Diagnostica analisi documenti (Render)

L'analisi di foto/PDF passa da `runGeminiJson()` (server.ts). I log sono l'unico modo
sicuro di capire un 503 senza toccare i contenuti: **non contengono mai** immagine,
base64, OCR, nomi di studenti o testo dei documenti.

1. Avvio (riga unica, nessuna chiave): `[AI] Analisi documenti: chiave configurata|assente
   (servizio cloud disabilitato), modelli candidati [gemini-3.1-flash-lite, gemini-3.8-flash].`
   `chiave assente` + 503 `Il servizio di analisi non è disponibile` = `GEMINI_API_KEY`
   mancante o vuota nel servizio Render.
2. Ogni tentativo: `[AI Orari] modello=<modello> tentativo=1/2 esito=ok|fallito
   categoria=<categoria> status=<http> thinking=basso|default timeoutMs=<n> durataMs=<n>`.
3. Esito: `[AI Orari] analisi cloud non riuscita categoria=<categoria> tentativi=[...]`.

Categorie e azioni:

| categoria | significato | azione |
| --- | --- | --- |
| `deadline` | tempo del tentativo esaurito (504/`DEADLINE_EXCEEDED` o abort locale a fine budget) | la generazione della foto richiede più tempo: verificare `durataMs` rispetto a `timeoutMs`, eventualmente una foto più stretta |
| `quota` | 429 RESOURCE_EXHAUSTED (minuto o giorno) | attesa: il retry è già in coda; se ricorre, chiave con billing/quota adeguata |
| `sovraccarico` | 500/502/503, modello non disponibile | riprovare più tardi (due tentativi per modello) |
| `modello-non-trovato` | 404 per quel modello | verificare i nomi: impostare `GEMINI_CANDIDATE_MODELS` con un modello disponibile per quella chiave |
| `chiave-o-permessi` | 401/403 chiave non valida, bloccata o senza accesso al progetto | chiave nuova/limiti abilitati nel progetto Google Cloud |
| `richiesta-non-valida` | 400 `INVALID_ARGUMENT` | payload o schema non accettato: confrontare `responseSchema` e prompt |
| `output-vuoto` / `output-troncato` | HTTP 200 senza testo (blocco di sicurezza) o interrotto a `MAX_TOKENS` | foto più leggibile/inquadrata; documento più piccolo |
| `json-non-valido` | testo del modello non interpretabile | categoria transitoria per l'utente (503), nessuna ripetizione del contenuto |
| `rete` | `fetch failed` dal pod Render verso l'API | egress del runtime |
| `budget-esaurito` / `annullata` | deadline dell'endpoint scaduto o client disconnesso | normale dietro un client che chiude la richiesta |

Vincoli di tempo verificati dai test (`tests/gemini-analysis-resilience.test.ts`): il
singolo tentativo riceve il budget rimasto dell'endpoint (45 s) meno la riserva di
risposta, quindi non esiste più un limite fisso più corto del tempo reale di generazione;
i tentativi non possono eccedere il deadline dell'endpoint (503 scrivibile) e restano
sotto il timeout del client (90 s). Per verificare un modello senza rifare il build:
Environment → `GEMINI_CANDIDATE_MODELS=gemini-3.5-flash` → riavvio del servizio.

## Verifiche e limiti

Comandi: `npm test`, `npm run lint`, `npm run build`. Smoke production: `NODE_ENV=production PORT=4185 npm start`. PORT diverso da 3000 verifica il binding ambiente.

Il test automatico avvia Express production con fixture statiche su una porta libera e verifica health minimale, asset/SPA, API 404 JSON, blocco server bundle/source map, testo senza Gemini e PDF con errore controllato. Uno smoke separato verifica la build reale. Una chiave sentinella fittizia passata alla build permette di controllare che non finisca in alcun file client; nessuna chiave reale è usata.

Restano manuali: creazione servizio, scelta piano/accessibilità pubblica o riservata, integrazione futura su main, credenziali/progetto/provider Google, consent screen, chiamate Calendar/Gemini reali e installazione Android. I modelli Gemini esistenti non vengono modificati: disponibilità per la chiave scelta va verificata. Il bundle principale resta oltre 500 kB. Un'istanza Render non ha bisogno di conservare dati utente su disco.

Fonti ufficiali consultate: [Render Web Services](https://render.com/docs/web-services), [variabili Render](https://render.com/docs/environment-variables), [health check](https://render.com/docs/health-checks), [Firebase Google sign-in](https://firebase.google.com/docs/auth/web/google-signin), [FAQ configurazione Firebase Auth](https://firebase.google.com/docs/auth/faq-and-troubleshooting).

### Esito della preparazione

- **116 test superati** (112 precedenti + 4 deployment); lint TypeScript e build riusciti.
- Smoke della build reale su `0.0.0.0:4185`: `/`, `/api/health`, manifest, service worker e route SPA HTTP 200; API sconosciuta 404 JSON; bundle server e URL codificato bloccati con 404.
- 13 file JS/CSS raggiungibili e presenti nel precache; icone con dimensioni dichiarate e HTTP 200.
- Build con sentinella Gemini fittizia: nessuna sentinella o `GEMINI_API_KEY` negli asset client. `.env`, `.env.local`, `.env.production`, `.env.production.local` risultano ignorati da Git.
- Bundle iniziale: 591,40 kB (162,94 kB gzip); avviso >500 kB conservato.
- Nessun servizio Render creato, nessuna autenticazione reale tentata, nessuna PR o merge effettuati.
