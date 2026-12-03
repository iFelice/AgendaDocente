import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDocs,
  getFirestore,
  serverTimestamp,
  setDoc,
  writeBatch,
} from "firebase/firestore";
import { auth, firebaseApp } from "../googleAuth";
import { database } from "../db";
import { effectiveDeadlineDate, isValidDate, localDateISO } from "../../utils/dates";
import type { CalendarEvent } from "../../types";
import { buildNotificationSchedule, countItemsNeedingAttention, safeNotificationDocumentId } from "./scheduling";
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  normalizeNotificationPreferences,
  type NotificationPreferences,
} from "./types";
import { isIOSDevice, isStandaloneDisplay } from "../../hooks/usePWAInstall";

const PREFERENCES_KEY = "notifications:preferences:v1";
const DEVICE_ID_KEY = "notifications:device-id:v1";
const OWNER_UID_KEY = "notifications:owner-uid:v1";
const VAPID_PUBLIC_KEY = import.meta.env?.VITE_WEB_PUSH_VAPID_PUBLIC_KEY?.trim() ?? "";
const MAX_BATCH_WRITES = 450;

export type PushSupport = "supported" | "unsupported" | "install-required" | "not-configured";

export function pushSupport(): PushSupport {
  if (!VAPID_PUBLIC_KEY) return "not-configured";
  if (typeof window === "undefined" || typeof navigator === "undefined") return "unsupported";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return "unsupported";
  if (isIOSDevice(navigator.userAgent, navigator.platform, navigator.maxTouchPoints) && !isStandaloneDisplay()) {
    return "install-required";
  }
  return "supported";
}

/** The server returns only this boolean; no secrets or account metadata leave it. */
export async function notificationSenderAvailable(): Promise<boolean> {
  if (typeof fetch !== "function") return false;
  try {
    const response = await fetch("/api/notifications/status", { cache: "no-store", headers: { Accept: "application/json" } });
    if (!response.ok) return false;
    const payload = await response.json() as { configured?: unknown };
    return payload.configured === true;
  } catch {
    return false;
  }
}

function firestore() {
  if (!firebaseApp) throw new Error("Firebase non è configurato. Le notifiche in background richiedono un account collegato.");
  return getFirestore(firebaseApp);
}

function requireUid(expectedUid?: string): string {
  const user = auth?.currentUser;
  if (!user) throw new Error("Accedi con il tuo account Google per attivare le notifiche in background.");
  if (expectedUid && user.uid !== expectedUid) throw new Error("L'account collegato è cambiato. Riapri la sezione Notifiche.");
  return user.uid;
}

export async function loadNotificationPreferences(): Promise<NotificationPreferences> {
  const row = await database.table("metadata").get(PREFERENCES_KEY);
  return normalizeNotificationPreferences(row?.value ?? DEFAULT_NOTIFICATION_PREFERENCES);
}

export async function saveNotificationPreferences(value: NotificationPreferences): Promise<NotificationPreferences> {
  const normalized = normalizeNotificationPreferences(value);
  await database.table("metadata").put({ key: PREFERENCES_KEY, value: normalized });
  return normalized;
}

async function notificationDeviceId(): Promise<string> {
  const row = await database.table("metadata").get(DEVICE_ID_KEY);
  if (typeof row?.value === "string" && /^[a-f0-9]{32}$/.test(row.value)) return row.value;
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi?.getRandomValues) throw new Error("Questo browser non può creare un identificativo sicuro per le notifiche.");
  const bytes = new Uint8Array(16);
  cryptoApi.getRandomValues(bytes);
  const id = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  await database.table("metadata").put({ key: DEVICE_ID_KEY, value: id });
  return id;
}

async function setNotificationOwner(uid: string | null): Promise<void> {
  if (uid) await database.table("metadata").put({ key: OWNER_UID_KEY, value: uid });
  else await database.table("metadata").delete(OWNER_UID_KEY);
}

export async function getNotificationOwner(): Promise<string | null> {
  const row = await database.table("metadata").get(OWNER_UID_KEY);
  return typeof row?.value === "string" ? row.value : null;
}

function applicationServerKey(): Uint8Array {
  const padding = "=".repeat((4 - VAPID_PUBLIC_KEY.length % 4) % 4);
  const base64 = (VAPID_PUBLIC_KEY + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  return Uint8Array.from(raw, character => character.charCodeAt(0));
}

async function activeRegistration(): Promise<ServiceWorkerRegistration> {
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration) throw new Error("Il service worker non è ancora attivo. Installa/apri l'app dalla sua origine HTTPS e riprova.");
  return navigator.serviceWorker.ready;
}

function deviceRef(uid: string, deviceId: string) {
  return doc(firestore(), "users", uid, "notificationDevices", deviceId);
}

function jobsCollection(uid: string, deviceId: string) {
  return collection(firestore(), "users", uid, "notificationDevices", deviceId, "jobs");
}

function eventsCollection(uid: string, deviceId: string) {
  return collection(firestore(), "users", uid, "notificationDevices", deviceId, "events");
}

function toMinimalNotificationEvent(
  event: CalendarEvent,
  timeZone: string,
  jobSchedule: Record<string, number>,
) {
  return {
    eventDate: event.date,
    deadlineDate: effectiveDeadlineDate(event) ?? null,
    completed: event.completed === true,
    sourceType: event.sourceType,
    timeZone,
    // The sender checks this allowlist immediately before delivery. An edit,
    // completion or deletion therefore makes a stale job inert, even if a
    // client reconciliation is still racing with the scheduler.
    jobSchedule,
  };
}

async function commitBatches(operations: Array<(batch: ReturnType<typeof writeBatch>) => void>): Promise<void> {
  for (let offset = 0; offset < operations.length; offset += MAX_BATCH_WRITES) {
    const batch = writeBatch(firestore());
    for (const operation of operations.slice(offset, offset + MAX_BATCH_WRITES)) operation(batch);
    await batch.commit();
  }
}

/**
 * Upload only schedule metadata (no title, class, notes or student information)
 * and reconcile this installation's jobs. The device subcollection keeps two
 * devices with different local-first data from deleting each other's reminders.
 */
export async function syncNotificationSchedule(
  expectedUid: string,
  events: readonly CalendarEvent[],
  preferences: NotificationPreferences,
): Promise<void> {
  const uid = requireUid(expectedUid);
  if (!preferences.pushEnabled) return;
  const deviceId = await notificationDeviceId();
  const ownerUid = await getNotificationOwner();
  if (ownerUid && ownerUid !== uid) throw new Error("Le notifiche di questo dispositivo appartengono a un altro account. Disattivale e riattivale con l'account corrente.");
  await setNotificationOwner(uid);

  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const deviceDocument = deviceRef(uid, deviceId);
  const subscription = await (await activeRegistration()).pushManager.getSubscription();
  if (!subscription) throw new Error("La sottoscrizione push di questo dispositivo non è più attiva. Riattiva le notifiche.");
  await setDoc(deviceDocument, {
    enabled: true,
    subscription: subscription.toJSON(),
    timeZone,
    badgeEnabled: preferences.badgeEnabled,
    updatedAt: serverTimestamp(),
  }, { merge: true });

  const eligibleEvents = events.filter(event => event && event.sourceType !== "orario");
  const schedule = buildNotificationSchedule(eligibleEvents, preferences);
  const desiredJobs = new Map(schedule.map(job => [job.id, job]));
  const schedulesByEvent = new Map<string, Record<string, number>>();
  for (const job of schedule) {
    const eventSchedule = schedulesByEvent.get(job.eventId) ?? {};
    eventSchedule[job.id] = job.fireAt.getTime();
    schedulesByEvent.set(job.eventId, eventSchedule);
  }
  const desiredEvents = new Map(eligibleEvents.map(event => [
    safeNotificationDocumentId(event.id),
    toMinimalNotificationEvent(event, timeZone, schedulesByEvent.get(event.id) ?? {}),
  ]));
  const [existingEventsSnapshot, existingJobsSnapshot] = await Promise.all([
    getDocs(eventsCollection(uid, deviceId)),
    getDocs(jobsCollection(uid, deviceId)),
  ]);

  const operations: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
  for (const snapshot of existingEventsSnapshot.docs) {
    if (!desiredEvents.has(snapshot.id)) operations.push(batch => batch.delete(snapshot.ref));
  }
  for (const [eventId, summary] of desiredEvents) {
    const existing = existingEventsSnapshot.docs.find(snapshot => snapshot.id === eventId)?.data();
    if (JSON.stringify(existing) === JSON.stringify(summary)) continue;
    const reference = doc(eventsCollection(uid, deviceId), eventId);
    operations.push(batch => batch.set(reference, summary));
  }

  for (const snapshot of existingJobsSnapshot.docs) {
    if (!desiredJobs.has(snapshot.id)) operations.push(batch => batch.delete(snapshot.ref));
  }
  for (const [jobId, job] of desiredJobs) {
    const reference = doc(jobsCollection(uid, deviceId), jobId);
    const existing = existingJobsSnapshot.docs.find(snapshot => snapshot.id === jobId)?.data();
    const sameFireTime = existing?.fireAt instanceof Timestamp
      && existing.fireAt.toMillis() === job.fireAt.getTime();
    // Preserve a server retry/backoff, active lease or sent status when the local
    // schedule did not change. A cancelled job becomes pending again if the user
    // reopens a completed event without moving its reminder.
    if (sameFireTime && ["pending", "sending", "sent", "failed"].includes(existing.state)) continue;
    const fireAt = Timestamp.fromDate(job.fireAt);
    operations.push(batch => batch.set(reference, {
      eventId: safeNotificationDocumentId(job.eventId),
      anchor: job.anchor,
      offsetMinutes: job.offsetMinutes,
      fireAt,
      nextAttemptAt: fireAt,
      state: "pending",
      attempts: 0,
      timeZone,
      createdAt: serverTimestamp(),
    }));
  }
  await commitBatches(operations);
}

export async function subscribeThisDevice(expectedUid: string, preferences: NotificationPreferences): Promise<void> {
  const uid = requireUid(expectedUid);
  const support = pushSupport();
  if (support === "not-configured") throw new Error("Il servizio push non è ancora configurato: manca la chiave pubblica VAPID.");
  if (support === "install-required") throw new Error("Su iPhone/iPad aggiungi prima Agenda Docente alla schermata Home, poi riaprila dall'icona.");
  if (support !== "supported") throw new Error("Questo browser non supporta le notifiche push dell'app.");
  if (database.mode !== "indexeddb") throw new Error("Archivio locale in sola lettura: le notifiche non sono state attivate.");

  let permission = Notification.permission;
  if (permission === "default") permission = await Notification.requestPermission();
  if (permission !== "granted") {
    throw new Error(permission === "denied"
      ? "Permesso notifiche negato. Riabilitalo nelle impostazioni del browser/dispositivo."
      : "Permesso notifiche non concesso.");
  }

  const registration = await activeRegistration();
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: applicationServerKey(),
    });
  }

  const deviceId = await notificationDeviceId();
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  await setDoc(deviceRef(uid, deviceId), {
    enabled: true,
    subscription: subscription.toJSON(),
    timeZone,
    badgeEnabled: preferences.badgeEnabled,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }, { merge: true });
  await setNotificationOwner(uid);
}

export async function unsubscribeThisDevice(uid: string): Promise<void> {
  const deviceId = await notificationDeviceId();
  const ownerUid = await getNotificationOwner();
  if (ownerUid && ownerUid !== uid) {
    const registration = await navigator.serviceWorker?.getRegistration();
    await registration?.pushManager.getSubscription().then(subscription => subscription?.unsubscribe()).catch(() => undefined);
    return;
  }
  const registration = await navigator.serviceWorker?.getRegistration();
  await registration?.pushManager.getSubscription().then(subscription => subscription?.unsubscribe()).catch(() => undefined);

  const [jobSnapshot, eventSnapshot] = await Promise.all([
    getDocs(jobsCollection(uid, deviceId)),
    getDocs(eventsCollection(uid, deviceId)),
  ]);
  const operations: Array<(batch: ReturnType<typeof writeBatch>) => void> = [batch => batch.delete(deviceRef(uid, deviceId))];
  for (const snapshot of jobSnapshot.docs) operations.push(batch => batch.delete(snapshot.ref));
  for (const snapshot of eventSnapshot.docs) operations.push(batch => batch.delete(snapshot.ref));
  await commitBatches(operations);
  await setNotificationOwner(null);
}

export async function sendTestPush(expectedUid: string): Promise<void> {
  const uid = requireUid(expectedUid);
  const deviceId = await notificationDeviceId();
  const ownerUid = await getNotificationOwner();
  if (ownerUid !== uid) throw new Error("Attiva prima le notifiche su questo dispositivo.");
  const registration = await activeRegistration();
  if (!(await registration.pushManager.getSubscription())) throw new Error("La sottoscrizione push non è attiva.");
  const jobId = `test-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const now = Timestamp.fromDate(new Date(Date.now() - 2_000));
  await setDoc(doc(jobsCollection(uid, deviceId), jobId), {
      eventId: "test",
      kind: "test",
      fireAt: now,
    nextAttemptAt: now,
    state: "pending",
    attempts: 0,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    createdAt: serverTimestamp(),
  });
}

export async function updateAppIconBadge(events: readonly CalendarEvent[], preferences: NotificationPreferences): Promise<void> {
  if (typeof navigator === "undefined") return;
  const badgeNavigator = navigator as Navigator & { setAppBadge?: (count?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
  try {
    if (!preferences.badgeEnabled) {
      await badgeNavigator.clearAppBadge?.();
      return;
    }
    const count = countItemsNeedingAttention(events, localDateISO());
    if (count === 0) await badgeNavigator.clearAppBadge?.();
    else await badgeNavigator.setAppBadge?.(count);
  } catch {
    // Icon badges are an enhancement; unsupported OS/browser behavior must not
    // affect the agenda or scheduled Web Push notifications.
  }
}

export function notificationBadgeCount(events: readonly CalendarEvent[], todayIso = new Date().toLocaleDateString("en-CA")): number {
  return countItemsNeedingAttention(events, todayIso);
}
