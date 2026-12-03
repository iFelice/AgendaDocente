import { isValidDate, isValidTime, eventDateError } from '../utils/dates';
import { isHttpsMeetingUrl } from '../utils/meetingLinks';
import { TEACHER_ROLE_KINDS, type StudentAssessment, type StudentScheduledAssessment } from '../types';
import { normalizeTeacherProfile } from '../utils/multiSchool';
import { isValidEventReminderOverride } from './notifications/types';

const VALID_CONTACT_ROLES = new Set(['tutore_legale','tutor','terapista','educatore','medico','altro']);
const contactString = (v: unknown) => typeof v === 'string' && v.length <= 200;
const contactNotes = (v: unknown) => typeof v === 'string' && v.length <= 500;
function extraContactsValidator(v: unknown): boolean {
  if (!Array.isArray(v)) return false;
  if (v.length > 20) return false;
  return v.every(c => record(c) && typeof c.id === 'string' && c.id.trim().length > 0
    && typeof c.role === 'string' && VALID_CONTACT_ROLES.has(c.role)
    && ['roleDetail','name','phone','email'].every(k => c[k] === undefined || contactString(c[k]))
    && (c.notes === undefined || contactNotes(c.notes)));
}

const record = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const strings = (v: unknown) => Array.isArray(v) && v.every(x => typeof x === 'string');
const text = (v: unknown) => typeof v === 'string';
const required = (v: unknown) => text(v) && (v as string).trim().length > 0;
const optional = (v: unknown, fn: (v: unknown) => boolean) => v === undefined || fn(v);
const bool = (v: unknown) => typeof v === 'boolean';
const number = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const nonEmptyText = (v: unknown) => text(v) && v.trim().length > 0;
const timestamp = (v: unknown) => nonEmptyText(v) && !Number.isNaN(Date.parse(v as string));
const boundedText = (max: number) => (v: unknown) => text(v) && v.length <= max;
const categories = ['lezione','consiglio_classe','collegio_docenti','dipartimento','dipartimento_sostegno','glo','pei','riunione','ricevimento_genitori','formazione','uscita_didattica','scadenza','promemoria','personale'];
function list(value: unknown, validate: (v: Record<string, any>) => boolean): boolean {
  return Array.isArray(value) && value.every(v => record(v) && required(v.id) && validate(v)) && new Set(value.map(v => v.id)).size === value.length;
}
function item(v: unknown): boolean {
  return record(v) && required(v.tempId) && required(v.title) && categories.includes(v.category) && text(v.date) && (v.date === '' || isValidDate(v.date))
    && optional(v.startTime, text) && optional(v.endTime, text) && ['VERDE','GIALLO','ROSSO'].includes(v.relevance)
    && text(v.relevanceReason) && bool(v.selectedForImport) && optional(v.isDeadline, bool)
    && ['className','subject','location','notes','rawSnippet','deadlineDate'].every(k => optional(v[k], text));
}
function timetable(v: unknown): boolean {
  return list(v, s => Number.isInteger(s.dayOfWeek) && s.dayOfWeek >= 1 && s.dayOfWeek <= 6 && Number.isInteger(s.periodNumber)
    && s.periodNumber > 0 && isValidTime(s.startTime) && isValidTime(s.endTime) && s.endTime > s.startTime && text(s.subject) && text(s.className)
    && ['classroom','campus','color'].every(k => optional(s[k], text)) && optional(s.isProvisional, bool)
    && ['coTeachingSubjects','coSupportTeachers','supportTeachers'].every(k => optional(s[k], strings)));
}
/**
 * Struttura della giornata scolastica dell'istituto (SchoolProfile.dayPeriods).
 * Campo opzionale e additivo: un backup legacy che non lo contiene resta valido.
 *
 * I limiti sono gli STESSI della validazione remota (src/services/sync/remoteSchema.ts):
 * ordinario 1..12, ore aggiuntive 0..11 sui soli giorni 1..6, cioe il tetto di 12 ore
 * al giorno gia in vigore nell'app. Un contratto piu permissivo qui farebbe passare in
 * un backup un profilo che la sincronizzazione poi rifiuta, lasciando dati importabili
 * ma non sincronizzabili. I due validatori restano duplicati e indipendenti di proposito
 * (nessuna dipendenza fra il servizio backup e quello di sync): a tenerli allineati sono
 * i test, che esercitano le stesse soglie su entrambi.
 */
const dayPeriodsInt = (v: unknown, min: number, max: number): boolean =>
  Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
function dayPeriodsValidator(v: unknown): boolean {
  if (!record(v)) return false;
  return optional(v.ordinaryPeriodsPerDay, n => dayPeriodsInt(n, 1, 12))
    && optional(v.extraPeriodsByDay, map => record(map) && Object.entries(map).every(([day, extra]) =>
      /^[1-6]$/.test(day) && dayPeriodsInt(extra, 0, 11)));
}
function periodSlotValidator(v: unknown): boolean {
  return record(v) && Number.isInteger(v.periodNumber) && v.periodNumber > 0
    && isValidTime(v.startTime) && isValidTime(v.endTime) && v.endTime > v.startTime
    && optional(v.label, text);
}
function timeSlotConfigValidator(v: unknown): boolean {
  return record(v) && isValidTime(v.firstHourStartTime)
    && Number.isInteger(v.periodsPerDay) && v.periodsPerDay > 0
    && Number.isInteger(v.standardDurationMinutes) && v.standardDurationMinutes > 0
    && optional(v.customSlots, slots => Array.isArray(slots) && slots.every(periodSlotValidator));
}

const assessmentTypes = ['oral', 'written', 'practical', 'other'];
const valueKinds = ['numeric', 'judgement'];
const assessmentText = (v: unknown, max: number) => text(v) && v.length <= max;

export function isValidStudentAssessment(v: unknown): v is StudentAssessment {
  if (!record(v) || !required(v.id) || !required(v.studentId) || !required(v.className)
    || !isValidDate(v.date) || !assessmentTypes.includes(v.assessmentType)
    || !valueKinds.includes(v.valueKind) || !timestamp(v.createdAt) || !timestamp(v.updatedAt)
    || !optional(v.schoolId, nonEmptyText) || !optional(v.schoolYear, nonEmptyText)
    || !optional(v.subject, value => assessmentText(value, 120))
    || !optional(v.note, value => assessmentText(value, 2000))) return false;
  if (v.valueKind === 'numeric') {
    return number(v.numericValue) && v.judgementValue === undefined;
  }
  return required(v.judgementValue) && assessmentText(v.judgementValue, 120) && v.numericValue === undefined;
}

export function validateStudentAssessment(v: unknown): asserts v is StudentAssessment {
  if (!isValidStudentAssessment(v)) throw new Error('Valutazione non valida.');
}

export function isValidStudentScheduledAssessment(v: unknown): v is StudentScheduledAssessment {
  return record(v) && required(v.id) && required(v.studentId) && required(v.className)
    && isValidDate(v.date) && assessmentTypes.includes(v.assessmentType)
    && ['scheduled', 'completed', 'cancelled'].includes(v.status)
    && timestamp(v.createdAt) && timestamp(v.updatedAt)
    && optional(v.schoolId, nonEmptyText) && optional(v.schoolYear, nonEmptyText)
    && optional(v.subject, value => assessmentText(value, 120))
    && optional(v.topic, value => assessmentText(value, 500))
    && optional(v.note, value => assessmentText(value, 2000))
    && v.numericValue === undefined && v.judgementValue === undefined && v.valueKind === undefined;
}

export function validateStudentScheduledAssessment(v: unknown): asserts v is StudentScheduledAssessment {
  if (!isValidStudentScheduledAssessment(v)) throw new Error('Prova programmata non valida.');
}

/** Validate the entire document before touching live storage, including nested arrays used by views. */
export function validateBackup(data: unknown): asserts data is Record<string, any> {
  if (!record(data) || ![2,3].includes(data.version)) throw new Error('Versione backup non supportata.');
  const p = data.profile;
  if (!record(p) || !required(p.id) || !text(p.fullName) || !text(p.schoolName) || !/^\d{4}\/\d{4}$/.test(p.schoolYear)
    || !['primarySubjects','classes','campuses'].every(k => strings(p[k])) || !Array.isArray(p.roles)
    || !p.roles.every(r => record(r) && TEACHER_ROLE_KINDS.includes(r.role) && optional(r.targetClass,text) && optional(r.description,text) && optional(r.label,text))
    || !optional(p.assignedStudents,strings) || !optional(p.isSupportTeacher,bool)
    || !optional(p.googleCalendarLinked,bool) || !optional(p.email,text) || !optional(p.googleCalendarAccount,text)
    || !optional(p.googleCalendarImportIds,strings)
    // G1.2.4: cache elenco calendari (solo metadata). Tollerante per elemento: una voce
    // malformata viene scartata in lettura e non invalida mai l'intero profilo/backup.
    || !optional(p.googleCalendarListCache, v => Array.isArray(v) && v.length <= 500)
    || !optional(p.schoolLevel,v => ['infanzia','primaria','ssig','ssiig'].includes(v as string))
    || !optional(p.schools, v => Array.isArray(v) && v.every(s => record(s) && required(s.id) && text(s.name) && optional(s.institutionalEmail,text) && optional(s.campuses,strings) && optional(s.schoolLevel,l => ['infanzia','primaria','ssig','ssiig'].includes(l as string)) && optional(s.weeklyHours,number) && optional(s.isPrimary,bool) && optional(s.active,bool) && optional(s.dayPeriods,dayPeriodsValidator) && optional(s.timeSlotConfig,timeSlotConfigValidator)))) throw new Error('Profilo nel backup non valido.');
  if (!list(data.events, e => required(e.title) && isValidDate(e.date) && bool(e.isAllDay) && eventDateError({ date: e.date, isAllDay: e.isAllDay, startTime: e.startTime, endTime: e.endTime }) === null && categories.includes(e.category)
    && ['manuale','circolare','orario','google_calendar','registro'].includes(e.sourceType)
    && ['startTime','endTime','className','subject','location','notes','sourceCircularTitle','sourceCircularId','sourceItemId','googleEventId','updatedAt','schoolId','deadlineDate'].every(k => optional(e[k],text))
    // Link videochiamata: https obbligatorio, come nell'editor e nell'import Google. Un
    // valore diverso rende l'intero backup non valido (stessa sorte degli altri campi
    // malformati): meglio rifiutare il ripristino che importare un link non apribile.
    && optional(e.meetingUrl, isHttpsMeetingUrl)
    && optional(e.completed,bool) && optional(e.syncedWithGoogle,bool) && optional(e.reminderMinutesBefore,number)
    && optional(e.reminderOverride,isValidEventReminderOverride))) throw new Error('Eventi nel backup non validi.');
  if (!list(data.circulars, c => text(c.title) && isValidDate(c.uploadDate) && ['pdf','image','text'].includes(c.fileType) && text(c.fileName)
    && number(c.extractedCount) && number(c.relevantCount) && optional(c.rawText,text) && optional(c.updatedAt,text) && optional(c.schoolId,required)
    && optional(c.extractedItems,v => Array.isArray(v) && v.every(item)))) throw new Error('Circolari nel backup non valide.');
  if (!list(data.students, s => text(s.fullName) && text(s.className) && Array.isArray(s.notes)
    && s.notes.every(n => record(n) && required(n.id) && isValidDate(n.date) && text(n.category) && text(n.title) && text(n.content) && text(n.createdAt))
    && ['birthDate','peiType','diagnosticSummary','specialists','gloDate','updatedAt'].every(k => optional(s[k],text))
    && optional(s.schoolId, nonEmptyText)
    && optional(s.schoolYear, nonEmptyText)
    && optional(s.status, status => status === 'active' || status === 'archived')
    && optional(s.archivedAt, timestamp)
    && optional(s.archivedReason, boundedText(500))
    && ['isSupportStudent','hasBesDsa','pdpApproved'].every(k => optional(s[k],bool)) && optional(s.supportHoursPerWeek,number)
    && optional(s.contactParents,v => record(v) && ['parentNames','phone','email','notes'].every(k => optional(v[k],text)))
    && optional(s.extraContacts, extraContactsValidator))) throw new Error('Alunni nel backup non validi.');
  const assessments = data.assessments ?? [];
  if (!Array.isArray(assessments) || new Set(assessments.map((assessment: any) => assessment?.id)).size !== assessments.length || !assessments.every(isValidStudentAssessment)) {
    throw new Error('Valutazioni nel backup non valide.');
  }
  const scheduledAssessments = data.scheduledAssessments ?? [];
  if (!Array.isArray(scheduledAssessments) || new Set(scheduledAssessments.map((item: any) => item?.id)).size !== scheduledAssessments.length || !scheduledAssessments.every(isValidStudentScheduledAssessment)) {
    throw new Error('Prove programmate nel backup non valide.');
  }
  if (data.version === 2) {
    if (!timetable(data.timetable)) throw new Error('Orario nel backup non valido.');
  } else if (!timetable(data.definitiveTimetable) || !timetable(data.provisionalTimetable)
    || !['auto','provvisorio','definitivo'].includes(data.timetableMode) || !bool(data.onboardingCompleted)
    || !optional(data.timeSlotConfig, timeSlotConfigValidator)) throw new Error('Orari o impostazioni nel backup non validi.');
}

const JOURNAL = 'agedoc_restore_journal_v1';
/** An interrupted multi-key restore rolls back at the next application startup. */
export function recoverBackupRestore(legacy: Pick<Storage, "getItem" | "setItem" | "removeItem"> = localStorage): void {
  const raw = legacy.getItem(JOURNAL);
  if (!raw) return;
  const previous: Record<string, string | null> = JSON.parse(raw);
  for (const [key, value] of Object.entries(previous)) {
    if (!key.startsWith('agedoc_') || key === JOURNAL || !(value === null || typeof value === 'string')) throw new Error('Registro ripristino non valido.');
  }
  for (const [key, value] of Object.entries(previous)) {
    if (value === null) legacy.removeItem(key); else legacy.setItem(key, value);
  }
  legacy.removeItem(JOURNAL);
}

export function restoreBackupValues(values: Record<string, string>): void {
  recoverBackupRestore();
  const previous = Object.fromEntries(Object.keys(values).map(k => [k, localStorage.getItem(k)]));
  // If there is insufficient room for the journal, nothing has changed yet.
  localStorage.setItem(JOURNAL, JSON.stringify(previous));
  try {
    for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value);
    localStorage.removeItem(JOURNAL);
  } catch (error) {
    // Release replacement values first so quota pressure cannot prevent rollback.
    for (const key of Object.keys(values)) localStorage.removeItem(key);
    recoverBackupRestore();
    throw error;
  }
}
