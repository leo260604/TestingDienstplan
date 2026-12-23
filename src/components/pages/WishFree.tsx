'use client';
/* Einstellungen → Wunsch-frei: Tage markieren, an denen man nicht eingeteilt werden möchte */
import { useMemo, useState } from 'react';
import { useApp } from '../AppProvider';
import { DateField, Icon } from '../ui';
import { setUnavailable } from '@/server/actions/availability';
import { addDays, day, isoDate } from '@/lib/dates';

export function WishFree() {
  const { data, user, f, run, toast } = useApp();
  const today = isoDate(new Date());
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const mine = useMemo(() => (data.unavailable || []).filter((u) => u.employee === user.name && u.date >= today), [data.unavailable, user.name, today]);

  /* Zusammenhängende Tage mit gleicher Notiz als Zeitraum zeigen */
  const runs = useMemo(() => {
    const out: { from: string; to: string; note?: string; dates: string[] }[] = [];
    mine.forEach((u) => {
      const last = out[out.length - 1];
      if (last && isoDate(addDays(day(last.to), 1)) === u.date && (last.note || '') === (u.note || '')) {
        last.to = u.date;
        last.dates.push(u.date);
      } else out.push({ from: u.date, to: u.date, note: u.note, dates: [u.date] });
    });
    return out;
  }, [mine]);

  const add = async () => {
    if (!from) return toast('Bitte ein Datum wählen.');
    const end = to && to >= from ? to : from;
    const dates: string[] = [];
    for (let d = from; d <= end && dates.length < 120; d = isoDate(addDays(day(d), 1))) dates.push(d);
    setBusy(true);
    const r = await run(setUnavailable({ dates, on: true, note }));
    setBusy(false);
    if (r.ok) {
      setFrom('');
      setTo('');
      setNote('');
    }
  };

  return (
    <section className="settings-card wish-free" id="set-frei">
      <h2>Wunsch-frei</h2>
      <p className="muted wf-lead">Markiere Tage, an denen du nicht eingeteilt werden möchtest – z. B. für einen Termin. Deine Teamleitung sieht die Tage im Plan und bekommt beim Einteilen einen Hinweis. Es ist ein Wunsch, keine Abwesenheit: Urlaub trägst du weiterhin als Abwesenheit ein.</p>
      <div className="wf-form">
        <label className="wf-field">
          <span>Von</span>
          <DateField value={from} min={today} onChange={(v) => { setFrom(v); if (to && to < v) setTo(''); }} ariaLabel="Wunsch-frei von" />
        </label>
        <label className="wf-field">
          <span>Bis (optional)</span>
          <DateField value={to} min={from || today} onChange={setTo} ariaLabel="Wunsch-frei bis" />
        </label>
        <label className="wf-field wf-note">
          <span>Grund (optional)</span>
          <input className="input" value={note} maxLength={120} placeholder="z. B. Arzttermin" onChange={(e) => setNote(e.target.value)} />
        </label>
        <button type="button" className="btn primary" onClick={add} disabled={busy || !from}>
          <Icon name="plus" />
          Eintragen
        </button>
      </div>
      {runs.length ? (
        <ul className="wf-list">
          {runs.map((r) => (
            <li key={r.from}>
              <span className="wf-ic">
                <Icon name="cal" />
              </span>
              <div>
                <b>{r.from === r.to ? f.fmtWithWeekday(day(r.from)) : `${f.fmtIsoDate(r.from)} – ${f.fmtIsoDate(r.to)}`}</b>
                <small className="muted">{r.note || (r.dates.length > 1 ? `${r.dates.length} Tage` : 'Kein Grund angegeben')}</small>
              </div>
              <button type="button" className="btn ghost small" onClick={() => run(setUnavailable({ dates: r.dates, on: false }))} aria-label={`Wunsch-frei ${f.fmtIsoDate(r.from)} entfernen`}>
                <Icon name="trash" />
                Entfernen
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="wf-empty">
          <Icon name="cal" />
          <span>Noch keine Wunsch-frei-Tage. Tipp: Im Dienstplan geht es auch per Rechtsklick auf einen Tag.</span>
        </div>
      )}
    </section>
  );
}
