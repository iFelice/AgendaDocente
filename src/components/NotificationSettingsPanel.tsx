import React, { useState } from "react";
import { Bell, BellOff, BadgeCheck, ShieldCheck, AlertCircle, Smartphone, Clock3, LoaderCircle } from "lucide-react";
import type { NotificationController } from "../hooks/useNotifications";
import { COMMON_REMINDER_OFFSETS, MAX_REMINDER_OFFSETS, MAX_REMINDER_OFFSET_MINUTES } from "../services/notifications/types";
import { GoogleSignInButton } from "./GoogleSignInButton";

interface NotificationSettingsPanelProps {
  controller: NotificationController;
  signedIn: boolean;
  onLogin?: () => Promise<void>;
}

function ReminderChoices({
  label,
  values,
  onChange,
}: {
  label: string;
  values: number[];
  onChange: (next: number[]) => void;
}) {
  const [customMinutes, setCustomMinutes] = useState("");
  const usedCustom = values.filter(value => !COMMON_REMINDER_OFFSETS.some(item => item.minutes === value));
  const addCustom = () => {
    const value = Number(customMinutes);
    if (!Number.isInteger(value) || value < 1 || value > MAX_REMINDER_OFFSET_MINUTES || values.includes(value) || values.length >= MAX_REMINDER_OFFSETS) return;
    onChange([...values, value].sort((a, b) => a - b));
    setCustomMinutes("");
  };
  return (
    <fieldset className="space-y-2">
      <legend className="font-semibold text-stone-800">{label}</legend>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
        {COMMON_REMINDER_OFFSETS.map(option => (
          <label key={option.minutes} className="flex min-h-[40px] items-center gap-2 text-stone-700">
            <input
              type="checkbox"
              checked={values.includes(option.minutes)}
              disabled={!values.includes(option.minutes) && values.length >= MAX_REMINDER_OFFSETS}
              onChange={event => {
                const next = new Set(values);
                if (event.target.checked) next.add(option.minutes); else next.delete(option.minutes);
                onChange([...next].sort((a, b) => a - b));
              }}
              className="h-4 w-4 rounded text-emerald-700 focus:ring-emerald-500"
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
      {usedCustom.length > 0 && (
        <div className="flex flex-wrap gap-2" aria-label="Intervalli personalizzati attivi">
          {usedCustom.map(value => (
            <button
              key={value}
              type="button"
              onClick={() => onChange(values.filter(item => item !== value))}
              className="rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-900"
              aria-label={`Rimuovi promemoria ${value} minuti prima`}
            >
              {value >= 1_440
                ? `${Math.floor(value / 1_440)} g ${value % 1_440 ? `${value % 1_440} min` : ""}`.trim()
                : `${value} min`}
              <span aria-hidden="true"> ×</span>
            </button>
          ))}
        </div>
      )}
      <div className="flex items-end gap-2">
        <label className="flex-1">
          <span className="mb-1 block text-[11px] text-stone-600">Aggiungi intervallo personalizzato (minuti)</span>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_REMINDER_OFFSET_MINUTES}
            value={customMinutes}
            onChange={event => setCustomMinutes(event.target.value)}
            onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); addCustom(); } }}
            className="min-h-[42px] w-full rounded-lg border border-stone-300 bg-white px-3 text-xs"
            placeholder="es. 120"
          />
        </label>
        <button
          type="button"
          onClick={addCustom}
          disabled={values.length >= MAX_REMINDER_OFFSETS || !Number.isInteger(Number(customMinutes)) || Number(customMinutes) < 1 || Number(customMinutes) > MAX_REMINDER_OFFSET_MINUTES || values.includes(Number(customMinutes))}
          className="min-h-[42px] rounded-lg border border-stone-300 bg-white px-3 font-semibold text-stone-700 disabled:opacity-40"
        >
          Aggiungi
        </button>
      </div>
    </fieldset>
  );
}

export const NotificationSettingsPanel: React.FC<NotificationSettingsPanelProps> = ({ controller, signedIn, onLogin }) => {
  const { preferences, pushSupported, permission, phase, message, busy, senderAvailable } = controller;
  const [loginBusy, setLoginBusy] = useState(false);
  const update = (next: NotificationController["preferences"]) => { void controller.savePreferences(next).catch(() => undefined); };

  return (
    <section className="space-y-4" aria-label="Impostazioni notifiche">
      <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4 space-y-2">
        <div className="flex items-center gap-2 text-emerald-900">
          <Bell className="h-4 w-4" aria-hidden="true" />
          <h3 className="text-sm font-bold">Promemoria e notifiche push</h3>
        </div>
        <p className="text-xs leading-relaxed text-stone-700">
          I promemoria sono indipendenti dall'orario dell'impegno. Gli intervalli scelti qui si applicano agli eventi nuovi e a quelli già presenti, inclusi quelli importati da Google; ogni evento può poi avere un'eccezione. Le lezioni settimanali ricorrenti della griglia oraria non generano push.
        </p>
        <p className="text-[11px] leading-relaxed text-stone-600">
          Per privacy, il testo push è generico e non contiene titolo, classe o note. La consegna quando l'app è chiusa richiede connessione al servizio notifiche e un dispositivo abilitato.
        </p>
      </div>

      {!signedIn ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-3">
          <div className="flex items-start gap-2 text-amber-950">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p className="text-xs leading-relaxed">Per associare in modo sicuro i promemoria al tuo dispositivo, accedi con l'account Google già usato dall'app. Verranno inviati al servizio solo date, orari, stato e preferenze dei promemoria; non titoli o note.</p>
          </div>
          {onLogin && (
            <GoogleSignInButton
              onClick={async () => {
                setLoginBusy(true);
                try { await onLogin(); } catch { /* login feedback is surfaced by the app */ } finally { setLoginBusy(false); }
              }}
              isLoading={loginBusy}
              text="Accedi per attivare i push"
              className="w-full"
            />
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-stone-200 bg-white p-4 space-y-3">
          <div className="flex items-start gap-3">
            <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${preferences.pushEnabled ? "bg-emerald-100 text-emerald-800" : "bg-stone-100 text-stone-600"}`}>
              {preferences.pushEnabled ? <Bell className="h-4 w-4" aria-hidden="true" /> : <BellOff className="h-4 w-4" aria-hidden="true" />}
            </div>
            <div className="min-w-0 flex-1">
              <h4 className="font-bold text-stone-900">Notifiche su questo dispositivo</h4>
              <p className="mt-0.5 text-[11px] leading-relaxed text-stone-600">
                {permission === "granted" ? "Permesso del sistema concesso." : permission === "denied" ? "Permesso negato nelle impostazioni del browser/dispositivo." : "Il browser chiederà il permesso solo quando attivi la funzione."}
              </p>
            </div>
          </div>

          {pushSupported === "install-required" && (
            <div role="status" className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-[11px] leading-relaxed text-blue-950">
              <Smartphone className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
              Su iPhone/iPad apri il sito in Safari, usa <strong>Condividi → Aggiungi alla schermata Home</strong>, poi avvia Agenda Docente dall'icona e riapri questa sezione.
            </div>
          )}
          {pushSupported === "not-configured" && (
            <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-[11px] leading-relaxed text-amber-950">
              Manca la chiave pubblica VAPID per questo client. Le notifiche con l'app chiusa non si possono attivare finché il deployment non è configurato.
            </div>
          )}
          {pushSupported === "unsupported" && (
            <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-[11px] leading-relaxed text-amber-950">
              Questo browser non espone il supporto richiesto per i push. Puoi comunque usare il badge sull'icona se il sistema lo supporta.
            </div>
          )}
          {pushSupported === "supported" && senderAvailable === false && (
            <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-[11px] leading-relaxed text-amber-950">
              Il server non risulta configurato o raggiungibile. Per la consegna con l'app chiusa servono Firestore Admin e le chiavi VAPID del mittente.
            </div>
          )}
          {pushSupported === "supported" && senderAvailable === null && (
            <p role="status" className="text-[11px] text-stone-500">Verifica della disponibilità del servizio notifiche…</p>
          )}

          <div className="flex flex-wrap gap-2">
            {!preferences.pushEnabled ? (
              <button
                type="button"
                disabled={busy || pushSupported !== "supported" || senderAvailable !== true}
                onClick={() => void controller.enablePush().catch(() => undefined)}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
              >
                {busy ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Bell className="h-4 w-4" aria-hidden="true" />}
                Attiva notifiche push
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={busy || senderAvailable !== true}
                  onClick={() => void controller.sendTest().catch(() => undefined)}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 font-semibold text-white disabled:opacity-50"
                >
                  {busy ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Bell className="h-4 w-4" aria-hidden="true" />}
                  Invia prova push
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void controller.disablePush().catch(() => undefined)}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-stone-300 bg-white px-4 font-semibold text-stone-700 disabled:opacity-50"
                >
                  Disattiva su questo dispositivo
                </button>
              </>
            )}
          </div>
        </div>
      )}

      <div className="rounded-xl border border-stone-200 bg-white p-4 space-y-4">
        <div className="flex items-center gap-2">
          <Clock3 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
          <h4 className="font-bold text-stone-900">Impostazioni predefinite</h4>
        </div>
        <p className="text-[11px] leading-relaxed text-stone-600">Gli intervalli evento si riferiscono all'ora di inizio o, per un evento senza orario, all'ora di riferimento qui sotto. Gli intervalli scadenza si riferiscono alla data limite effettiva. Le modifiche non cambiano gli impegni e gli avvisi già scaduti non vengono inviati retroattivamente.</p>

        <ReminderChoices
          label="Eventi (con orario o intera giornata)"
          values={preferences.eventOffsetsMinutes}
          onChange={values => update({ ...preferences, eventOffsetsMinutes: values })}
        />
        <ReminderChoices
          label="Scadenze (data limite effettiva)"
          values={preferences.deadlineOffsetsMinutes}
          onChange={values => update({ ...preferences, deadlineOffsetsMinutes: values })}
        />
        <label className="block">
          <span className="mb-1 block font-semibold text-stone-800">Ora di riferimento per eventi senza orario</span>
          <span className="mb-2 block text-[11px] text-stone-600">Per esempio: “1 giorno prima” verrà calcolato rispetto alle 09:00 della data dell'evento/scadenza.</span>
          <input
            type="time"
            value={preferences.dateOnlyTime}
            onChange={event => update({ ...preferences, dateOnlyTime: event.target.value || "09:00" })}
            className="min-h-[42px] rounded-lg border border-stone-300 bg-white px-3 text-xs"
          />
        </label>
        <label className="flex min-h-[44px] items-center gap-2 text-stone-700">
          <input
            type="checkbox"
            checked={preferences.badgeEnabled}
            onChange={event => update({ ...preferences, badgeEnabled: event.target.checked })}
            className="h-4 w-4 rounded text-emerald-700 focus:ring-emerald-500"
          />
          <span className="flex items-center gap-1.5"><BadgeCheck className="h-4 w-4 text-emerald-700" aria-hidden="true" />Mostra il numeretto sull'icona, se supportato</span>
        </label>
        <p className="text-[11px] text-stone-500">Il badge conta una volta ciascun evento incompleto già iniziato o con scadenza già arrivata, incluso oggi. Il sistema operativo può consentire di disattivarlo separatamente.</p>
      </div>

      {message && (
        <div role={phase === "error" ? "alert" : "status"} className={`flex items-start gap-2 rounded-xl border p-3 text-[11px] leading-relaxed ${phase === "error" ? "border-rose-200 bg-rose-50 text-rose-900" : "border-stone-200 bg-stone-50 text-stone-700"}`}>
          {phase === "error" ? <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" /> : <Bell className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />}
          <span className="flex-1">{message}</span>
          {preferences.pushEnabled && phase === "error" && (
            <button type="button" onClick={() => void controller.retrySync()} className="shrink-0 font-bold underline">Riprova</button>
          )}
        </div>
      )}

      {phase === "syncing" && <p role="status" className="text-[11px] text-stone-500">Aggiornamento promemoria sul server…</p>}
      <p className="text-[10px] leading-relaxed text-stone-500">Le lezioni ricorrenti della griglia oraria non generano notifiche; gli eventi registrati in agenda, anche quelli Google, sì. Se Google Calendar invia un proprio avviso, potresti riceverne due.</p>
    </section>
  );
};
