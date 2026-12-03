import { useCallback, useEffect, useRef, useState } from "react";
import type { CalendarEvent } from "../types";
import {
  getNotificationOwner,
  loadNotificationPreferences,
  notificationSenderAvailable,
  pushSupport,
  saveNotificationPreferences,
  sendTestPush,
  subscribeThisDevice,
  syncNotificationSchedule,
  unsubscribeThisDevice,
  updateAppIconBadge,
} from "../services/notifications/client";
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  normalizeNotificationPreferences,
  type NotificationPreferences,
} from "../services/notifications/types";

export type NotificationSyncPhase = "loading" | "idle" | "syncing" | "synced" | "error";

export interface NotificationController {
  preferences: NotificationPreferences;
  loaded: boolean;
  phase: NotificationSyncPhase;
  message: string | null;
  permission: NotificationPermission | "unsupported";
  busy: boolean;
  senderAvailable: boolean | null;
  pushSupported: ReturnType<typeof pushSupport>;
  savePreferences(value: NotificationPreferences): Promise<void>;
  enablePush(): Promise<void>;
  disablePush(): Promise<void>;
  sendTest(): Promise<void>;
  retrySync(): Promise<void>;
}

export function useNotifications(
  events: readonly CalendarEvent[],
  uid: string | null,
  online: boolean,
): NotificationController {
  const [preferences, setPreferences] = useState<NotificationPreferences>(DEFAULT_NOTIFICATION_PREFERENCES);
  const [loaded, setLoaded] = useState(false);
  const [phase, setPhase] = useState<NotificationSyncPhase>("loading");
  const [message, setMessage] = useState<string | null>(null);
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">("unsupported");
  const [busy, setBusy] = useState(false);
  const [senderAvailable, setSenderAvailable] = useState<boolean | null>(null);
  const latest = useRef({ events, preferences, uid, online });
  latest.current = { events, preferences, uid, online };
  const scheduleRun = useRef(0);

  const refreshPermission = useCallback(() => {
    setPermission(typeof Notification === "undefined" ? "unsupported" : Notification.permission);
  }, []);

  useEffect(() => {
    let active = true;
    void loadNotificationPreferences().then(value => {
      if (!active) return;
      setPreferences(value);
      setLoaded(true);
      setPhase("idle");
    }).catch(() => {
      if (!active) return;
      setPreferences(DEFAULT_NOTIFICATION_PREFERENCES);
      setLoaded(true);
      setPhase("error");
      setMessage("Impossibile leggere le preferenze locali delle notifiche.");
    });
    refreshPermission();
    const refreshSenderStatus = () => {
      void notificationSenderAvailable().then(value => { if (active) setSenderAvailable(value); });
    };
    refreshSenderStatus();
    window.addEventListener("focus", refreshPermission);
    window.addEventListener("focus", refreshSenderStatus);
    window.addEventListener("online", refreshSenderStatus);
    return () => {
      active = false;
      window.removeEventListener("focus", refreshPermission);
      window.removeEventListener("focus", refreshSenderStatus);
      window.removeEventListener("online", refreshSenderStatus);
    };
  }, [refreshPermission]);

  useEffect(() => {
    if (!loaded) return;
    const refreshBadge = () => { void updateAppIconBadge(events, preferences); };
    refreshBadge();
    let midnightTimer = 0;
    const scheduleNextMidnight = () => {
      const now = new Date();
      const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 2, 0);
      midnightTimer = window.setTimeout(() => {
        refreshBadge();
        scheduleNextMidnight();
      }, Math.max(1_000, nextMidnight.getTime() - now.getTime()));
    };
    scheduleNextMidnight();
    window.addEventListener("focus", refreshBadge);
    return () => {
      window.clearTimeout(midnightTimer);
      window.removeEventListener("focus", refreshBadge);
    };
  }, [events, loaded, preferences]);

  const syncNow = useCallback(async () => {
    const current = latest.current;
    if (!current.preferences.pushEnabled) {
      setPhase("idle");
      setMessage(null);
      return;
    }
    if (!current.uid) {
      setPhase("error");
      setMessage("Accedi con lo stesso account Google per aggiornare i promemoria inviati al server.");
      return;
    }
    if (!current.online) {
      setPhase("idle");
      setMessage("Modifiche locali in attesa di connessione; i promemoria sul server non sono ancora aggiornati.");
      return;
    }
    setPhase("syncing");
    try {
      const owner = await getNotificationOwner();
      if (owner && owner !== current.uid) {
        throw new Error("Le notifiche di questo dispositivo appartengono a un altro account. Disattivale e riattivale con l'account corrente.");
      }
      await syncNotificationSchedule(current.uid, current.events, current.preferences);
      setPhase("synced");
      setMessage("Promemoria aggiornati sul server. I contenuti delle notifiche restano generici.");
    } catch (error) {
      setPhase("error");
      setMessage(error instanceof Error ? error.message : "Non è stato possibile aggiornare i promemoria sul server.");
    }
  }, []);

  // Committed changes are local-first. Coalesce rapid edits and retry at the next
  // focus/online transition; the scheduled function remains the background sender.
  useEffect(() => {
    if (!loaded || !preferences.pushEnabled || !uid) return;
    const generation = ++scheduleRun.current;
    const timer = window.setTimeout(() => {
      if (generation === scheduleRun.current) void syncNow();
    }, 650);
    const onFocus = () => { if (generation === scheduleRun.current) void syncNow(); };
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [events, loaded, online, preferences, syncNow, uid]);

  const savePreferences = useCallback(async (value: NotificationPreferences) => {
    const normalized = normalizeNotificationPreferences(value);
    setPreferences(normalized);
    try {
      await saveNotificationPreferences(normalized);
      setMessage("Preferenze salvate su questo dispositivo.");
      setPhase("idle");
    } catch {
      setMessage("Non è stato possibile salvare le preferenze locali.");
      setPhase("error");
      throw new Error("Non è stato possibile salvare le preferenze locali.");
    }
  }, []);

  const enablePush = useCallback(async () => {
    setBusy(true);
    setMessage(null);
    try {
      if (!uid) throw new Error("Accedi con il tuo account Google prima di attivare i push.");
      if (!latest.current.online) throw new Error("Connettiti a Internet per associare il dispositivo al servizio di consegna.");
      const serviceReady = senderAvailable ?? await notificationSenderAvailable();
      setSenderAvailable(serviceReady);
      if (!serviceReady) throw new Error("Il servizio server per la consegna push non è configurato o non è raggiungibile.");
      await subscribeThisDevice(uid, preferences);
      const next = { ...preferences, pushEnabled: true };
      const saved = await saveNotificationPreferences(next);
      setPreferences(saved);
      refreshPermission();
      await syncNotificationSchedule(uid, latest.current.events, saved);
      setPhase("synced");
      setMessage("Notifiche attive su questo dispositivo; promemoria e date sono stati inviati al servizio di consegna.");
    } catch (error) {
      setPhase("error");
      setMessage(error instanceof Error ? error.message : "Attivazione delle notifiche non riuscita.");
      throw error;
    } finally {
      setBusy(false);
    }
  }, [preferences, refreshPermission, senderAvailable, uid]);

  const disablePush = useCallback(async () => {
    setBusy(true);
    setMessage(null);
    try {
      if (uid) await unsubscribeThisDevice(uid);
      const saved = await saveNotificationPreferences({ ...preferences, pushEnabled: false });
      setPreferences(saved);
      setPhase("idle");
      setMessage("Notifiche push disattivate su questo dispositivo.");
      refreshPermission();
    } catch (error) {
      // The local browser subscription is removed before Firestore cleanup. Keep
      // the local switch off even if the device is temporarily offline.
      const saved = await saveNotificationPreferences({ ...preferences, pushEnabled: false });
      setPreferences(saved);
      setPhase("error");
      setMessage(error instanceof Error ? error.message : "Disattivazione incompleta: riprova quando sei online.");
      refreshPermission();
    } finally {
      setBusy(false);
    }
  }, [preferences, refreshPermission, uid]);

  const sendTest = useCallback(async () => {
    if (!uid) throw new Error("Accedi con il tuo account Google.");
    if (!senderAvailable) throw new Error("Il servizio server per la consegna push non è disponibile.");
    setBusy(true);
    setMessage(null);
    try {
      await sendTestPush(uid);
      setMessage("Richiesta inviata. La notifica di prova può arrivare entro circa un minuto.");
      setPhase("synced");
    } catch (error) {
      setPhase("error");
      setMessage(error instanceof Error ? error.message : "Invio della prova non riuscito.");
      throw error;
    } finally {
      setBusy(false);
    }
  }, [senderAvailable, uid]);

  const retrySync = useCallback(async () => {
    if (!latest.current.online) {
      setMessage("Connettiti a Internet per aggiornare i promemoria sul server.");
      return;
    }
    await syncNow();
  }, [syncNow]);

  return {
    preferences,
    loaded,
    phase,
    message,
    permission,
    busy,
    senderAvailable,
    pushSupported: pushSupport(),
    savePreferences,
    enablePush,
    disablePush,
    sendTest,
    retrySync,
  };
}
