'use client';
/* Einstellungen → Kalender-Abo: eigene Dienste & Bereitschaften in Outlook, iPhone oder Google Kalender */
import { useEffect, useState } from 'react';
import { useApp } from '../AppProvider';
import { Icon } from '../ui';
import { getCalendarLink, resetCalendarLink } from '@/server/actions/account';

export function CalendarAbo() {
  const { run, ask, toast } = useApp();
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    getCalendarLink(false).then((r) => setUrl(r?.url || ''));
  }, []);
  const create = async () => {
    setBusy(true);
    const r = await getCalendarLink(true);
    setUrl(r?.url || '');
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
      {url === null ? (
        <div className="cal-abo-skel" aria-busy="true" aria-label="Wird geladen" />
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
