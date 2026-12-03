export type EventCategory =
  | "lezione"
  | "consiglio_classe"
  | "collegio_docenti"
  | "dipartimento"
  | "dipartimento_sostegno"
  | "glo"
  | "pei"
  | "riunione"
  | "ricevimento_genitori"
  | "formazione"
  | "uscita_didattica"
  | "scadenza"
  | "promemoria"
  | "personale";

export type SchoolLevel = "infanzia" | "primaria" | "ssig" | "ssiig";

/** Giorni della settimana scolastica: 1 = Lunedì … 6 = Sabato (stessa scala di TimetableSlot.dayOfWeek). */
export type SchoolWeekday = 1 | 2 | 3 | 4 | 5 | 6;

/**
 * STRUTTURA DELLA GIORNATA SCOLASTICA DELL'ISTITUTO.
 *
 * NON è il carico del docente: `TeacherProfile.weeklyDeclaredHours` e
 * `SchoolProfile.weeklyHours` descrivono quante ore lavora la persona, questo
 * descrive quante ore ESISTONO nella giornata della scuola. Un istituto può
 * avere 7 ore il giovedì anche se quel giorno il docente ne lavora 4.
 *
 * Appartiene alla scuola perché un docente su due istituti può trovarsi due
 * strutture giornaliere diverse.
 *
 * Modello: un numero ordinario + i soli giorni che DEVIANO.
 *   ordinaryPeriodsPerDay: 6, extraPeriodsByDay: { 4: 1 }
 *   → Lun 6, Mar 6, Mer 6, Gio 7, Ven 6
 * Generalizzato a +2 / ottava ora e a qualsiasi combinazione (6/6/8/6/7).
 *
 * Tutto opzionale e additivo: assente ⇒ comportamento identico a prima
 * dell'introduzione del campo (vedi src/utils/schoolDayPeriods.ts).
 */
export interface SchoolDayPeriodsConfig {
  /** Ore ordinarie della giornata. Assente/non valido ⇒ dedotto dalle fasce orarie effettive. */
  ordinaryPeriodsPerDay?: number;
  /** Ore AGGIUNTIVE per i soli giorni che deviano dall'ordinario. Giorni assenti ⇒ +0. */
  extraPeriodsByDay?: Partial<Record<SchoolWeekday, number>>;
}

export interface SchoolProfile {
  id: string;
  name: string;
  institutionalEmail?: string;
  campuses?: string[];
  schoolLevel?: SchoolLevel;
  weeklyHours?: number;
  isPrimary?: boolean;
  active?: boolean;
  /** Struttura della giornata scolastica dell'istituto (opzionale, retrocompatibile). */
  dayPeriods?: SchoolDayPeriodsConfig;
  /**
   * Fasce orarie (le "campane") di QUESTO istituto: a che ora inizia e finisce
   * ogni ora di lezione. È l'altra metà di `dayPeriods`, che dice invece
   * QUANTE ore ha ogni giorno.
   *
   * Opzionale e retrocompatibile: quando manca vale la configurazione globale
   * del docente, che resta il default finché l'istituto non viene
   * personalizzato. Nessun dato viene migrato e nessuna config viene creata
   * automaticamente.
   */
  timeSlotConfig?: TimeSlotConfig;
}

/** Future-proof class directory record; current ClassesView still uses className strings. */
export interface SchoolClass {
  id: string;
  name: string;
  schoolId: string;
}

/**
 * Ruoli reali assegnabili da un docente. Il tipo "docente di sostegno" NON implica
 * automaticamente altri ruoli (GLI, coordinatoriecc.): ogni ruolo aggiuntivo deriva
 * esclusivamente dalla scelta esplicita dell'utente.
 */
export const TEACHER_ROLE_KINDS = [
  "coordinatore",
  "segretario",
  "tutor",
  "referente",
  "docente_sostegno",
  "referente_inclusione",
  "membro_gli",
  "animatore_digitale",
  "team_digitale",
  "referente_bes_dsa",
  "referente_bullismo",
  "referente_orientamento",
  "referente_uscite_viaggi",
  "collaboratore_dirigente",
  "altro",
] as const;

export type TeacherRoleKind = (typeof TEACHER_ROLE_KINDS)[number];

/** Roles whose meaning is bound to one or more specific classes. */
export const CLASS_BOUND_ROLE_KINDS: TeacherRoleKind[] = ["coordinatore", "segretario", "tutor", "referente_bes_dsa", "referente_orientamento"];

export interface TeacherRole {
  role: TeacherRoleKind;
  targetClass?: string;
  description?: string;
  /** Free-text label used with role === "altro" (custom role chosen by the teacher). */
  label?: string;
}

/**
 * G1.2.4 — minimal, NON sensitive snapshot of one Google CalendarList entry.
 *
 * It is the only Google Calendar information AgendaDocente is allowed to persist:
 * no access token, no refresh token, no credentials, no events. It exists so the
 * app can show the known calendars (and let the teacher change the checkboxes)
 * after a restart, when the OAuth token is no longer available in memory.
 */
export interface CachedGoogleCalendar {
  id: string;
  summary: string;
  primary?: boolean;
  accessRole?: string;
}

export interface TeacherProfile {
  id: string;
  fullName: string;
  email?: string;
  schoolName: string;
  schoolLevel?: SchoolLevel;
  schoolYear: string;
  primarySubjects: string[];
  classes: string[];
  campuses: string[];
  roles: TeacherRole[];
  isSupportTeacher?: boolean;
  assignedStudents?: string[];
  googleCalendarLinked?: boolean;
  googleCalendarAccount?: string;
  /**
   * G1.2: IDs of the Google calendars imported automatically (read-only).
   * Optional and additive: a legacy profile without it imports only "primary".
   * Only IDs are persisted — never tokens or credentials.
   */
  googleCalendarImportIds?: string[];
  /**
   * G1.2.4: last known Google CalendarList, cached so the list (and its checkboxes)
   * survive an app restart without an OAuth token. Metadata only — see
   * {@link CachedGoogleCalendar}. Optional and additive: a legacy profile simply has
   * no cache and shows nothing until the first successful CalendarList fetch.
   */
  googleCalendarListCache?: CachedGoogleCalendar[];
  /** Ore settimanali dichiarate dal docente (default 18 se non presente). */
  weeklyDeclaredHours?: number;
  /** Additive multi-institute model; legacy scalar fields remain supported. */
  schools?: SchoolProfile[];
  /** Dati riservati cifrati (`assignedStudents` protetta): testo illeggibile senza la chiave. */
  sensitiveEnc?: SensitiveEncryptedBlob;
}

export type TimetableType = "definitivo" | "provvisorio";
export type TimetableMode = "auto" | "provvisorio" | "definitivo";

export interface PeriodSlot {
  periodNumber: number;
  label?: string;
  startTime: string; // "07:50"
  endTime: string;   // "08:50"
}

export interface TimeSlotConfig {
  firstHourStartTime: string;      // "07:50"
  periodsPerDay: number;           // 6
  standardDurationMinutes: number; // 60
  customSlots?: PeriodSlot[];
}

export interface TimetableSlot {
  id: string;
  dayOfWeek: 1 | 2 | 3 | 4 | 5 | 6; // 1 = Lunedì, 6 = Sabato
  periodNumber: number;             // 1, 2, 3, 4, 5, 6
  startTime: string;                // "08:10"
  endTime: string;                  // "09:05"
  subject: string;
  className: string;
  classroom?: string;
  campus?: string;
  color?: string;
  isProvisional?: boolean;
  /**
   * Compresenza (docente di sostegno): materie curricolari seguite durante l'ora.
   * Più materie sono possibili perché un'ora può coinvolgere più discipline/docenti.
   * Opzionale: i TimetableSlot preesistenti senza questo campo restano validi.
   */
  coTeachingSubjects?: string[];
  /**
   * Compresenza (docente di sostegno): altri docenti di sostegno presenti nell'ora.
   * Nomi normalizzati "Nome Cognome"; opzionale e multipli.
   */
  coSupportTeachers?: string[];
  /**
   * Compresenza (docente curricolare): docenti di sostegno presenti nell'ora.
   * Opzionale: nessuno, uno o più docenti.
   */
  supportTeachers?: string[];
  schoolId?: string;
}

export type EventReminderMode = "none" | "custom";

/**
 * Promemoria scelti per un singolo evento. Se il campo è assente si applicano
 * le impostazioni predefinite del dispositivo; `none` disattiva gli avvisi;
 * `custom` sostituisce separatamente gli avvisi dell'evento e della scadenza.
 */
export interface EventReminderOverride {
  mode: EventReminderMode;
  eventOffsetsMinutes?: number[];
  deadlineOffsetsMinutes?: number[];
}

export interface CalendarEvent {
  id: string;
  title: string;
  category: EventCategory;
  date: string;                     // "YYYY-MM-DD"
  deadlineDate?: string;            // "YYYY-MM-DD"
  startTime?: string;               // "15:00"
  endTime?: string;                 // "16:30"
  isAllDay: boolean;
  className?: string;
  subject?: string;
  location?: string;
  notes?: string;
  /**
   * Link della videochiamata (Meet, Zoom, Teams…) per partecipare da casa.
   *
   * Opzionale e additivo: un evento salvato prima di questo campo resta valido.
   * SOLO URL https — è il contratto verificato dalla validazione runtime
   * (`src/services/backup.ts` per backup e commit locale,
   * `src/services/sync/remoteSchema.ts` per le righe arrivate dal cloud) e
   * dall'editor. Non va confuso con un link qualunque nel luogo o nelle note:
   * quello viene solo mostrato, mai copiato qui (vedi `src/utils/meetingLinks.ts`).
   */
  meetingUrl?: string;
  sourceType: "manuale" | "circolare" | "orario" | "google_calendar" | "registro";
  sourceCircularTitle?: string;
  sourceCircularId?: string;
  sourceItemId?: string;
  completed?: boolean;
  /** Retaggio compatibile: usato solo se manca `reminderOverride`. */
  reminderMinutesBefore?: number;
  /** Assente = predefiniti; `none` = disattivato; `custom` = scelta specifica. */
  reminderOverride?: EventReminderOverride;
  googleEventId?: string;
  /** G1.2: remote identity is googleCalendarId + googleEventId. Absent on legacy primary imports. */
  googleCalendarId?: string;
  syncedWithGoogle?: boolean;
  /** Wall-clock stamp maintained by the storage layer; used by account sync conflict checks. */
  updatedAt?: string;
  schoolId?: string;
}

export type RelevanceLevel = "VERDE" | "GIALLO" | "ROSSO";

export interface ExtractedItem {
  tempId: string;
  title: string;
  category: EventCategory;
  date: string;                     // "YYYY-MM-DD"
  deadlineDate?: string;            // "YYYY-MM-DD"
  startTime?: string;
  endTime?: string;
  className?: string;
  subject?: string;
  location?: string;
  notes?: string;
  isDeadline?: boolean;
  relevance: RelevanceLevel;
  relevanceReason: string;
  rawSnippet?: string;
  /**
   * Anni di corso destinatari dell'attività (1..5), dichiarati anche solo
   * nell'intestazione o nel paragrafo collegato: "classi I e III" -> [1, 3].
   * Non sono sigle di classe: non contengono alcuna sezione.
   */
  recipientGrades?: number[];
  /** Classi complete anno+sezione destinatarie, in formato canonico ("3E", "1C"). */
  recipientClasses?: string[];
  selectedForImport: boolean;
}

export interface CircularDocument {
  id: string;
  title: string;
  uploadDate: string;
  fileType: "pdf" | "image" | "text";
  fileName: string;
  rawText?: string;
  extractedCount: number;
  relevantCount: number;
  extractedItems?: ExtractedItem[];
  /** Wall-clock stamp maintained by the storage layer; used by account sync conflict checks. */
  updatedAt?: string;
  schoolId?: string;
}

export type StudentNoteCategory =
  | "glo"
  | "pei"
  | "colloquio_genitori"
  | "osservazione"
  | "comportamento"
  | "didattica"
  | "terapisti"
  | "altro";

export interface StudentNote {
  id: string;
  date: string; // "YYYY-MM-DD"
  category: StudentNoteCategory;
  title: string;
  content: string;
  author?: string;
  createdAt: string;
}

export interface StudentParentContact {
  parentNames?: string;
  phone?: string;
  email?: string;
  notes?: string;
}

export type StudentContactRole =
  | "tutore_legale"
  | "tutor"
  | "terapista"
  | "educatore"
  | "medico"
  | "altro";

export const STUDENT_CONTACT_ROLE_LABELS: Record<StudentContactRole, string> = {
  tutore_legale: "Tutore legale",
  tutor: "Tutor (scolastico / DSA)",
  terapista: "Terapista",
  educatore: "Educatore / AEC",
  medico: "Medico / NPI",
  altro: "Altro",
};

export interface StudentContact {
  id: string;            // generato lato client
  role: StudentContactRole;
  roleDetail?: string;   // es. "Logopedista", "Tutor DSA", "AEC comunale"
  name?: string;
  phone?: string;
  email?: string;
  notes?: string;        // es. "reperibile il martedì pomeriggio"
}

export type StudentAssessmentType = "oral" | "written" | "practical" | "other";
export type StudentAssessmentValueKind = "numeric" | "judgement";
export type StudentScheduledAssessmentStatus = "scheduled" | "completed" | "cancelled";

export interface StudentScheduledAssessment {
  id: string;
  studentId: string;
  schoolId?: string;
  schoolYear?: string;
  className: string;
  date: string;
  subject?: string;
  assessmentType: StudentAssessmentType;
  topic?: string;
  note?: string;
  status: StudentScheduledAssessmentStatus;
  createdAt: string;
  updatedAt: string;
}

export interface StudentAssessment {
  id: string;
  studentId: string;
  schoolId?: string;
  schoolYear?: string;
  className: string;
  date: string;
  subject?: string;
  assessmentType: StudentAssessmentType;
  valueKind: StudentAssessmentValueKind;
  numericValue?: number;
  judgementValue?: string;
  note?: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Blobo cifrato dei dati riservati (cifratura a busta, solo Web Crypto API).
 * Il cloud conserva esclusivamente questo testo illeggibile: `iv` (12 byte, mai
 * riutilizzato) e `ct` (cifrato AES-GCM) sono stringhe base64. Viaggia con la
 * scheda alunno e con il profilo; in locale segnala che esistono dati riservati
 * cifrati da sbloccare.
 */
export interface SensitiveEncryptedBlob {
  v: 1;
  iv: string;
  ct: string;
}

export interface Student {
  id: string;
  fullName: string;
  className: string;
  /** Dati riservati cifrati (sincronizzazione protetta): testo illeggibile senza la chiave. */
  sensitiveEnc?: SensitiveEncryptedBlob;
  /** Optional school identity metadata; legacy students may omit it. */
  schoolId?: string;
  /** Optional school year metadata; legacy students may omit it. */
  schoolYear?: string;
  /** Lifecycle state reserved for future safe archiving UI. */
  status?: "active" | "archived";
  archivedAt?: string;
  archivedReason?: string;
  birthDate?: string;
  // Sostegno & Inclusione
  isSupportStudent?: boolean; // L. 104/92
  peiType?: "ordinario" | "differenziato" | "personalizzato";
  supportHoursPerWeek?: number;
  hasBesDsa?: boolean; // DSA / BES con PDP
  pdpApproved?: boolean;
  diagnosticSummary?: string; // Sintesi profilo / note riservate
  specialists?: string; // NPI, logopedista, psicomotricista, AEC/Educatore
  gloDate?: string; // Data programmata o svolta GLO
  // Contatti Famiglia
  contactParents?: StudentParentContact;
  // Altri contatti riservati (tutor, terapisti, educatori, ecc.) — cifrati in sensitiveEnc
  extraContacts?: StudentContact[];
  // Diario Note
  notes: StudentNote[];
  updatedAt?: string;
}

export type ViewMode =
  | "oggi"
  | "settimana"
  | "mese"
  | "impegni"
  | "scadenze"
  | "orario"
  | "classi"
  | "registro"
  | "circolari";
