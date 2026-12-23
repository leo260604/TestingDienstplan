'use client';
/* Bereitschaft verwalten: Bereitschaftszeiten (nur Admin). Bereitschaften haben keine eigene Farbe – sie übernehmen die Teamfarbe. */
import { useRef, useState, type CSSProperties } from 'react';
import { useApp } from '../AppProvider';
import { Field, Heading, Icon, Modal, ModalActions, MultiPick, Picker, TimeRange, useOutside } from '../ui';
import { durationHours, fmtHours, hoursOf, WD_SHORT } from '@/lib/dates';
import {
  isVariableStandby,
  scaleSegments,
  shiftHexColor,
  standbyDays,
  standbyDaysLabel,
  standbyHol,
  standbyRestricted,
  standbyTimeAllTeams,
  standbyTimeTeams,
  standbyWdLabel,
  tRange,
} from '@/lib/entries';
import { canView } from '@/lib/access';
import { deleteStandbyTime, saveStandbyTime } from '@/server/actions/admin';
import type { StandbyTime, Team } from '@/lib/types';

const badge = (t: { name: string }) => String(t.name).replace(/^Team\s+/i, '').slice(0, 2).toUpperCase() || 'T';

export function StandbyAdmin() {
  const { ctx, data, user, teamColor } = useApp();
  const [edit, setEdit] = useState<StandbyTime | 'new' | string[] | null>(null);
  const [tab, setTab] = useState<'' | 'mine'>('');
  const [pick, setPick] = useState<string[]>([]);
  const [pickMine, setPickMine] = useState<string[]>([]);
  const [names, setNames] = useState<string[]>([]);
  const [art, setArt] = useState<'' | 'fix' | 'variabel'>('');
  const [q, setQ] = useState('');
  const [dd, setDd] = useState<'' | 'all' | 'mine' | 'names' | 'art'>('');
  const barRef = useRef<HTMLDivElement>(null);
  useOutside(!!dd, barRef, () => setDd(''));
  if (!canView(ctx, 'Bereitschaft verwalten')) return <Heading title="Zugriff nicht möglich" />;
  const admin = user.role === 'Admin';
  const times = data.standbyTimes;
  const teams = data.teams;
  const mine = teams.filter((t) => t.memberIds.includes(user.id) || t.leaderId === user.id || t.deputyId === user.id).map((t) => t.id);
  /* jedes Team zeigt alle Bereitschaften, die es einteilen kann */
  const own = (teamId: string) => times.filter((t) => standbyTimeAllTeams(t) || (t.teamIds || []).includes(teamId));
  const orphan = times.filter((t) => !standbyTimeAllTeams(t) && !standbyTimeTeams(t, teams).length);
  /* Auswahl der Teams; leer = alle */
  const allKeys = teams.map((t) => t.id);
  const picked = pick.filter((k) => allKeys.includes(k));
  const pickedMine = pickMine.filter((k) => mine.includes(k));
  const keys = tab === 'mine' ? (pickedMine.length ? pickedMine : mine) : picked.length ? picked : allKeys;
  const toggleIn = (all: string[], cur: string[], set: (v: string[]) => void, k: string) => {
    const base = cur.length ? cur : all;
    const next = base.includes(k) ? base.filter((x) => x !== k) : [...base, k];
    set(next.length === all.length || !next.length ? [] : next);
  };
  const nameList = [...new Set(times.map((t) => t.name))].sort((a, b) => a.localeCompare(b, 'de'));
  const pickedNames = names.filter((n) => nameList.includes(n));
  const ql = q.trim().toLowerCase();
  const rowOk = (t: StandbyTime) => (!pickedNames.length || pickedNames.includes(t.name)) && (!art || (art === 'variabel') === isVariableStandby(t));
  const qOk = (t: StandbyTime) => !ql || (t.name + ' ' + (t.service || '') + ' ' + (isVariableStandby(t) ? 'variabel' : `${t.start} ${t.end}`)).toLowerCase().includes(ql);
  const byStart = (a: StandbyTime, b: StandbyTime) => Number(isVariableStandby(a)) - Number(isVariableStandby(b)) || (a.start || '').localeCompare(b.start || '') || a.name.localeCompare(b.name, 'de');
  const anyFilter = picked.length > 0 || tab === 'mine' || pickedNames.length > 0 || !!art || !!ql;
  const narrow = pickedNames.length > 0 || !!art || !!ql;
  type Group = { key: string; title: string; sub: string; color: string; rows: StandbyTime[]; teamId?: string; lead?: string };
  const groups: Group[] = [];
  for (const tm of teams) {
    if (!keys.includes(tm.id)) continue;
    const list = own(tm.id);
    const titleHit = !!ql && tm.name.toLowerCase().includes(ql);
    const rows = list.filter((t) => rowOk(t) && (titleHit || qOk(t))).sort(byStart);
    if (!rows.length && narrow && !(titleHit && !pickedNames.length && !art)) continue;
    const lead = data.staff.find((p) => p.id === tm.leaderId)?.name;
    groups.push({ key: tm.id, teamId: tm.id, title: tm.name, sub: `${list.length ? `${list.length} ${list.length === 1 ? 'Bereitschaft' : 'Bereitschaften'}` : 'Keine Bereitschaft'}${lead ? ` · Leitung: ${lead}` : ''}`, color: teamColor(tm), rows, lead });
  }
  if (orphan.length && !anyFilter) groups.push({ key: '__none', title: 'Keinem Team zugeordnet', sub: 'Diese Bereitschaften kann derzeit kein Team einteilen', color: 'var(--muted)', rows: orphan.sort(byStart) });
  const total = new Set(groups.flatMap((g) => g.rows.map((r) => r.id))).size;
  /* Kennzahlen für die gewählten Teams (Team-Filter), unabhängig von Suche/Bereitschaft/Art */
  const scopeTeams = teams.filter((t) => keys.includes(t.id));
  const scopeTimes = times.filter((t) => scopeTeams.some((tm) => standbyTimeAllTeams(t) || (t.teamIds || []).includes(tm.id)));
  const fixN = scopeTimes.filter((t) => !isVariableStandby(t)).length;
  const varN = scopeTimes.length - fixN;
  const coveredTeams = scopeTeams.filter((t) => own(t.id).length);
  const missingTeams = scopeTeams.filter((t) => !own(t.id).length);
  const minutes = (list: StandbyTime[]) => {
    const m = new Uint8Array(1440);
    list.forEach((t) => {
      if (isVariableStandby(t)) return;
      scaleSegments(t.start, t.end).forEach(([a, b]) => m.fill(1, Math.round(a * 60), Math.round(b * 60)));
    });
    return m;
  };
  const cov = minutes(scopeTimes);
  const covH = Math.round((cov.reduce((n, v) => n + v, 0) / 60) * 10) / 10;
  const fullTeams = coveredTeams.filter((t) => minutes(own(t.id)).every((v) => v)).length;
  const hhmm = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
  const gaps: [number, number][] = [];
  for (let i = 0; i < 1440; ) {
    if (cov[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < 1440 && !cov[j]) j++;
    gaps.push([i, j]);
    i = j;
  }
  /* Lücke über Mitternacht zusammenfassen */
  if (gaps.length > 1 && gaps[0][0] === 0 && gaps[gaps.length - 1][1] === 1440) {
    const last = gaps.pop()!;
    gaps[0] = [last[0], gaps[0][1] + 1440];
  }
  const segs: [number, number][] = [];
  for (let i = 0; i < 1440; ) {
    if (!cov[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < 1440 && cov[j]) j++;
    segs.push([i, j]);
    i = j;
  }
  const teamDd = (list: Team[], sel: string[], toggle: (k: string) => void, reset: () => void) => (
    <div className="dz-dd" role="listbox" aria-multiselectable="true" aria-label="Teams anzeigen">
      <div className="dz-dd-head">
        <b>Teams anzeigen</b>
        {sel.length > 0 && (
          <button type="button" onClick={reset}>
            Alle auswählen
          </button>
        )}
      </div>
      {list.map((t) => {
        const on = !sel.length || sel.includes(t.id);
        const n = own(t.id).length;
        return (
          <label key={t.id} className={`dz-dd-item${on ? ' on' : ''}`}>
            <input type="checkbox" checked={on} onChange={() => toggle(t.id)} />
            <i style={{ background: teamColor(t) }} />
            <span>{t.name}</span>
            <em>{n}</em>
          </label>
        );
      })}
    </div>
  );
  const scale = (t: StandbyTime, fill: string) => (
    <div className={`mini-scale${isVariableStandby(t) ? ' is-variable' : ''}`}>
      {!isVariableStandby(t) &&
        scaleSegments(t.start, t.end).map(([a, b]) => <i key={a} style={{ left: `${(a / 24) * 100}%`, width: `${((b - a) / 24) * 100}%`, background: fill }} />)}
    </div>
  );
  const resetAll = () => {
    setTab('');
    setPick([]);
    setPickMine([]);
    setNames([]);
    setArt('');
    setQ('');
  };
  const teamName = (id: string) => teams.find((t) => t.id === id)?.name || '';
  return (
    <>
      <Heading
        title="Bereitschaft verwalten"
        actions={
          admin && (
            <button className="btn primary" onClick={() => setEdit('new')}>
              <Icon name="plus" />
              Bereitschaftszeit anlegen
            </button>
          )
        }
      />
      {!admin && (
        <div className="readonly-note">
          <Icon name="eye" />
          Bereitschaftszeiten kann nur ein Admin ändern.
        </div>
      )}
      <div className="sbx-stats">
        <div className="sbx-stat">
          <span className="sbx-stat-label">Bereitschaftszeiten</span>
          <b className="sbx-stat-val">{scopeTimes.length}</b>
          <span className="sbx-split" aria-hidden="true">
            {fixN > 0 && <i className="fix" style={{ flex: fixN }} />}
            {varN > 0 && <i className="var" style={{ flex: varN }} />}
          </span>
          <span className="sbx-legend">
            <span>
              <i className="fix" />
              {fixN} fix
            </span>
            <span>
              <i className="var" />
              {varN} variabel
            </span>
          </span>
        </div>
        <div className="sbx-stat">
          <span className="sbx-stat-label">Teams mit Bereitschaft</span>
          <b className="sbx-stat-val">
            {coveredTeams.length}
            <small> / {scopeTeams.length}</small>
          </b>
          <span className="sbx-teamdots">
            {scopeTeams.map((t) => (
              <i key={t.id} className={own(t.id).length ? 'on' : ''} style={{ '--c': teamColor(t) } as CSSProperties} title={`${t.name}: ${own(t.id).length ? `${own(t.id).length} ${own(t.id).length === 1 ? 'Bereitschaft' : 'Bereitschaften'}` : 'keine Bereitschaft'}`} />
            ))}
          </span>
          {missingTeams.length > 0 ? (
            <button
              type="button"
              className="ad-link sbx-stat-link"
              onClick={() => {
                setTab('');
                setPick(missingTeams.map((t) => t.id));
                setNames([]);
                setArt('');
                setQ('');
              }}
            >
              {missingTeams.length} {missingTeams.length === 1 ? 'Team' : 'Teams'} ohne Bereitschaft anzeigen
            </button>
          ) : (
            <span className="sbx-stat-ok">Alle Teams haben eine Bereitschaft</span>
          )}
        </div>
        <div className="sbx-stat">
          <span className="sbx-stat-label">Tagesabdeckung</span>
          <b className="sbx-stat-val">
            {covH}
            <small> / 24 Std.</small>
          </b>
          <span className="sbx-day" aria-hidden="true">
            {segs.map(([a, b]) => (
              <i key={a} style={{ left: `${(a / 1440) * 100}%`, width: `${((b - a) / 1440) * 100}%` }} />
            ))}
          </span>
          <span className="sbx-day-scale" aria-hidden="true">
            <span>00</span>
            <span>06</span>
            <span>12</span>
            <span>18</span>
            <span>24</span>
          </span>
          <span className={gaps.length ? 'sbx-stat-bad' : 'sbx-stat-ok'}>
            {!scopeTimes.length
              ? 'Noch keine Bereitschaft angelegt'
              : gaps.length
                ? `Nicht abgedeckt: ${gaps.map(([a, b]) => `${hhmm(a)}–${hhmm(b)}`).join(', ')}`
                : `Rund um die Uhr abgedeckt${coveredTeams.length ? ` · ${fullTeams} von ${coveredTeams.length} ${coveredTeams.length === 1 ? 'Team' : 'Teams'} einzeln` : ''}`}
          </span>
        </div>
      </div>
      <div className="dz-layout">
        <div className="dz-main">
          <div className="dz-bar sbx-bar" ref={barRef}>
            <div className="dz-seg" role="tablist" aria-label="Teams">
              <div className="dz-all">
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === ''}
                  aria-haspopup="listbox"
                  aria-expanded={dd === 'all'}
                  className={tab === '' ? 'on' : ''}
                  onClick={() => {
                    if (tab) setTab('');
                    setDd(tab || dd !== 'all' ? 'all' : '');
                  }}
                >
                  {picked.length ? `${picked.length} von ${teams.length} Teams` : 'Alle Teams'}
                  <em>{teams.length}</em>
                  <Icon name="chev" />
                </button>
                {dd === 'all' && teamDd(teams, picked, (k) => toggleIn(allKeys, picked, setPick, k), () => setPick([]))}
              </div>
              {mine.length > 0 && (
                <div className="dz-all">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === 'mine'}
                    aria-haspopup={mine.length > 1 ? 'listbox' : undefined}
                    aria-expanded={mine.length > 1 ? dd === 'mine' : undefined}
                    className={tab === 'mine' ? 'on' : ''}
                    onClick={() => {
                      if (tab !== 'mine') setTab('mine');
                      setDd(mine.length > 1 && (tab !== 'mine' || dd !== 'mine') ? 'mine' : '');
                    }}
                  >
                    {pickedMine.length ? `${pickedMine.length} von ${mine.length} meiner Teams` : 'Meine Teams'}
                    <em>{mine.length}</em>
                    {mine.length > 1 && <Icon name="chev" />}
                  </button>
                  {dd === 'mine' && teamDd(teams.filter((t) => mine.includes(t.id)), pickedMine, (k) => toggleIn(mine, pickedMine, setPickMine, k), () => setPickMine([]))}
                </div>
              )}
            </div>
            <div className="ad-ddw">
              <button type="button" className={`ad-ddbtn${pickedNames.length ? ' act' : ''}`} aria-expanded={dd === 'names'} onClick={() => setDd(dd === 'names' ? '' : 'names')}>
                <Icon name="moon" />
                {!pickedNames.length ? 'Bereitschaften' : pickedNames.length === 1 ? `Bereitschaft: ${pickedNames[0]}` : `${pickedNames.length} Bereitschaften`}
                <Icon name="down" className="ad-caret" />
              </button>
              {dd === 'names' && (
                <div className="dz-dd ad-dd" role="listbox" aria-multiselectable="true" aria-label="Bereitschaften anzeigen">
                  <div className="dz-dd-head">
                    <b>Bereitschaften anzeigen</b>
                    {pickedNames.length > 0 && (
                      <button type="button" onClick={() => setNames([])}>
                        Alle auswählen
                      </button>
                    )}
                  </div>
                  {nameList.map((n) => {
                    const on = pickedNames.includes(n);
                    const with_ = times.filter((t) => t.name === n);
                    const cnt = with_.some((t) => standbyTimeAllTeams(t)) ? teams.length : new Set(with_.flatMap((t) => t.teamIds || [])).size;
                    return (
                      <label key={n} className={`dz-dd-item${on || !pickedNames.length ? ' on' : ''}`}>
                        <input type="checkbox" checked={on} onChange={() => setNames(on ? pickedNames.filter((x) => x !== n) : [...pickedNames, n])} />
                        <span>{n}</span>
                        <em>{`${cnt} ${cnt === 1 ? 'Team' : 'Teams'}`}</em>
                      </label>
                    );
                  })}
                  {!nameList.length && <div className="muted sbx-ddempty">Noch keine Bereitschaften angelegt.</div>}
                </div>
              )}
            </div>
            <div className="ad-ddw">
              <button type="button" className={`ad-ddbtn${art ? ' act' : ''}`} aria-expanded={dd === 'art'} onClick={() => setDd(dd === 'art' ? '' : 'art')}>
                <Icon name="clock" />
                Art: {art === 'fix' ? 'fix' : art === 'variabel' ? 'variabel' : 'alle'}
                <Icon name="down" className="ad-caret" />
              </button>
              {dd === 'art' && (
                <div className="dz-dd ad-dd sbx-art" role="listbox" aria-label="Art der Bereitschaft">
                  {(
                    [
                      ['', 'Alle', times.length],
                      ['fix', 'Fix (feste Uhrzeit)', times.filter((t) => !isVariableStandby(t)).length],
                      ['variabel', 'Variabel', times.filter((t) => isVariableStandby(t)).length],
                    ] as const
                  ).map(([v, l, n]) => (
                    <label key={v} className={`dz-dd-item${art === v ? ' on' : ''}`}>
                      <input
                        type="radio"
                        name="sbx-art"
                        checked={art === v}
                        onChange={() => {
                          setArt(v);
                          setDd('');
                        }}
                      />
                      <span>{l}</span>
                      <em>{n}</em>
                    </label>
                  ))}
                </div>
              )}
            </div>
            <label className="search-field dz-search">
              <Icon name="search" />
              <input type="search" placeholder="Bereitschaft oder Team suchen …" aria-label="Bereitschaft oder Team suchen" value={q} onChange={(e) => setQ(e.target.value)} />
            </label>
          </div>
          <div className="ad-active">
            {anyFilter ? (
              <>
                <span>Gefiltert:</span>
                {tab === 'mine' && (
                  <button type="button" className="ad-tag" onClick={() => setTab('')}>
                    Meine Teams<span aria-label="entfernen">×</span>
                  </button>
                )}
                {tab === '' && picked.length > 3 && (
                  <button type="button" className="ad-tag" onClick={() => setPick([])}>
                    {picked.length} von {teams.length} Teams
                    <span aria-label="entfernen">×</span>
                  </button>
                )}
                {tab === '' &&
                  picked.length <= 3 &&
                  picked.map((k) => (
                    <button key={k} type="button" className="ad-tag" onClick={() => toggleIn(allKeys, picked, setPick, k)}>
                      {teamName(k)}
                      <span aria-label="entfernen">×</span>
                    </button>
                  ))}
                {pickedNames.map((n) => (
                  <button key={n} type="button" className="ad-tag" onClick={() => setNames(pickedNames.filter((x) => x !== n))}>
                    {n}
                    <span aria-label="entfernen">×</span>
                  </button>
                ))}
                {art && (
                  <button type="button" className="ad-tag" onClick={() => setArt('')}>
                    {art === 'fix' ? 'Fix' : 'Variabel'}
                    <span aria-label="entfernen">×</span>
                  </button>
                )}
                {ql && (
                  <button type="button" className="ad-tag" onClick={() => setQ('')}>
                    „{q.trim()}“<span aria-label="entfernen">×</span>
                  </button>
                )}
                <button type="button" className="ad-link" onClick={resetAll}>
                  Filter zurücksetzen
                </button>
              </>
            ) : (
              <span>
                {groups.length} {groups.length === 1 ? 'Team' : 'Teams'} mit {total} {total === 1 ? 'Bereitschaft' : 'Bereitschaften'}
              </span>
            )}
          </div>
          {groups.map((g) => {
            return (
              <section className="panel flush dz-team sbx-team" key={g.key} style={{ '--team': g.color } as CSSProperties}>
                <header className="dz-team-head">
                  <span className="dz-team-bar" />
                  <div className="dz-team-title">
                    <h2>{g.title}</h2>
                    <small className="muted">{g.sub}</small>
                  </div>
                  {admin && g.key !== '__none' && (
                    <button type="button" className="btn small dz-team-add" onClick={() => setEdit([g.teamId!])}>
                      <Icon name="plus" />
                      <span>Bereitschaft</span>
                    </button>
                  )}
                </header>
                {g.rows.length ? (
                  <table className="dz-table sbx-table">
                    <thead>
                      <tr>
                        <th>Bezeichnung</th>
                        <th>Zeit</th>
                        <th>Wochentage</th>
                        <th className="dz-col-scale">
                          <div className="scale-labels">
                            <span>00</span>
                            <span>06</span>
                            <span>12</span>
                            <span>18</span>
                            <span>24</span>
                          </div>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {g.rows.map((t) => {
                        const vari = isVariableStandby(t);
                        const fill = g.key === '__none' ? '#159da8' : g.color;
                        return (
                          <tr
                            key={t.id}
                            className={admin ? 'dz-row-edit' : ''}
                            tabIndex={admin ? 0 : undefined}
                            title={admin ? `${t.name} bearbeiten` : undefined}
                            onClick={admin ? () => setEdit(t) : undefined}
                            onKeyDown={admin ? (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setEdit(t)) : undefined}
                          >
                            <td className="dz-c-name">
                              <span className="shift-color-tag" style={{ '--shift-color': fill } as CSSProperties}>
                                <i />
                                {t.name}
                              </span>
                              {t.service && (
                                <small className="sbx-svc" title="Service">
                                  <Icon name="build" />
                                  {t.service}
                                </small>
                              )}
                            </td>
                            <td className="dz-c-time">
                              {vari ? (
                                <>
                                  <span className="pill sb-type var">Variabel</span>
                                  <small className="muted">ohne feste Uhrzeit</small>
                                </>
                              ) : (
                                <>
                                  <b>
                                    {t.start} – {t.end}
                                    {hoursOf(t.end) <= hoursOf(t.start) && <sup title="Endet am Folgetag"> +1</sup>}
                                  </b>
                                  <small className="muted">{fmtHours(durationHours(t.start, t.end))}</small>
                                </>
                              )}
                            </td>
                            <td className="dz-c-days">
                              <span className={`pill sb-days ${standbyRestricted(t) ? 'part' : ''}`}>{standbyDaysLabel(t)}</span>
                            </td>
                            <td className="dz-col-scale">{scale(t, fill)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                ) : (
                  <div className="dz-team-empty">
                    <span className="muted">{narrow ? 'Keine passende Bereitschaft in diesem Bereich.' : `${g.title} hat noch keine Bereitschaft.`}</span>
                    {admin && !narrow && g.teamId && (
                      <button type="button" className="btn small primary" onClick={() => setEdit([g.teamId!])}>
                        <Icon name="plus" />
                        Bereitschaft für {g.title} anlegen
                      </button>
                    )}
                  </div>
                )}
              </section>
            );
          })}
          {!groups.length && (
            <div className="empty-note sb-empty">
              {times.length ? (
                <>
                  Keine Bereitschaft passt zu diesen Filtern.{' '}
                  <button type="button" className="ad-link" onClick={resetAll}>
                    Filter zurücksetzen
                  </button>
                </>
              ) : admin ? (
                'Noch keine Bereitschaftszeiten. Lege die erste an und wähle die Teams, die sie haben sollen.'
              ) : (
                'Es sind noch keine Bereitschaftszeiten angelegt.'
              )}
            </div>
          )}
        </div>
      </div>
      {edit && <StandbyTimeEditor value={edit === 'new' || Array.isArray(edit) ? null : edit} initialTeams={Array.isArray(edit) ? edit : undefined} onClose={() => setEdit(null)} />}
    </>
  );
}

function StandbyTimeEditor({ value, onClose, initialTeams }: { value: StandbyTime | null; onClose: () => void; initialTeams?: string[] }) {
  const { data, run, ask, teamColor } = useApp();
  const [name, setName] = useState(value?.name || '');
  const [service, setService] = useState(value?.service || '');
  const [type, setType] = useState<'fix' | 'variabel'>(value && isVariableStandby(value) ? 'variabel' : 'fix');
  const [start, setStart] = useState(value?.start || '');
  const [end, setEnd] = useState(value?.end || '');
  const [days, setDays] = useState<number[]>(standbyDays(value || undefined));
  const [hol, setHol] = useState(standbyHol(value || undefined));
  const [teamIds, setTeamIds] = useState<string[]>(value ? standbyTimeTeams(value, data.teams).map((t) => t.id) : initialTeams || []);
  const vr = type === 'variabel';
  /* Gleicher Name ist für verschiedene Teams erlaubt – nur innerhalb eines Teams muss er eindeutig sein */
  const nameClash = (() => {
    const nm = name.trim().toLowerCase();
    if (!nm || !teamIds.length) return '';
    const all = teamIds.length === data.teams.length;
    const other = data.standbyTimes.find((t) => t.id !== value?.id && t.name.toLowerCase() === nm && (all || standbyTimeAllTeams(t) || teamIds.some((id) => (t.teamIds || []).includes(id))));
    if (!other) return '';
    const both = data.teams.filter((x) => teamIds.includes(x.id) && (all || standbyTimeAllTeams(other) || (other.teamIds || []).includes(x.id)));
    return `${both.map((x) => x.name).join(', ')} ${both.length === 1 ? 'hat' : 'haben'}`;
  })();
  /* Keine eigene Farbe: Anzeige in der Teamfarbe (bei genau einem Team), gespeichert bleibt der bisherige Wert */
  const color = teamIds.length === 1 ? teamColor(data.teams.find((t) => t.id === teamIds[0])) : '#159da8';
  const fill = color;
  const keepColor = shiftHexColor(value?.color || '#159da8');
  const problem = !name.trim()
    ? 'Bitte eine Bezeichnung eingeben.'
    : !days.length && !hol
      ? 'Bitte mindestens einen Wochentag oder Feiertage auswählen.'
      : nameClash
        ? `${nameClash} bereits eine Bereitschaft mit diesem Namen.`
        : !teamIds.length
          ? 'Bitte mindestens ein Team auswählen.'
          : !vr && (!start || !end)
            ? 'Bitte Beginn und Ende angeben.'
            : !vr && start === end
              ? 'Beginn und Ende dürfen nicht gleich sein.'
              : '';
  const over = !!start && !!end && hoursOf(end) <= hoursOf(start);
  return (
    <Modal
      title={value ? `${value.name} bearbeiten` : 'Bereitschaftszeit anlegen'}
      sub={value ? 'Bestehende Bereitschaftseinträge bleiben unverändert.' : 'Steht beim Einteilen der Bereitschaft für die gewählten Teams zur Auswahl.'}
      icon="clock"
      headStyle={{ background: color, color: '#fff', boxShadow: `0 6px 16px -6px ${color}` }}
      className="form-dialog sb-time-modal"
      onClose={onClose}
      onSubmit={async () => {
        const r = await run(saveStandbyTime({ id: value?.id, name, type, start, end, color: keepColor, days, hol, teamIds, service }));
        if (r.ok) onClose();
      }}
      footer={
        <ModalActions
          onCancel={onClose}
          okLabel={value ? 'Speichern' : 'Bereitschaftszeit anlegen'}
          disabled={!!problem}
          left={
            value ? (
              <button
                type="button"
                className="btn ghost danger-text"
                onClick={async () => {
                  if (!(await ask(`Bereitschaftszeit „${value.name}“ löschen? Bestehende Bereitschaftseinträge bleiben erhalten.`, 'Löschen'))) return;
                  const r = await run(deleteStandbyTime(value.id));
                  if (r.ok) onClose();
                }}
              >
                <Icon name="trash" />
                Löschen
              </button>
            ) : undefined
          }
        />
      }
    >
      <div className="sbt-grid">
        <div className="sbt-col">
          <Field label="Bezeichnung">
            <input maxLength={60} autoComplete="off" placeholder="z. B. Nachtbereitschaft" value={name} autoFocus onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Service" note="Für welchen Service die Bereitschaft gilt – steht in der Übersicht und in der Tagesansicht der Bereitschaft.">
            <input maxLength={80} autoComplete="off" list="sb-services" placeholder="z. B. Support Center, Netzwerk, Kasse" value={service} onChange={(e) => setService(e.target.value)} />
            <datalist id="sb-services">
              {[...new Set(data.standbyTimes.map((t) => t.service).filter(Boolean))].map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </Field>
          <MultiPick
            label="Teams mit dieser Bereitschaft"
            items={data.teams.map((t) => ({ value: t.id, label: t.name, color: teamColor(t), small: t.memberIds.length }))}
            selected={teamIds}
            onChange={setTeamIds}
            allLabel="Alle Teams"
            emptyLabel="Teams auswählen …"
          />
          <small className={`wp-note sb-team-note ${!teamIds.length && name ? 'bad' : ''}`}>
            {!teamIds.length ? 'Nur die gewählten Teams können diese Bereitschaft einteilen.' : teamIds.length === data.teams.length ? 'Alle Teams ausgewählt – gilt auch für später angelegte Teams.' : `${teamIds.length} von ${data.teams.length} Teams können diese Bereitschaft einteilen.`}
          </small>
          <Field label="Art der Bereitschaft">
            <Picker
              value={type}
              onChange={(v) => setType(v as 'fix' | 'variabel')}
              options={[
                { value: 'fix', label: 'Fix', sub: 'Mit fester Uhrzeit (Beginn – Ende)', pic: 'icon', icon: 'clock' },
                { value: 'variabel', label: 'Variabel', sub: 'Uhrzeit wird beim Einteilen eingegeben', pic: 'icon', icon: 'refresh', color: '#9b69c8' },
              ]}
            />
          </Field>
          {!vr && (
            <Field label="Zeitraum">
              <TimeRange start={start} end={end} onStart={setStart} onEnd={setEnd} />
            </Field>
          )}
        </div>
        <div className="sbt-col">
          <Field label="Mögliche Tage" note={!days.length && !hol ? 'Bitte mindestens einen Wochentag oder Feiertage auswählen.' : days.length === 7 && hol ? 'Kann an jedem Tag eingetragen werden.' : `Eintragbar an: ${days.length ? standbyWdLabel(days) : '—'}${hol ? ' sowie an Feiertagen (Mo–Fr)' : ''}.`}>
            <div className="wd-chips">
              {WD_SHORT.map((d, i) => (
                <label className="wd-chip" key={d}>
                  <input type="checkbox" checked={days.includes(i)} onChange={(e) => setDays(e.target.checked ? [...days, i].sort() : days.filter((x) => x !== i))} />
                  <span>{d}</span>
                </label>
              ))}
              <label className="wd-chip wd-hol" title="An gesetzlichen Feiertagen (Österreich)">
                <input type="checkbox" checked={hol} onChange={(e) => setHol(e.target.checked)} />
                <span>Feiertage</span>
              </label>
            </div>
          </Field>
          <div className="wp-summary sb-time-sum">
            <span className="wp-sum-ic">
              <Icon name="clock" />
            </span>
            <div className="sb-sum-txt">
              <b>{vr ? 'Variable Bereitschaft' : start && end && start !== end ? fmtHours(durationHours(start, end)) + (over ? ' · über Mitternacht' : '') : 'Uhrzeit eingeben'}</b>
              <small className={problem && name ? 'bad' : ''}>{problem && name ? problem : vr ? 'Ohne feste Uhrzeit – sie wird erst beim Einteilen eingegeben.' : over ? `Endet am Folgetag um ${end} Uhr.` : 'Innerhalb eines Tages.'}</small>
              <div className={`mini-scale ${vr ? 'is-variable' : ''}`}>
                {!vr &&
                  start &&
                  end &&
                  start !== end &&
                  scaleSegments(start, end).map(([a, b]) => <i key={a} style={{ left: `${(a / 24) * 100}%`, width: `${((b - a) / 24) * 100}%`, background: fill }} />)}
              </div>
            </div>
          </div>
        </div>
      </div>
      <span hidden>{tRange({ start, end })}</span>
    </Modal>
  );
}

