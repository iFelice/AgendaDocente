import type { EventReminderOverride } from "../../types";

export const MAX_REMINDER_OFFSETS = 8;
export const MAX_REMINDER_OFFSET_MINUTES = 43_200; // 30 giorni
export const DATE_ONLY_REMINDER_DEFAULT_TIME = "09:00";

/** Preferenze per questa installazione: i permessi push sono per dispositivo/browser. */
export interface NotificationPreferences {
  /** Push attivo su questo dispositivo (non equivale al permesso OS). */
  pushEnabled: boolean;
  /** Offset predefiniti per eventi con un orario. */
  eventOffsetsMinutes: number[];
  /** Offset predefiniti per le date limite, calcolati dall'ora configurata sotto. */
  deadlineOffsetsMinutes: number[];
  /** Ora locale di invio per eventi/scadenze senza un orario esplicito. */
  dateOnlyTime: string;
  /** Mostra il numero di eventi scaduti o in scadenza oggi sull'icona, se supportato. */
  badgeEnabled: boolean;
}

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  pushEnabled: false,
  eventOffsetsMinutes: [30],
  deadlineOffsetsMinutes: [1_440],
  dateOnlyTime: DATE_ONLY_REMINDER_DEFAULT_TIME,
  badgeEnabled: true,
};

export const COMMON_REMINDER_OFFSETS: ReadonlyArray<{ minutes: number; label: string }> = [
  { minutes: 0, label: "All'orario" },
  { minutes: 10, label: "10 minuti prima" },
  { minutes: 30, label: "30 minuti prima" },
  { minutes: 60, label: "1 ora prima" },
  { minutes: 1_440, label: "1 giorno prima" },
  { minutes: 10_080, label: "1 settimana prima" },
];

export function validReminderOffsets(value: unknown): value is number[] {
  return Array.isArray(value)
    && value.length <= MAX_REMINDER_OFFSETS
    && value.every(offset => Number.isInteger(offset) && offset >= 0 && offset <= MAX_REMINDER_OFFSET_MINUTES);
}

export function normalizeReminderOffsets(value: unknown, fallback: number[]): number[] {
  if (!validReminderOffsets(value)) return [...fallback];
  return Array.from(new Set(value)).sort((a, b) => a - b);
}

export function isValidEventReminderOverride(value: unknown): value is EventReminderOverride {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  if (v.mode === "none") return Object.keys(v).every(key => key === "mode");
  return v.mode === "custom"
    && validReminderOffsets(v.eventOffsetsMinutes)
    && validReminderOffsets(v.deadlineOffsetsMinutes)
    && Object.keys(v).every(key => ["mode", "eventOffsetsMinutes", "deadlineOffsetsMinutes"].includes(key));
}

export function normalizeNotificationPreferences(value: unknown): NotificationPreferences {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ...DEFAULT_NOTIFICATION_PREFERENCES };
  const v = value as Record<string, unknown>;
  const dateOnlyTime = typeof v.dateOnlyTime === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v.dateOnlyTime)
    ? v.dateOnlyTime
    : DEFAULT_NOTIFICATION_PREFERENCES.dateOnlyTime;
  return {
    pushEnabled: v.pushEnabled === true,
    eventOffsetsMinutes: normalizeReminderOffsets(v.eventOffsetsMinutes, DEFAULT_NOTIFICATION_PREFERENCES.eventOffsetsMinutes),
    deadlineOffsetsMinutes: normalizeReminderOffsets(v.deadlineOffsetsMinutes, DEFAULT_NOTIFICATION_PREFERENCES.deadlineOffsetsMinutes),
    dateOnlyTime,
    badgeEnabled: v.badgeEnabled !== false,
  };
}

/** UI-safe shorthand: an exact custom offset not in the preset list. */
export function isCommonReminderOffset(minutes: number): boolean {
  return COMMON_REMINDER_OFFSETS.some(item => item.minutes === minutes);
}
