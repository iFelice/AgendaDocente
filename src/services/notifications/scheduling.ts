import type { CalendarEvent, EventReminderOverride } from "../../types";
import { effectiveDeadlineDate, isValidDate, isValidTime } from "../../utils/dates";
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  normalizeNotificationPreferences,
  normalizeReminderOffsets,
  type NotificationPreferences,
} from "./types";

export interface PlannedNotification {
  /** Stable Firestore document id; the event id itself is never included in a push body. */
  id: string;
  eventId: string;
  fireAt: Date;
  anchor: "event" | "deadline";
  offsetMinutes: number;
}

/** Parse a local civil date/time without converting the commitment's own time. */
export function localDateTime(dateIso: string, time: string): Date | null {
  if (!isValidDate(dateIso) || !isValidTime(time)) return null;
  const [year, month, day] = dateIso.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const value = new Date(year, month - 1, day, hour, minute, 0, 0);
  return Number.isNaN(value.getTime()) ? null : value;
}

function overrideOffsets(
  event: CalendarEvent,
  anchor: "event" | "deadline",
  defaults: NotificationPreferences,
): number[] {
  const override = event.reminderOverride;
  if (override?.mode === "none") return [];
  if (override?.mode === "custom") {
    return normalizeReminderOffsets(
      anchor === "event" ? override.eventOffsetsMinutes : override.deadlineOffsetsMinutes,
      [],
    );
  }
  // Older backups may contain the dormant single-offset field. Preserve its
  // meaning for the event itself; deadline defaults remain independently set.
  if (anchor === "event" && Number.isInteger(event.reminderMinutesBefore)
      && event.reminderMinutesBefore! >= 0 && event.reminderMinutesBefore! <= 43_200) {
    return [event.reminderMinutesBefore!];
  }
  return anchor === "event" ? defaults.eventOffsetsMinutes : defaults.deadlineOffsetsMinutes;
}

export function safeNotificationDocumentId(value: string): string {
  const encoded = encodeURIComponent(value);
  if (encoded.length <= 900) return encoded;
  // Application ids are normally short; keep a valid Firestore id if a legacy
  // imported id is unusually long, without storing any event content.
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < value.length; i++) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(value.charCodeAt(i))) * 0x100000001b3n);
  }
  return `long-${hash.toString(16).padStart(16, "0")}`;
}

function safeJobPart(value: string): string {
  return safeNotificationDocumentId(value);
}

/**
 * Resolve reminder instants for all agenda events. Normal timetable lessons
 * (`sourceType === "orario"`) are not agenda commitments and are deliberately
 * excluded; Google-imported events are included like every other event.
 *
 * The `date`/`startTime` fields are read-only inputs. Offsets are applied to a
 * copied local instant, never written back to the event.
 */
export function buildNotificationSchedule(
  events: readonly CalendarEvent[],
  rawPreferences: NotificationPreferences | unknown = DEFAULT_NOTIFICATION_PREFERENCES,
  now: Date = new Date(),
): PlannedNotification[] {
  const preferences = normalizeNotificationPreferences(rawPreferences);
  const earliestAllowed = now.getTime() - 5 * 60_000; // tolerate one scheduler tick of delay
  const jobs = new Map<string, PlannedNotification>();

  for (const event of events) {
    if (!event || !event.id || event.completed || event.sourceType === "orario") continue;
    const anchors: Array<{ kind: "event" | "deadline"; date: string; time: string }> = [];
    if (isValidDate(event.date)) {
      const eventTime = !event.isAllDay && isValidTime(event.startTime)
        ? event.startTime!
        : preferences.dateOnlyTime;
      anchors.push({ kind: "event", date: event.date, time: eventTime });
    }
    const deadlineDate = effectiveDeadlineDate(event);
    if (deadlineDate && isValidDate(deadlineDate)) {
      anchors.push({ kind: "deadline", date: deadlineDate, time: preferences.dateOnlyTime });
    }

    for (const anchor of anchors) {
      for (const offsetMinutes of overrideOffsets(event, anchor.kind, preferences)) {
        const anchorAt = localDateTime(anchor.date, anchor.time);
        if (!anchorAt) continue;
        const fireAt = new Date(anchorAt.getTime() - offsetMinutes * 60_000);
        if (fireAt.getTime() < earliestAllowed) continue;
        // If an event date and its deadline produce the exact same trigger,
        // keep one job instead of delivering two identical notifications.
        const dedupeKey = `${event.id}:${fireAt.getTime()}`;
        if (jobs.has(dedupeKey)) continue;
        const id = `${safeJobPart(event.id)}-${anchor.kind}-${offsetMinutes}`;
        jobs.set(dedupeKey, { id, eventId: event.id, fireAt, anchor: anchor.kind, offsetMinutes });
      }
    }
  }

  return [...jobs.values()].sort((a, b) => a.fireAt.getTime() - b.fireAt.getTime() || a.id.localeCompare(b.id));
}

/**
 * App-icon badge semantics: one count per incomplete agenda event that has
 * already started or has a deadline due by the user's local date. Google events
 * are included; recurring timetable lessons are not.
 */
export function countItemsNeedingAttention(events: readonly CalendarEvent[], todayIso: string): number {
  const seen = new Set<string>();
  for (const event of events) {
    if (!event || !event.id || event.completed || event.sourceType === "orario") continue;
    const eventIsDue = isValidDate(event.date) && event.date <= todayIso;
    const deadline = effectiveDeadlineDate(event);
    const deadlineIsDue = !!deadline && isValidDate(deadline) && deadline <= todayIso;
    if (eventIsDue || deadlineIsDue) seen.add(event.id);
  }
  return seen.size;
}

export function effectiveReminderOverride(value: unknown): EventReminderOverride | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const candidate = value as EventReminderOverride;
  if (candidate.mode === "none") return { mode: "none" };
  if (candidate.mode !== "custom") return undefined;
  return {
    mode: "custom",
    eventOffsetsMinutes: normalizeReminderOffsets(candidate.eventOffsetsMinutes, []),
    deadlineOffsetsMinutes: normalizeReminderOffsets(candidate.deadlineOffsetsMinutes, []),
  };
}
