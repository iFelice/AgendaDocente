import { createHash, randomUUID } from "node:crypto";
import { applicationDefault, cert, getApps, initializeApp, type ServiceAccount } from "firebase-admin/app";
import { FieldValue, getFirestore, Timestamp, type DocumentReference, type DocumentSnapshot, type Firestore } from "firebase-admin/firestore";
import webpush, { type PushSubscription } from "web-push";

const ADMIN_APP_NAME = "agenda-docente-notification-delivery";
const POLL_INTERVAL_MS = 20_000;
const MAX_CANDIDATES_PER_TICK = 100;
const MAX_SEND_ATTEMPTS = 8;
const MAX_JOB_AGE_MS = 24 * 60 * 60 * 1_000;
const LEASE_MS = 90_000;
const TERMINAL_NEXT_ATTEMPT_MS = 365 * 24 * 60 * 60 * 1_000;
const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000, 6 * 60 * 60_000];

type PushConfiguration = {
  publicKey: string;
  privateKey: string;
  subject: string;
  projectId: string;
};

type FirestoreTimestamp = Timestamp;

type NotificationJob = {
  eventId?: unknown;
  kind?: unknown;
  anchor?: unknown;
  fireAt?: unknown;
  nextAttemptAt?: unknown;
  state?: unknown;
  attempts?: unknown;
  timeZone?: unknown;
};

type NotificationDevice = {
  enabled?: unknown;
  subscription?: unknown;
  timeZone?: unknown;
  badgeEnabled?: unknown;
};

type MinimalEvent = {
  eventDate?: unknown;
  deadlineDate?: unknown;
  completed?: unknown;
  sourceType?: unknown;
  jobSchedule?: unknown;
};

function serverProjectId(env: NodeJS.ProcessEnv = process.env): string {
  return (env.FIREBASE_PROJECT_ID || env.VITE_FIREBASE_PROJECT_ID || env.GOOGLE_CLOUD_PROJECT || "").trim();
}

function hasAdminCredentials(env: NodeJS.ProcessEnv = process.env): boolean {
  const json = env.FIREBASE_ADMIN_SERVICE_ACCOUNT?.trim();
  if (json) {
    try {
      const serviceAccount = JSON.parse(json) as Record<string, unknown>;
      return typeof serviceAccount.client_email === "string"
        && typeof serviceAccount.private_key === "string";
    } catch {
      return false;
    }
  }
  return Boolean(
    (env.FIREBASE_CLIENT_EMAIL?.trim() && env.FIREBASE_PRIVATE_KEY?.trim())
    || env.GOOGLE_APPLICATION_CREDENTIALS?.trim()
    || env.K_SERVICE
    || env.GCE_METADATA_HOST,
  );
}

export function notificationDeliveryConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  const publicKey = env.WEB_PUSH_VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.WEB_PUSH_VAPID_PRIVATE_KEY?.trim();
  const subject = env.WEB_PUSH_VAPID_SUBJECT?.trim();
  return Boolean(
    publicKey
    && privateKey
    && subject
    && (/^mailto:[^\s@]+@[^\s@]+$/.test(subject) || /^https:\/\//.test(subject))
    && serverProjectId(env)
    && hasAdminCredentials(env),
  );
}

function loadPushConfiguration(env: NodeJS.ProcessEnv = process.env): PushConfiguration | null {
  if (!notificationDeliveryConfigured(env)) return null;
  return {
    publicKey: env.WEB_PUSH_VAPID_PUBLIC_KEY!.trim(),
    privateKey: env.WEB_PUSH_VAPID_PRIVATE_KEY!.trim(),
    subject: env.WEB_PUSH_VAPID_SUBJECT!.trim(),
    projectId: serverProjectId(env),
  };
}

function adminServiceAccount(env: NodeJS.ProcessEnv = process.env): ServiceAccount | null {
  const raw = env.FIREBASE_ADMIN_SERVICE_ACCOUNT?.trim();
  if (raw) {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      throw new Error("FIREBASE_ADMIN_SERVICE_ACCOUNT non contiene JSON valido.");
    }
    const projectId = typeof parsed.project_id === "string" ? parsed.project_id : undefined;
    const clientEmail = typeof parsed.client_email === "string" ? parsed.client_email : undefined;
    const privateKey = typeof parsed.private_key === "string" ? parsed.private_key.replace(/\\n/g, "\n") : undefined;
    if (!clientEmail || !privateKey) throw new Error("FIREBASE_ADMIN_SERVICE_ACCOUNT non contiene le credenziali richieste.");
    return { projectId, clientEmail, privateKey };
  }
  const clientEmail = env.FIREBASE_CLIENT_EMAIL?.trim();
  const privateKey = env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n").trim();
  if (clientEmail && privateKey) {
    return { projectId: serverProjectId(env), clientEmail, privateKey };
  }
  return null;
}

let cachedFirestore: Firestore | null = null;
function adminFirestore(configuration: PushConfiguration): Firestore {
  if (cachedFirestore) return cachedFirestore;
  const existing = getApps().find(app => app.name === ADMIN_APP_NAME);
  const account = adminServiceAccount();
  const app = existing ?? initializeApp({
    credential: account ? cert(account) : applicationDefault(),
    projectId: configuration.projectId,
  }, ADMIN_APP_NAME);
  cachedFirestore = getFirestore(app);
  return cachedFirestore;
}

function isTimestamp(value: unknown): value is FirestoreTimestamp {
  return value instanceof Timestamp || (
    !!value && typeof value === "object"
    && typeof (value as { toMillis?: unknown }).toMillis === "function"
  );
}

function timestampMillis(value: unknown): number | null {
  if (!isTimestamp(value)) return null;
  try {
    const result = value.toMillis();
    return Number.isFinite(result) ? result : null;
  } catch {
    return null;
  }
}

function subscriptionFromDevice(device: NotificationDevice): PushSubscription | null {
  if (!device.enabled || !device.subscription || typeof device.subscription !== "object") return null;
  const value = device.subscription as Record<string, unknown>;
  if (typeof value.endpoint !== "string" || typeof value.keys !== "object" || value.keys === null) return null;
  const keys = value.keys as Record<string, unknown>;
  if (typeof keys.p256dh !== "string" || typeof keys.auth !== "string") return null;
  if (!keys.p256dh || keys.p256dh.length > 256 || !keys.auth || keys.auth.length > 128) return null;

  let endpoint: URL;
  try {
    endpoint = new URL(value.endpoint);
  } catch {
    return null;
  }
  const host = endpoint.hostname.toLowerCase();
  const allowedHost = host === "fcm.googleapis.com"
    || host === "web.push.apple.com"
    || host.endsWith(".push.services.mozilla.com")
    || host.endsWith(".notify.windows.com");
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password
      || (endpoint.port && endpoint.port !== "443") || !allowedHost || endpoint.pathname.length > 4_000) {
    return null;
  }
  return {
    endpoint: endpoint.toString(),
    expirationTime: typeof value.expirationTime === "number" ? value.expirationTime : null,
    keys: { p256dh: keys.p256dh, auth: keys.auth },
  };
}

function dateInTimeZone(now: Date, timeZone: string): string {
  let zone = timeZone;
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone }).format(now);
  } catch {
    zone = "UTC";
  }
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function countDueBadgeItems(items: readonly MinimalEvent[], todayIso: string): number {
  let count = 0;
  for (const item of items) {
    if (item.completed === true || item.sourceType === "orario") continue;
    const eventDate = typeof item.eventDate === "string" ? item.eventDate : "";
    const deadlineDate = typeof item.deadlineDate === "string" ? item.deadlineDate : "";
    if ((eventDate && eventDate <= todayIso) || (deadlineDate && deadlineDate <= todayIso)) count++;
  }
  return count;
}

async function badgeCountForDevice(
  db: Firestore,
  deviceRef: DocumentReference,
  device: NotificationDevice,
  now: Date,
): Promise<number> {
  if (device.badgeEnabled !== true) return 0;
  const timeZone = typeof device.timeZone === "string" ? device.timeZone : "UTC";
  const events = await deviceRef.collection("events").get();
  return Math.min(99_999, countDueBadgeItems(events.docs.map(snapshot => snapshot.data() as MinimalEvent), dateInTimeZone(now, timeZone)));
}

function scheduleContains(jobId: string, job: NotificationJob, event: MinimalEvent): boolean {
  if (event.completed === true || event.sourceType === "orario") return false;
  const schedule = event.jobSchedule;
  if (!schedule || typeof schedule !== "object" || Array.isArray(schedule)) return false;
  const actual = (schedule as Record<string, unknown>)[jobId];
  const scheduledAt = timestampMillis(job.fireAt);
  return typeof actual === "number" && Number.isFinite(actual) && scheduledAt !== null && actual === scheduledAt;
}

function tagForJob(jobPath: string): string {
  // A stable opaque tag suppresses accidental duplicates without exposing event IDs.
  return createHash("sha256").update(jobPath).digest("hex").slice(0, 32);
}

export function privacySafePushPayload(
  job: Pick<NotificationJob, "kind" | "anchor">,
  badgeCount: number,
  badgeEnabled = true,
  opaqueTag = "",
): Record<string, unknown> {
  const isTest = job.kind === "test";
  return {
    kind: isTest ? "test" : job.anchor === "deadline" ? "deadline" : "event",
    badgeCount: Number.isInteger(badgeCount) && badgeCount >= 0 ? badgeCount : 0,
    badgeEnabled: badgeEnabled === true,
    tag: /^[a-f0-9]{32}$/.test(opaqueTag) ? opaqueTag : undefined,
  };
}

function retryDelay(attempts: number): number {
  return RETRY_DELAYS_MS[Math.min(Math.max(attempts - 1, 0), RETRY_DELAYS_MS.length - 1)];
}

function isPermanentPushError(error: unknown): boolean {
  const status = (error as { statusCode?: unknown } | null)?.statusCode;
  return status === 404 || status === 410 || status === 400 || status === 401 || status === 403;
}

function statePatch(state: string, now: Date, extra: Record<string, unknown> = {}) {
  return {
    state,
    updatedAt: FieldValue.serverTimestamp(),
    nextAttemptAt: Timestamp.fromDate(new Date(now.getTime() + TERMINAL_NEXT_ATTEMPT_MS)),
    ...extra,
  };
}

async function markDeviceSubscriptionInvalid(deviceRef: DocumentReference): Promise<void> {
  await deviceRef.set({ enabled: false, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
}

async function deliverClaimedJob(
  db: Firestore,
  configuration: PushConfiguration,
  jobRef: DocumentReference,
  claimId: string,
  now: Date,
): Promise<void> {
  const deviceRef = jobRef.parent.parent;
  if (!deviceRef) return;
  const initialJobSnapshot = await jobRef.get();
  const initialJob = initialJobSnapshot.data() as NotificationJob | undefined;
  if (!initialJob) return;

  const deviceSnapshot = await deviceRef.get();
  const device = deviceSnapshot.data() as NotificationDevice | undefined;
  if (!deviceSnapshot.exists || !device) {
    await jobRef.set(statePatch("cancelled", now, { reason: "device-missing" }), { merge: true });
    return;
  }
  const subscription = subscriptionFromDevice(device);
  if (!subscription) {
    await jobRef.set(statePatch("cancelled", now, { reason: "subscription-invalid" }), { merge: true });
    return;
  }

  const badgeCount = await badgeCountForDevice(db, deviceRef, device, now);
  const payload = privacySafePushPayload(initialJob, badgeCount, device.badgeEnabled === true, tagForJob(jobRef.path));
  const attempt = Number.isInteger(initialJob.attempts) ? Number(initialJob.attempts) : 1;

  try {
    await webpush.sendNotification(subscription, JSON.stringify(payload), {
      TTL: 60 * 60,
      urgency: "high",
      topic: tagForJob(jobRef.path),
      vapidDetails: {
        subject: configuration.subject,
        publicKey: configuration.publicKey,
        privateKey: configuration.privateKey,
      },
    });
    await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(jobRef);
      if (!snapshot.exists || snapshot.get("state") !== "sending" || snapshot.get("claimId") !== claimId) return;
      transaction.update(jobRef, statePatch("sent", new Date(), {
        sentAt: FieldValue.serverTimestamp(),
        claimId: FieldValue.delete(),
        attempts: attempt,
      }));
    });
  } catch (error) {
    const permanent = isPermanentPushError(error);
    if (permanent && ((error as { statusCode?: number }).statusCode === 404 || (error as { statusCode?: number }).statusCode === 410)) {
      await markDeviceSubscriptionInvalid(deviceRef);
    }
    const terminal = permanent || attempt >= MAX_SEND_ATTEMPTS;
    const failedAt = new Date();
    const nextAttemptAt = terminal
      ? new Date(failedAt.getTime() + TERMINAL_NEXT_ATTEMPT_MS)
      : new Date(failedAt.getTime() + retryDelay(attempt));
    const status = typeof (error as { statusCode?: unknown } | null)?.statusCode === "number"
      ? ` status=${(error as { statusCode: number }).statusCode}`
      : "";
    console.warn(`[Push] consegna ${terminal ? "interrotta" : "rinviata"}${status}.`);
    await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(jobRef);
      if (!snapshot.exists || snapshot.get("state") !== "sending" || snapshot.get("claimId") !== claimId) return;
      transaction.update(jobRef, {
        state: terminal ? "failed" : "pending",
        nextAttemptAt: Timestamp.fromDate(nextAttemptAt),
        attempts: attempt,
        updatedAt: FieldValue.serverTimestamp(),
        claimId: FieldValue.delete(),
        lastErrorStatus: (error as { statusCode?: number }).statusCode ?? null,
      });
    });
  }
}

async function claimJob(
  db: Firestore,
  jobRef: DocumentReference,
  now: Date,
): Promise<string | null> {
  const claimId = randomUUID();
  const deviceRef = jobRef.parent.parent;
  if (!deviceRef) return null;
  const nowMillis = now.getTime();

  return db.runTransaction(async transaction => {
    const jobSnapshot = await transaction.get(jobRef);
    if (!jobSnapshot.exists) return null;
    const job = jobSnapshot.data() as NotificationJob;
    const state = job.state;
    if (state !== "pending" && state !== "sending") return null;
    const nextAttemptAt = timestampMillis(job.nextAttemptAt);
    if (nextAttemptAt === null || nextAttemptAt > nowMillis) return null;
    const fireAt = timestampMillis(job.fireAt);
    if (fireAt === null) {
      transaction.update(jobRef, statePatch("cancelled", now, { reason: "invalid-fire-time" }));
      return null;
    }

    const deviceSnapshot = await transaction.get(deviceRef);
    const device = deviceSnapshot.data() as NotificationDevice | undefined;
    if (!deviceSnapshot.exists || !device?.enabled || !subscriptionFromDevice(device)) {
      transaction.update(jobRef, statePatch("cancelled", now, { reason: "device-disabled" }));
      return null;
    }

    const kind = job.kind === "test" ? "test" : "event";
    if (kind !== "test") {
      const eventId = typeof job.eventId === "string" ? job.eventId : "";
      if (!eventId || eventId.length > 900 || eventId.includes("/")) {
        transaction.update(jobRef, statePatch("cancelled", now, { reason: "invalid-event" }));
        return null;
      }
      const eventRef = deviceRef.collection("events").doc(eventId);
      const eventSnapshot = await transaction.get(eventRef);
      const event = eventSnapshot.data() as MinimalEvent | undefined;
      if (!eventSnapshot.exists || !event || !scheduleContains(jobRef.id, job, event)) {
        transaction.update(jobRef, statePatch("cancelled", now, { reason: "schedule-stale" }));
        return null;
      }
    }

    if (nowMillis - fireAt > MAX_JOB_AGE_MS) {
      transaction.update(jobRef, statePatch("expired", now, { reason: "too-late" }));
      return null;
    }

    const attempts = Number.isInteger(job.attempts) && Number(job.attempts) >= 0 ? Number(job.attempts) : 0;
    if (attempts >= MAX_SEND_ATTEMPTS) {
      transaction.update(jobRef, statePatch("failed", now, { reason: "attempt-limit" }));
      return null;
    }
    transaction.update(jobRef, {
      state: "sending",
      claimId,
      attempts: attempts + 1,
      nextAttemptAt: Timestamp.fromDate(new Date(nowMillis + LEASE_MS)),
      claimedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    return claimId;
  });
}

async function processDueNotifications(): Promise<void> {
  const configuration = loadPushConfiguration();
  if (!configuration) return;
  const db = adminFirestore(configuration);
  const now = new Date();
  const due = await db.collectionGroup("jobs")
    .where("state", "in", ["pending", "sending"])
    .where("nextAttemptAt", "<=", Timestamp.fromDate(now))
    .orderBy("nextAttemptAt", "asc")
    .limit(MAX_CANDIDATES_PER_TICK)
    .get();

  for (const candidate of due.docs) {
    try {
      const claimId = await claimJob(db, candidate.ref, new Date());
      if (claimId) await deliverClaimedJob(db, configuration, candidate.ref, claimId, new Date());
    } catch (error) {
      const status = typeof (error as { code?: unknown } | null)?.code === "number"
        ? ` code=${(error as { code: number }).code}`
        : "";
      console.warn(`[Push] elaborazione job non riuscita${status}.`);
    }
  }
}

let workerTimer: ReturnType<typeof setInterval> | null = null;
let workerRunning = false;
export function startNotificationDeliveryWorker(): void {
  if (workerTimer || workerRunning || !notificationDeliveryConfigured()) return;
  workerRunning = true;
  try {
    const configuration = loadPushConfiguration();
    if (!configuration) return;
    // Validate VAPID configuration once before accepting the background worker.
    webpush.setVapidDetails(configuration.subject, configuration.publicKey, configuration.privateKey);
    // Initialize Firestore synchronously so a malformed credential config is visible immediately.
    adminFirestore(configuration);
    void processDueNotifications().catch(() => console.warn("[Push] scansione pianificazioni non riuscita."));
    workerTimer = setInterval(() => {
      void processDueNotifications().catch(() => console.warn("[Push] scansione pianificazioni non riuscita."));
    }, POLL_INTERVAL_MS);
    workerTimer.unref?.();
    console.info("[Push] consegna in background attiva.");
  } catch {
    console.warn("[Push] consegna in background non disponibile: verifica le credenziali e la configurazione server.");
  } finally {
    workerRunning = false;
  }
}

export function stopNotificationDeliveryWorker(): void {
  if (workerTimer) clearInterval(workerTimer);
  workerTimer = null;
}

export function notificationDeliveryHealth(): { configured: boolean } {
  const configuration = loadPushConfiguration();
  if (!configuration) return { configured: false };
  try {
    webpush.setVapidDetails(configuration.subject, configuration.publicKey, configuration.privateKey);
    adminFirestore(configuration);
    return { configured: true };
  } catch {
    return { configured: false };
  }
}
