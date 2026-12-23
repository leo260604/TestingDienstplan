'use client';
/* „Jetzt erreichbar“: wer gerade Bereitschaft hat – nach Service gruppiert, mit Anruf- und Teams-Knopf */
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { useApp } from '../AppProvider';
import { Avatar, Heading, Icon } from '../ui';
import { PresenceDot, PresenceLabel, usePresence } from '../Presence';
import { addDays, day, isoDate } from '@/lib/dates';
import { isVariableStandby, standbyTimeByName, tRange } from '@/lib/entries';
import type { Entry } from '@/lib/types';

const mins = (t?: string) => {
  const [h, m] = String(t || '0:0').split(':').map(Number);
  return h * 60 + (m || 0);
};

/** Läuft die Bereitschaft gerade? (inkl. über Mitternacht vom Vortag) */
function activeAt(a: Entry, today: string, yesterday: string, now: number): boolean {
  if (!a.start || !a.end) return a.date === today;
  const s = mins(a.start),
    e = mins(a.end);
  const overnight = e <= s;
  if (a.date === today) return overnight ? now >= s : now >= s && now < e;
  if (a.date === yesterday && overnight) return now < e;
  return false;
}

/** Beginn als Zeitstempel (für „Demnächst“) */
const startTs = (a: Entry) => day(a.date).getTime() - 12 * 3600e3 + mins(a.start || '00:00') * 60e3;

export function OnCallNow() {
  const { data, f, teamColor } = useApp();
  const [tick, setTick] = useState(() => Date.now());
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setInterval(() => setTick(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const now = new Date(tick);
  const today = isoDate(now),
    yesterday = isoDate(addDays(now, -1)),
    nowMin = now.getHours() * 60 + now.getMinutes();
  const svcOf = (a: Entry) => standbyTimeByName(data.standbyTimes, data.teams, a.shift, a.team)?.service || '';
  const person = (name: string) => data.staff.find((p) => p.name === name);
  const absentToday = (name: string) => data.entries.find((x) => x.employee === name && x.date === today && x.isAbsence && x.approval !== 'pending' && !x.start);

  const { groups, soon, uncovered } = useMemo(() => {
    const sb = data.entries.filter((a) => a.kind === 'Bereitschaft' && !a.isAbsence);
    const active = sb.filter((a) => activeAt(a, today, yesterday, nowMin));
    const term = q.trim().toLowerCase();
    const hit = (a: Entry) => !term || [a.employee, a.team, a.shift, svcOf(a)].some((x) => x.toLowerCase().includes(term));
    const map = new Map<string, Entry[]>();
    active.filter(hit).forEach((a) => {
      const k = svcOf(a) || a.team;
      map.set(k, [...(map.get(k) || []), a]);
    });
    const groups = [...map.entries()].sort((x, y) => x[0].localeCompare(y[0], 'de'));
    /* Demnächst: die nächsten Bereitschaften in den kommenden 24 Stunden, die noch nicht laufen */
    const limit = tick + 24 * 3600e3;
    const soon = sb
      .filter((a) => !active.includes(a) && a.start && startTs(a) > tick && startTs(a) <= limit && hit(a))
      .sort((x, y) => startTs(x) - startTs(y))
      .slice(0, 8);
    /* Services ohne laufende Bereitschaft */
    const services = [...new Set(data.standbyTimes.map((t) => t.service).filter((s): s is string => !!s))];
    const covered = new Set(active.map(svcOf));
    const uncovered = services.filter((s) => !covered.has(s) && (!term || s.toLowerCase().includes(term)));
    return { groups, soon, uncovered };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.entries, data.standbyTimes, data.teams, today, yesterday, nowMin, q, tick]);

  const ids = useMemo(() => [...new Set(groups.flatMap(([, l]) => l.map((a) => person(a.employee)?.id).filter((x): x is string => !!x)))], [groups]); // eslint-disable-line react-hooks/exhaustive-deps
  const presence = usePresence(ids);
  const count = groups.reduce((s, [, l]) => s + l.length, 0);

  const card = (a: Entry) => {
    const p = person(a.employee);
    const num = (p?.phone || '').replace(/[^\d+]/g, '');
    const mail = p?.email || '';
    const abs = absentToday(a.employee);
    const c = teamColor(a.team);
    const endsTomorrow = a.start && a.end && mins(a.end) <= mins(a.start) && a.date === today;
    return (
      <article key={a.id} className="ocn-card" style={{ '--c': c } as CSSProperties}>
        <div className="ocn-person">
          <span className="presence-wrap">
            <Avatar name={a.employee} color={c} size={44} />
            {p && <PresenceDot p={presence[p.id]} />}
          </span>
          <div className="ocn-name">
            <b>{a.employee}</b>
            <small>
              {a.team} · {a.shift}
            </small>
            {p && <PresenceLabel p={presence[p.id]} />}
          </div>
          <span className="ocn-live" aria-label="Jetzt in Bereitschaft">
            <i />
            Jetzt
          </span>
        </div>
        <div className="ocn-meta">
          <span>
            <Icon name="clock" />
            {a.start && a.end ? `${tRange(a)} Uhr${endsTomorrow ? ' (bis morgen)' : a.date === yesterday ? ' (seit gestern)' : ''}` : isVariableStandby(a) ? 'variabel – ganzer Tag' : 'ganzer Tag'}
          </span>
          <span className={num ? '' : 'muted'}>
            <Icon name="phone" />
            {p?.phone || 'Keine Bereitschaftsnummer'}
          </span>
        </div>
        {abs && (
          <p className="ocn-warn">
            <Icon name="alert" />
            Heute als abwesend eingetragen ({abs.shift}) – bitte Vertretung prüfen.
          </p>
        )}
        <div className="ocn-actions">
          {num ? (
            <a className="btn primary" href={`tel:${num}`}>
              <Icon name="phone" />
              Anrufen
            </a>
          ) : (
            <span className="btn primary is-off" aria-disabled="true">
              <Icon name="phone" />
              Anrufen
            </span>
          )}
          {mail ? (
            <>
              <a className="btn" href={`https://teams.microsoft.com/l/call/0/0?users=${encodeURIComponent(mail)}`} target="_blank" rel="noopener noreferrer">
                <Icon name="chat" />
                Teams-Anruf
              </a>
              <a className="btn" href={`https://teams.microsoft.com/l/chat/0/0?users=${encodeURIComponent(mail)}`} target="_blank" rel="noopener noreferrer">
                <Icon name="chat" />
                Chat
              </a>
            </>
          ) : null}
        </div>
      </article>
    );
  };

  return (
    <div className="ocn-page">
      <Heading
        title="Jetzt erreichbar"
        actions={
          <label className="ocn-search">
            <Icon name="search" />
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Service, Team oder Person …" aria-label="Bereitschaft suchen" />
          </label>
        }
      />
      <p className="sub ocn-sub">
        Stand {now.toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' })} Uhr · {count === 1 ? '1 Person' : `${count} Personen`} in Bereitschaft · aktualisiert sich von selbst
      </p>

      {uncovered.length > 0 && (
        <div className="ocn-gap" role="status">
          <Icon name="alert" />
          <span>
            <b>Ohne Bereitschaft gerade:</b> {uncovered.join(', ')}
          </span>
        </div>
      )}

      {groups.length ? (
        groups.map(([k, list]) => (
          <section key={k} className="ocn-group">
            <h2>
              <Icon name={list.some((a) => svcOf(a)) ? 'build' : 'users'} />
              {k}
              <span className="ocn-n">{list.length}</span>
            </h2>
            <div className="ocn-grid">{list.map(card)}</div>
          </section>
        ))
      ) : (
        <div className="ocn-empty">
          <span className="ocn-empty-ic">
            <Icon name="moon" />
          </span>
          <b>{q ? 'Nichts gefunden' : 'Gerade hat niemand Bereitschaft'}</b>
          <small className="muted">{q ? 'Versuche einen anderen Begriff.' : 'Unten siehst du, wer als Nächstes übernimmt.'}</small>
        </div>
      )}

      {soon.length > 0 && (
        <section className="ocn-group ocn-soon">
          <h2>
            <Icon name="clock" />
            Demnächst (nächste 24 Stunden)
          </h2>
          <ul>
            {soon.map((a) => (
              <li key={a.id}>
                <Avatar name={a.employee} color={teamColor(a.team)} size={30} />
                <span>
                  <b>{a.employee}</b>
                  <small className="muted">
                    {svcOf(a) || a.team} · {a.shift}
                  </small>
                </span>
                <em>
                  {a.date === today ? 'heute' : f.fmtWithWeekday(day(a.date))} · {tRange(a)} Uhr
                </em>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
