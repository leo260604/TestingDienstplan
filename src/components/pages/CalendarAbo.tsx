'use client';
/* Einstellungen → Kalender-Abo: eigene Dienste & Bereitschaften in Outlook, iPhone oder Google Kalender */
import { useEffect, useState } from 'react';
import { useApp } from '../AppProvider';
import { Icon, Toggle } from '../ui';
import { getCalendarAbo, getCalendarLink, resetCalendarLink, revokeAllCalendarLinks, setCalendarAboEnabled, type CalendarAboState } from '@/server/actions/account';

export function CalendarAbo() {
  const { run, ask, toast } = useApp();
  const [url, setUrl] = useState<string | null>(null);
  const [state, setState] = useState<CalendarAboState | null>(null);
  const [busy, setBusy] = useState(false);
  const load = async () => {
    const st = await getCalendarAbo();
    setState(st);
    setUrl(st.url || '');
  };
  useEffect(() => {
    load();
  }, []);
  const enabled = state?.enabled !== false;
  const admin = state?.isAdmin ? (
    <div className="cal-abo-admin">
      <div className="cal-abo-admin-row">
        <span className="cal-abo-ic">
          <Icon name="shield" />
        </span>
        <div>
          <b>Kalender-Abo für alle erlauben</b>
          <small className="muted">
            Nur für Admins sichtbar. Abo-Links funktionieren ohne Microsoft-365-Anmeldung – also auch auf privaten, nicht verwalteten Geräten. Ausgeschaltet liefern alle Links sofort keine Termine mehr.
          </small>
        </div>
        <Toggle
          on={enabled}
          label="Kalender-Abo für alle erlauben"
          onChange={async (v) => {
            if (!v && !(await ask('Kalender-Abo für alle deaktivieren? Bestehende Abos in Outlook, auf dem iPhone oder in Google bekommen ab sofort keine Termine mehr.', 'Deaktivieren'))) return;
            const r = await run(setCalendarAboEnabled(v));
            if (r.ok) await load();
          }}
        />
      </div>
      <div className="cal-abo-admin-foot">
        <small className="muted">{state.links === 1 ? '1 Person hat einen Abo-Link erstellt.' : `${state.links ?? 0} Personen haben einen Abo-Link erstellt.`}</small>
        {(state.links ?? 0) > 0 && (
          <button
            type="button"
            className="btn ghost small danger"
            onClick={async () => {
              if (!(await ask(`Alle ${state.links} Abo-Links ungültig machen? Jede Person muss danach – falls erlaubt – einen neuen Link erstellen und neu abonnieren.`, 'Alle ungültig machen'))) return;
              const r = await run(revokeAllCalendarLinks());
              if (r.ok) await load();
            }}
          >
            <Icon name="trash" />
            Alle Links ungültig machen
          </button>
        )}
      </div>
    </div>
  ) : null;
  const create = async () => {
    setBusy(true);
    const r = await getCalendarLink(true);
    setUrl(r?.url || '');
    if (state?.isAdmin) await load();
    setBusy(false);
  };
  const copy = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      toast('Link kopiert – in Outlook unter „Kalender hinzufügen → Aus dem Internet“ einfügen.');
    } catch {
      toast('Kopieren nicht möglich – bitte den Link markieren und kopieren.');
    }
  };
  const webcal = url ? url.replace(/^https?:/, 'webcal:') : '';
  const outlook = url ? `https://outlook.office.com/calendar/0/addfromweb?url=${encodeURIComponent(url)}&name=${encodeURIComponent('DienstPlan Pro')}` : '';
  const google = url ? `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}` : '';
  return (
    <section className="settings-card cal-abo" id="set-abo">
      <h2>Kalender-Abo</h2>
      <p className="muted cal-abo-lead">Deine Dienste, Bereitschaften und Abwesenheiten erscheinen automatisch in Outlook, auf dem iPhone oder in Google Kalender – Änderungen kommen von selbst nach (meist innerhalb einer Stunde).</p>
      {admin}
      {url === null ? (
        <div className="cal-abo-skel" aria-busy="true" aria-label="Wird geladen" />
      ) : !enabled ? (
        <div className="cal-abo-empty is-off">
          <span className="cal-abo-ic">
            <Icon name="lock" />
          </span>
          <div>
            <b>Kalender-Abo ist deaktiviert</b>
            <small className="muted">{state?.isAdmin ? 'Du hast das Kalender-Abo für alle ausgeschaltet. Schalte es oben wieder ein, um Links zu erstellen.' : 'Das Kalender-Abo wurde vom Admin für alle ausgeschaltet. Deine Dienste siehst du weiterhin hier in DienstPlan Pro.'}</small>
          </div>
        </div>
      ) : !url ? (
        <div className="cal-abo-empty">
          <span className="cal-abo-ic">
            <Icon name="cal" />
          </span>
          <div>
            <b>Noch kein Abo-Link</b>
            <small className="muted">Der Link ist persönlich – wer ihn kennt, sieht deine Termine. Gib ihn nicht weiter.</small>
          </div>
          <button type="button" className="btn primary" onClick={create} disabled={busy}>
            <Icon name="plus" />
            {busy ? 'Wird erstellt …' : 'Abo-Link erstellen'}
          </button>
        </div>
      ) : (
        <>
          <div className="cal-abo-link">
            <label htmlFor="cal-abo-url" className="sr-only">
              Persönlicher Abo-Link
            </label>
            <input id="cal-abo-url" readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
            <button type="button" className="btn primary" onClick={copy}>
              <Icon name="copy" />
              Kopieren
            </button>
          </div>
          <div className="cal-abo-apps">
            <a className="cal-abo-app" href={outlook} target="_blank" rel="noopener noreferrer">
              <Icon name="mail" />
              <span>
                <b>Outlook</b>
                <small>Im Browser hinzufügen</small>
              </span>
            </a>
            <a className="cal-abo-app" href={webcal}>
              <Icon name="phone" />
              <span>
                <b>iPhone / Mac</b>
                <small>Kalender-App öffnet sich</small>
              </span>
            </a>
            <a className="cal-abo-app" href={google} target="_blank" rel="noopener noreferrer">
              <Icon name="external" />
              <span>
                <b>Google Kalender</b>
                <small>Im Browser hinzufügen</small>
              </span>
            </a>
          </div>
          <div className="cal-abo-foot">
            <small className="muted">
              <Icon name="shield" />
              Persönlicher Link – nicht weitergeben. Enthalten sind die letzten 60 Tage und das nächste Jahr; Urlaub zur Freigabe erst nach der Bestätigung.
            </small>
            <button
              type="button"
              className="btn ghost small"
              onClick={async () => {
                if (!(await ask('Neuen Abo-Link erzeugen? Der bisherige Link funktioniert danach nicht mehr – Kalender, die ihn nutzen, musst du neu abonnieren.', 'Neuen Link erzeugen'))) return;
                const r = await run(resetCalendarLink());
                if (r.ok) setUrl((await getCalendarLink(false))?.url || '');
              }}
            >
              <Icon name="refresh" />
              Neuen Link erzeugen
            </button>
          </div>
        </>
      )}
    </section>
  );
}
