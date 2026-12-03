import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { act, create } from "react-test-renderer";
import type { CalendarEvent, TeacherProfile } from "../src/types";
import {
  buildNotificationSchedule,
  countItemsNeedingAttention,
  localDateTime,
  safeNotificationDocumentId,
} from "../src/services/notifications/scheduling";
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  isValidEventReminderOverride,
  normalizeNotificationPreferences,
  normalizeReminderOffsets,
  validReminderOffsets,
} from "../src/services/notifications/types";
import { EventModal } from "../src/components/EventModal";
import { validateBackup } from "../src/services/backup";
import { emptyInstallation } from "../src/services/storage";
import { sanitizeRemoteCalendarEvent } from "../src/services/sync/remoteSchema";
import {
  countDueBadgeItems,
  notificationDeliveryConfigured,
  privacySafePushPayload,
} from "../server/notificationDelivery";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const profile: TeacherProfile = {
  id: "profile-notifications",
  fullName: "Docente Test",
  schoolName: "Istituto Test",
  schoolYear: "2026/2027",
  primarySubjects: [],
  classes: [],
  campuses: [],
  roles: [],
};

function event(partial: Partial<CalendarEvent> & Pick<CalendarEvent, "id" | "date">): CalendarEvent {
  return {
    title: "Evento che non deve essere inviato al server",
    category: "promemoria",
    startTime: "11:00",
    endTime: "12:00",
    isAllDay: false,
    sourceType: "manuale",
    completed: false,
    ...partial,
  };
}

const prefs = {
  ...DEFAULT_NOTIFICATION_PREFERENCES,
  pushEnabled: true,
  eventOffsetsMinutes: [10, 30],
  deadlineOffsetsMinutes: [1_440],
  dateOnlyTime: "09:00",
};

test("normalizza intervalli multipli e rifiuta configurazioni fuori limite", () => {
  assert.equal(validReminderOffsets([0, 10, 30, 43_200]), true);
  assert.equal(validReminderOffsets([-1]), false);
  assert.equal(validReminderOffsets([43_201]), false);
  assert.equal(validReminderOffsets(Array(9).fill(30)), false);
  assert.deepEqual(normalizeReminderOffsets([30, 10, 30], []), [10, 30]);
  assert.deepEqual(normalizeNotificationPreferences({ dateOnlyTime: "25:61" }).eventOffsetsMinutes, [30]);
  assert.equal(normalizeNotificationPreferences({ dateOnlyTime: "25:61" }).dateOnlyTime, "09:00");
});

test("ID Firestore notifiche sono sicuri, stabili e limitati anche per ID evento molto lunghi", () => {
  assert.equal(safeNotificationDocumentId("agenda/evento 1"), "agenda%2Fevento%201");
  assert.equal(safeNotificationDocumentId("scuola-é"), "scuola-%C3%A9");
  assert.equal(safeNotificationDocumentId("a".repeat(900)), "a".repeat(900));
  const longId = "evento/" + "x".repeat(1_000);
  const encoded = safeNotificationDocumentId(longId);
  assert.match(encoded, /^long-[a-f0-9]{16}$/);
  assert.ok(encoded.length <= 900);
  assert.equal(safeNotificationDocumentId(longId), encoded, "la codifica resta stabile fra client e worker");
  const jobs = buildNotificationSchedule([event({ id: longId, date: "2026-12-10" })], prefs, new Date(2026, 11, 1));
  assert.ok(jobs.length > 0);
  assert.ok(jobs.every(job => job.id.length <= 900 && job.eventId === longId));
});

test("override per evento distingue predefiniti, nessun promemoria e offset personalizzati", () => {
  assert.equal(isValidEventReminderOverride({ mode: "none" }), true);
  assert.equal(isValidEventReminderOverride({ mode: "none", eventOffsetsMinutes: [] }), false);
  assert.equal(isValidEventReminderOverride({ mode: "custom", eventOffsetsMinutes: [0, 10], deadlineOffsetsMinutes: [] }), true);
  assert.equal(isValidEventReminderOverride({ mode: "custom", eventOffsetsMinutes: [99_999], deadlineOffsetsMinutes: [] }), false);
});

test("pianifica più promemoria rispetto all'ora evento e alla data limite reale, senza mutare l'evento", () => {
  const googleEvent = event({
    id: "google-event-1",
    sourceType: "google_calendar",
    googleEventId: "google-origin-id",
    date: "2026-12-10",
    deadlineDate: "2026-12-15",
    startTime: "11:00",
    endTime: "12:00",
  });
  const before = { ...googleEvent };
  const jobs = buildNotificationSchedule([googleEvent], prefs, new Date(2026, 11, 1, 8));
  assert.deepEqual(jobs.map(job => [job.anchor, job.offsetMinutes, job.fireAt.getTime()]), [
    ["event", 30, new Date(2026, 11, 10, 10, 30).getTime()],
    ["event", 10, new Date(2026, 11, 10, 10, 50).getTime()],
    ["deadline", 1_440, new Date(2026, 11, 14, 9).getTime()],
  ]);
  assert.deepEqual(googleEvent, before, "date, startTime ed endTime restano intatti");
});

test("date senza orario e scadenze usano le 09:00 locali; l'ora dell'impegno non viene spostata", () => {
  const allDay = event({ id: "all-day", date: "2026-12-10", isAllDay: true, startTime: undefined, endTime: undefined });
  const jobs = buildNotificationSchedule([allDay], { ...prefs, eventOffsetsMinutes: [30] }, new Date(2026, 11, 1, 8));
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].fireAt.getTime(), new Date(2026, 11, 10, 8, 30).getTime());
  assert.equal(localDateTime("2026-12-10", "09:00")?.getHours(), 9);
  assert.equal(allDay.date, "2026-12-10");
  assert.equal(allDay.startTime, undefined);
});

test("esclude solo eventi completati o del modello orario; gli eventi Google restano inclusi", () => {
  const google = event({ id: "google", sourceType: "google_calendar", date: "2026-12-10" });
  const timetable = event({ id: "slot", sourceType: "orario", date: "2026-12-10" });
  const completed = event({ id: "done", completed: true, date: "2026-12-10" });
  const jobs = buildNotificationSchedule([google, timetable, completed], prefs, new Date(2026, 11, 1));
  assert.equal(jobs.length, 2);
  assert.ok(jobs.every(job => job.eventId === "google"));
});

test("legacy reminderMinutesBefore resta utilizzabile; override none non genera job", () => {
  const legacy = event({ id: "legacy", date: "2026-12-10", reminderMinutesBefore: 60 });
  const muted = event({ id: "muted", date: "2026-12-10", reminderOverride: { mode: "none" } });
  const jobs = buildNotificationSchedule([legacy, muted], prefs, new Date(2026, 11, 1));
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].eventId, "legacy");
  assert.equal(jobs[0].offsetMinutes, 60);
});

test("badge locale conta una volta gli elementi incompleti scaduti o in scadenza oggi", () => {
  const items = [
    event({ id: "past", date: "2026-12-01" }),
    event({ id: "deadline-today", date: "2026-12-20", deadlineDate: "2026-12-03" }),
    event({ id: "today", date: "2026-12-03" }),
    event({ id: "completed", date: "2026-12-01", completed: true }),
    event({ id: "timetable", date: "2026-12-01", sourceType: "orario" }),
    event({ id: "future", date: "2026-12-04" }),
  ];
  assert.equal(countItemsNeedingAttention(items, "2026-12-03"), 3);
});

test("EventModal salva eccezioni senza cambiare date e orari di un evento Google", async () => {
  const imported = event({
    id: "imported-google",
    sourceType: "google_calendar",
    googleEventId: "external-google-id",
    date: "2026-12-10",
    startTime: "11:00",
    endTime: "12:00",
  });
  let saved: CalendarEvent | null = null;
  let renderer: any;
  await act(async () => {
    renderer = create(React.createElement(EventModal, {
      isOpen: true,
      onClose: () => {},
      eventToEdit: imported,
      profile,
      onSave: (next: CalendarEvent) => { saved = next; },
    }));
  });
  const mode = renderer.root.find((node: any) => node.type === "select" && node.props.id === "event-reminder-mode");
  await act(async () => { mode.props.onChange({ target: { value: "custom" } }); });
  const tenMinuteReminder = renderer.root.find((node: any) => node.type === "input" && node.props.id === "event-reminder-event-10");
  await act(async () => { tenMinuteReminder.props.onChange({ target: { checked: true } }); });
  const form = renderer.root.find((node: any) => node.type === "form");
  await act(async () => { await form.props.onSubmit({ preventDefault: () => {} }); });

  assert.ok(saved);
  assert.equal(saved!.date, "2026-12-10");
  assert.equal(saved!.startTime, "11:00");
  assert.equal(saved!.endTime, "12:00");
  assert.equal(saved!.sourceType, "google_calendar");
  assert.equal(saved!.googleEventId, "external-google-id");
  assert.deepEqual(saved!.reminderOverride, {
    mode: "custom",
    eventOffsetsMinutes: [10, 30],
    deadlineOffsetsMinutes: [1_440],
  });
});

test("backup e sync remoto accettano override validi e ripuliscono override malformati", () => {
  const valid = event({ id: "with-reminders", date: "2026-12-10", reminderOverride: {
    mode: "custom", eventOffsetsMinutes: [10, 30], deadlineOffsetsMinutes: [1_440],
  } });
  const backup = { version: 3, ...emptyInstallation(), events: [valid] };
  assert.doesNotThrow(() => validateBackup(backup));
  const poisoned = { ...valid, reminderOverride: { mode: "custom", eventOffsetsMinutes: [99_999], deadlineOffsetsMinutes: [] } };
  assert.equal((sanitizeRemoteCalendarEvent(poisoned) as CalendarEvent).reminderOverride, undefined);
  assert.throws(() => validateBackup({ ...backup, events: [poisoned] }), /Eventi nel backup non validi/);
});

test("mirror badge server-side conta le sole date dovute e il payload push non contiene contenuti evento", () => {
  const today = [
    { eventDate: "2026-12-03", deadlineDate: null, completed: false, sourceType: "manuale" },
    { eventDate: "2026-12-20", deadlineDate: "2026-12-03", completed: false, sourceType: "google_calendar" },
    { eventDate: "2026-12-01", deadlineDate: null, completed: true, sourceType: "manuale" },
    { eventDate: "2026-12-01", deadlineDate: null, completed: false, sourceType: "orario" },
  ];
  assert.equal(countDueBadgeItems(today, "2026-12-03"), 2);
  const payload = privacySafePushPayload({ kind: "event", anchor: "deadline" }, 2, true, "a".repeat(32));
  assert.deepEqual(Object.keys(payload).sort(), ["badgeCount", "badgeEnabled", "kind", "tag"]);
  assert.equal(JSON.stringify(payload).includes("Evento che non deve essere inviato"), false);
  assert.equal(notificationDeliveryConfigured({}), false);
  assert.equal(notificationDeliveryConfigured({
    FIREBASE_PROJECT_ID: "project-test",
    FIREBASE_ADMIN_SERVICE_ACCOUNT: JSON.stringify({ client_email: "push@example.test", private_key: "test-private-key" }),
    WEB_PUSH_VAPID_PUBLIC_KEY: "public",
    WEB_PUSH_VAPID_PRIVATE_KEY: "private",
    WEB_PUSH_VAPID_SUBJECT: "mailto:push@example.test",
  }), true);
});
