'use client';
/* Dienstzeiten: Schichtmodelle pro Team */
import { useMemo, useRef, useState, type CSSProperties } from 'react';
import { useApp } from '../AppProvider';
import { ColorChoice, Field, Heading, Icon, Modal, ModalActions, Picker, TimeRange, Toggle, useOutside } from '../ui';
import { durationHours, hoursOf, WD_SHORT } from '@/lib/dates';
import { LUNCH_MIN, scaleSegments, shiftHexColor, shiftMulti, SHIFT_SWATCHES, standbyWdLabel, tRange } from '@/lib/entries';
import { currentUserTeamNames, manageableTeams } from '@/lib/access';
import { deleteShiftType, duplicateShiftType, saveShiftType } from '@/server/actions/admin';
import type { ShiftType } from '@/lib/types';

export function ShiftTimes() {
  const { ctx, data, user, run, teamColor } = useApp();
  const editable = manageableTeams(ctx, 'Dienstzeiten');
  const visibleTeams = (editable.length ? editable : data.teams.filter((t) => user.role === 'Admin' || currentUserTeamNames(ctx).includes(t.name))).slice().sort((a, b) => a.name.localeCompare(b.name));
  const [q, setQ] = useState('');
  const [tab, setTab] = useState('');
  /* „Alle Teams“: Auswahl, welche Teams angezeigt werden (leer = alle) */
  const [pick, setPick] = useState<string[]>([]);
  const [pickMine, setPickMine] = useState<string[]>([]);
  /* offenes Auswahlfenster: '' = keins, 'all' = Alle Teams, 'mine' = Meine Teams */
  const [ddOpen, setDdOpenRaw] = useState<'' | 'all' | 'mine'>('');
  const setDdOpen = (v: boolean | ((o: boolean) => boolean), which: 'all' | 'mine' = 'all') =>
    setDdOpenRaw((cur) => {
      const was = cur === which;
      const next = typeof v === 'function' ? v(was) : v;
      return next ? which : cur === which ? '' : cur;
    });
  const ddRef = useRef<HTMLDivElement>(null);
  useOutside(!!ddOpen, ddRef, () => setDdOpenRaw(''));
  const [edit, setEdit] = useState<Partial<ShiftType> | null>(null);
  const usage = useMemo(() => {
    const u: Record<string, number> = {};
    data.entries.forEach((a) => {
      if (a.kind === 'Dienstplan' && !a.isAbsence) u[a.team + '|' + a.shift] = (u[a.team + '|' + a.shift] || 0) + 1;
    });
    return u;
  }, [data.entries]);
  if (!visibleTeams.length)
    return (
      <>
        <Heading title="Dienstzeiten" />
        <section className="panel dz-empty-page">
          <span className="dz-empty-ic">
            <Icon name="clock" />
          </span>
          <b>Noch keinem Team zugeordnet</b>
          <p className="muted">Sobald du einem Team angehörst oder eines leitest, siehst du hier dessen Dienstzeiten.</p>
        </section>
      </>
    );
  const multi = visibleTeams.length > 1;
  const canEdit = (n: string) => editable.some((t) => t.name === n);
  const inScope = data.shiftTypes.filter((x) => visibleTeams.some((t) => t.name === x.team));
  const countOf = (n: string) => inScope.filter((x) => x.team === n).length;
  const mine = currentUserTeamNames(ctx).filter((n) => visibleTeams.some((t) => t.name === n));
  const showMine = mine.length > 0 && mine.length < visibleTeams.length;
  const cur = tab === '__mine' && showMine ? '__mine' : '';
  const picked = pick.filter((n) => visibleTeams.some((t) => t.name === n));
  const pickedMine = pickMine.filter((n) => mine.includes(n));
  const selected = cur === '__mine' ? (pickedMine.length ? pickedMine : mine) : picked;
  /* Häkchen setzen/entfernen; leer bzw. alle angehakt = alle anzeigen */
  const toggleIn = (all: string[], cur0: string[], set: (v: string[]) => void, n: string) => {
    const base = cur0.length ? cur0 : all;
    const next = base.includes(n) ? base.filter((x) => x !== n) : [...base, n];
    set(next.length === all.length || !next.length ? [] : next);
  };
  const togglePick = (n: string) => toggleIn(visibleTeams.map((t) => t.name), picked, setPick, n);
  const togglePickMine = (n: string) => toggleIn(mine, pickedMine, setPickMine, n);
  const teamDd = (list: typeof visibleTeams, sel: string[], toggle: (n: string) => void, reset: () => void) => (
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
        const on = !sel.length || sel.includes(t.name);
        return (
          <label key={t.id} className={`dz-dd-item${on ? ' on' : ''}`}>
            <input type="checkbox" checked={on} onChange={() => toggle(t.name)} />
            <i style={{ background: teamColor(t) }} />
            <span>{t.name}</span>
            <em>{countOf(t.name)}</em>
          </label>
        );
      })}
    </div>
  );
  const shownTeams = visibleTeams.filter((t) => !selected.length || selected.includes(t.name));

  const match = (x: ShiftType) => !q || (x.name + ' ' + x.team + ' ' + tRange(x, '-')).toLowerCase().includes(q.toLowerCase());
  const groups = shownTeams
    .map((t) => ({ t, rows: inScope.filter((x) => x.team === t.name && match(x)).sort((a, b) => a.start.localeCompare(b.start) || a.name.localeCompare(b.name)) }))
    .filter((g) => !q || g.rows.length);
  const total = groups.reduce((n, g) => n + g.rows.length, 0);
  const newFor = (n?: string) => setEdit({ team: n && canEdit(n) ? n : editable.find((t) => selected.includes(t.name))?.name || editable[0].name, start: '06:00', end: '14:12', multi: true, color: '#3974c6' });
  const staffName = (id: string) => data.staff.find((p) => p.id === id)?.name;
  return (
    <>
      <Heading
        title="Dienstzeiten"
        actions={
          editable.length > 0 && (
            <button className="btn primary" onClick={() => newFor()}>
              <Icon name="plus" />
              Dienstzeit erstellen
            </button>
          )
        }
      />
      {!editable.length && (
        <div className="readonly-note">
          <Icon name="eye" />
          Dienstzeiten kann die Teamleitung, die Abteilungsleitung oder ein Admin ändern.
        </div>
      )}
      {(() => {
        /* Kennzahlen für die gerade gezeigten Teams */
        const scope = inScope.filter((x) => shownTeams.some((t) => t.name === x.team));
        const scopeTeams = shownTeams;
        const withTimes = scopeTeams.filter((t) => countOf(t.name));
        const without = scopeTeams.filter((t) => !countOf(t.name));
        const band = (x: ShiftType) => {
          const h = hoursOf(x.start);
          return hoursOf(x.end) <= h || h >= 20 || h < 4 ? 'night' : h < 7 ? 'early' : h < 12 ? 'day' : 'late';
        };
        const bands: [string, string, string][] = [
          ['early', 'Früh', '#4f9be0'],
          ['day', 'Tag', 'var(--accent-color)'],
          ['late', 'Spät', '#e0a23c'],
          ['night', 'Nacht', '#7b6cd6'],
        ];
        const bn = (k: string) => scope.filter((x) => band(x) === k).length;
        const ranked = scope
          .map((x) => ({ x, n: usage[x.team + '|' + x.name] || 0 }))
          .filter((r) => r.n > 0)
          .sort((p, q2) => q2.n - p.n)
          .slice(0, 3);
        const maxN = ranked[0]?.n || 1;
        const tc = (name: string) => teamColor(data.teams.find((t) => t.name === name));
        return (
          <div className="sbx-stats">
            <div className="sbx-stat">
              <span className="sbx-stat-label">Dienstzeiten</span>
              <b className="sbx-stat-val">
                {scope.length}
                <small>
                  {' '}
                  in {withTimes.length} {withTimes.length === 1 ? 'Team' : 'Teams'}
                </small>
              </b>
              <span className="sbx-split" aria-hidden="true">
                {bands.map(([k, , c]) => (bn(k) ? <i key={k} style={{ flex: bn(k), background: c }} /> : null))}
              </span>
              <span className="sbx-legend">
                {bands.map(([k, l, c]) => (
                  <span key={k}>
                    <i style={{ background: c }} />
                    {bn(k)} {l}
                  </span>
                ))}
              </span>
            </div>
            <div className="sbx-stat">
              <span className="sbx-stat-label">Teams mit Dienstzeiten</span>
              <b className="sbx-stat-val">
                {withTimes.length}
                <small> / {scopeTeams.length}</small>
              </b>
              <span className="sbx-teamdots">
                {scopeTeams.map((t) => (
                  <i key={t.id} className={countOf(t.name) ? 'on' : ''} style={{ '--c': teamColor(t) } as CSSProperties} title={`${t.name}: ${countOf(t.name)} ${countOf(t.name) === 1 ? 'Dienstzeit' : 'Dienstzeiten'}`} />
                ))}
              </span>
              {without.length ? (
                <button
                  type="button"
                  className="ad-link sbx-stat-link"
                  onClick={() => {
                    setTab('');
                    setQ('');
                    setPick(without.map((t) => t.name));
                  }}
                >
                  {without.length} {without.length === 1 ? 'Team' : 'Teams'} ohne Dienstzeiten anzeigen
                </button>
              ) : (
                <span className="sbx-stat-ok">Alle Teams haben Dienstzeiten</span>
              )}
            </div>
            <div className="sbx-stat">
              <span className="sbx-stat-label">Am häufigsten eingeteilt</span>
              {ranked.length ? (
                <ol className="sbx-rank">
                  {ranked.map(({ x, n }, i) => (
                    <li key={x.id}>
                      <span className="sbx-rank-n">{i + 1}</span>
                      <span className="sbx-rank-main">
                        <span className="sbx-rank-top">
                          <b>{x.name}</b>
                          <small>{x.team}</small>
                          <em>{n}×</em>
                        </span>
                        <span className="sbx-rank-bar">
                          <i style={{ width: `${(n / maxN) * 100}%`, background: tc(x.team) }} />
                        </span>
                      </span>
                    </li>
                  ))}
                </ol>
              ) : (
                <span className="muted sbx-stat-empty">Noch nichts eingeteilt</span>
              )}
            </div>
          </div>
        );
      })()}
      <div className="dz-layout">
        <div className="dz-main">
          <div className="dz-bar">
            {/* Team-Filter ohne seitliches Scrollen: „Alle Teams“ öffnet die Auswahl der Teams, „Meine Teams“ zeigt die eigenen */}
            {multi && (
              <div className="dz-seg" role="tablist" aria-label="Teams" ref={ddRef}>
                <div className="dz-all">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={!cur}
                    aria-haspopup="listbox"
                    aria-expanded={ddOpen === 'all'}
                    className={!cur ? 'on' : ''}
                    onClick={() => {
                      if (cur) setTab('');
                      setDdOpen((o) => (cur ? true : !o));
                    }}
                  >
                    {picked.length ? `${picked.length} von ${visibleTeams.length} Teams` : 'Alle Teams'}
                    <em>{(picked.length ? inScope.filter((x) => picked.includes(x.team)) : inScope).length}</em>
                    <Icon name="chev" />
                  </button>
                  {ddOpen === 'all' && teamDd(visibleTeams, picked, togglePick, () => setPick([]))}
                </div>
                {showMine && (
                  <div className="dz-all">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={cur === '__mine'}
                      aria-haspopup={mine.length > 1 ? 'listbox' : undefined}
                      aria-expanded={mine.length > 1 ? ddOpen === 'mine' : undefined}
                      className={cur === '__mine' ? 'on' : ''}
                      onClick={() => {
                        if (cur !== '__mine') setTab('__mine');
                        /* mehrere eigene Teams: Auswahl öffnen, welche davon angezeigt werden */
                        if (mine.length > 1) setDdOpen((o) => (cur !== '__mine' ? true : !o), 'mine');
                        else setDdOpenRaw('');
                      }}
                    >
                      {pickedMine.length ? `${pickedMine.length} von ${mine.length} meiner Teams` : 'Meine Teams'}
                      <em>{(pickedMine.length ? pickedMine : mine).reduce((n, x) => n + countOf(x), 0)}</em>
                      {mine.length > 1 && <Icon name="chev" />}
                    </button>
                    {ddOpen === 'mine' && teamDd(visibleTeams.filter((t) => mine.includes(t.name)), pickedMine, togglePickMine, () => setPickMine([]))}
                  </div>
                )}
              </div>
            )}
            <label className="search-field dz-search">
              <Icon name="search" />
              <input type="search" placeholder="Suchen …" aria-label="Dienstzeit oder Uhrzeit suchen" value={q} onChange={(e) => setQ(e.target.value)} />
            </label>
          </div>
          {groups.map(({ t, rows }) => {
            const ed = canEdit(t.name);
            const lead = staffName(t.leaderId);
            return (
              <section className="panel flush dz-team" key={t.id} style={{ '--team': teamColor(t) } as CSSProperties}>
                <header className="dz-team-head">
                  <span className="dz-team-bar" />
                  <div className="dz-team-title">
                    <h2>{t.name}</h2>
                    <small className="muted">
                      {countOf(t.name)} {countOf(t.name) === 1 ? 'Dienstzeit' : 'Dienstzeiten'}
                      {lead ? ` · Leitung: ${lead}` : ''}
                    </small>
                  </div>
                  {ed && (
                    <button type="button" className="btn small dz-team-add" onClick={() => newFor(t.name)}>
                      <Icon name="plus" />
                      <span>Dienstzeit</span>
                    </button>
                  )}
                </header>
                {rows.length ? (
                  <table className="dz-table">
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
                        <th className="dz-col-use">Eingeteilt</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((x) => {
                        const net = Math.max(0, durationHours(x.start, x.end) * 60 - LUNCH_MIN);
                        const color = shiftHexColor(x.color);
                        const over = hoursOf(x.end) <= hoursOf(x.start);
                        const days = x.days?.length ? x.days : [0, 1, 2, 3, 4, 5, 6];
                        const n = usage[x.team + '|' + x.name] || 0;
                        return (
                          <tr
                            key={x.id}
                            className={ed ? 'dz-row-edit' : ''}
                            tabIndex={ed ? 0 : undefined}
                            title={ed ? `${x.name} bearbeiten` : undefined}
                            onClick={ed ? () => setEdit(x) : undefined}
                            onKeyDown={ed ? (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setEdit(x)) : undefined}
                          >
                            <td className="dz-c-name">
                              <span className="shift-color-tag" style={{ '--shift-color': color } as CSSProperties}>
                                <i />
                                {x.name}
                              </span>
                              {!shiftMulti(x) && (
                                <span className="pill dz-once" title="Wird pro Tag und Team nur einer Person zugeteilt">
                                  1× pro Tag
                                </span>
                              )}
                            </td>
                            <td className="dz-c-time">
                              <b>
                                {tRange(x, ' – ')}
                                {over && <sup title="Endet am Folgetag"> +1</sup>}
                              </b>
                              <small className="muted">
                                {Math.floor(net / 60)} Std.{net % 60 ? ` ${Math.round(net % 60)} Min.` : ''} netto
                              </small>
                            </td>
                            <td className="dz-c-days">
                              <span className={`pill sb-days${days.length < 7 ? ' part' : ''}`}>{days.length === 7 ? 'Täglich' : standbyWdLabel(days)}</span>
                            </td>
                            <td className="dz-col-scale">
                              <div className="mini-scale">
                                {scaleSegments(x.start, x.end).map(([a, b]) => (
                                  <i key={a} style={{ left: `${(a / 24) * 100}%`, width: `${((b - a) / 24) * 100}%`, background: color }} />
                                ))}
                              </div>
                            </td>
                            <td className="dz-col-use">{n ? <b>{n}×</b> : <span className="muted">–</span>}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                ) : (
                  <div className="dz-team-empty">
                    <span className="muted">Für {t.name} sind noch keine Dienstzeiten angelegt.</span>
                    {ed && (
                      <button type="button" className="btn small primary" onClick={() => newFor(t.name)}>
                        <Icon name="plus" />
                        Erste Dienstzeit anlegen
                      </button>
                    )}
                  </div>
                )}
              </section>
            );
          })}
          {!groups.length && (
            <div className="panel dz-team-empty dz-none">
              <span className="muted">{q ? `Keine Dienstzeit passt zu „${q}“.` : 'Keine Dienstzeiten für diese Auswahl.'}</span>
              <button type="button" className="btn small" onClick={() => (setQ(''), setTab(''))}>
                Filter zurücksetzen
              </button>
            </div>
          )}
          <p className="muted small dz-foot">
            <Icon name="news" />
            Zeitangaben netto, also abzüglich {LUNCH_MIN} Min. Mittagspause. „Eingeteilt“ zählt die eingetragenen Dienste dieser Dienstzeit.
          </p>
        </div>
      </div>
      {edit && (
        <ShiftEditor
          key={edit.id || 'new'}
          value={edit}
          onClose={() => setEdit(null)}
          onDuplicate={async (x) => {
            const r = await run(duplicateShiftType(x.id!));
            if (r.ok) setEdit({ ...x, id: r.data?.id, name: x.name + ' (Kopie)' });
          }}
        />
      )}
    </>
  );
}

const DAY_PRESETS: [string, number[]][] = [
  ['Täglich', [0, 1, 2, 3, 4, 5, 6]],
  ['Mo–Fr', [0, 1, 2, 3, 4]],
  ['Sa–So', [5, 6]],
];
const same = (a: number[], b: number[]) => a.length === b.length && a.every((x, i) => x === b[i]);

function ShiftEditor({ value, onClose, onDuplicate }: { value: Partial<ShiftType>; onClose: () => void; onDuplicate: (x: Partial<ShiftType>) => void }) {
  const { ctx, data, run, ask, teamColor } = useApp();
  const editable = manageableTeams(ctx, 'Dienstzeiten');
  const [v, setV] = useState({ id: value.id, team: value.team || editable[0]?.name || '', name: value.name || '', start: value.start || '06:00', end: value.end || '14:12', multi: value.multi !== false, color: shiftHexColor(value.color), days: value.days?.length ? value.days : [0, 1, 2, 3, 4, 5, 6] });
  const m = Math.max(0, Math.round(durationHours(v.start, v.end) * 60) - LUNCH_MIN);
  const over = hoursOf(v.end) <= hoursOf(v.start);
  return (
    <Modal
      title={v.id ? `${value.name} bearbeiten` : 'Neue Dienstzeit'}
      sub="Steht beim Einteilen als Auswahl zur Verfügung."
      icon="clock"
      headStyle={{ ['--sc' as string]: v.color }}
      className="shift-modal dz-modal"
      onClose={onClose}
      onSubmit={async () => {
        const r = await run(saveShiftType(v));
        if (r.ok) onClose();
      }}
      footer={
        <ModalActions
          onCancel={onClose}
          left={
            value.id ? (
              <span className="wp-actions-left">
                <button
                  type="button"
                  className="btn ghost danger-text"
                  onClick={async () => {
                    if (!(await ask(`Dienstzeit „${value.name}“ wirklich löschen?`, 'Löschen'))) return;
                    const r = await run(deleteShiftType(value.id!));
                    if (r.ok) onClose();
                  }}
                >
                  <Icon name="trash" />
                  Löschen
                </button>
                <button type="button" className="btn" onClick={() => onDuplicate(value)}>
                  <Icon name="copy" />
                  Duplizieren
                </button>
              </span>
            ) : undefined
          }
        />
      }
    >
      <div className="dz-edit">
        <div className="dz-edit-col">
          <Field label="Team">
            <Picker
              value={v.team}
              onChange={(team) => setV({ ...v, team })}
              search="Team suchen …"
              options={editable.map((t) => {
                const k = data.shiftTypes.filter((x) => x.team === t.name).length;
                return { value: t.name, label: t.name, sub: `${t.memberIds.length} Mitglieder · ${k} ${k === 1 ? 'Dienstzeit' : 'Dienstzeiten'}`, pic: 'team', color: teamColor(t) };
              })}
            />
          </Field>
          <Field label="Bezeichnung">
            <input placeholder="z. B. Frühdienst" required maxLength={60} value={v.name} autoFocus onChange={(e) => setV({ ...v, name: e.target.value })} />
          </Field>
          <Field label="Arbeitszeit">
            <TimeRange start={v.start} end={v.end} onStart={(start) => setV({ ...v, start })} onEnd={(end) => setV({ ...v, end })} />
          </Field>
          <div className="wp-summary dz-edit-sum" style={{ ['--sc' as string]: v.color }}>
            <span className="wp-sum-ic">
              <Icon name="clock" />
            </span>
            <div className="dz-edit-sum-txt">
              <b>
                {Math.floor(m / 60)} Std.{m % 60 ? ` ${m % 60} Min.` : ''} netto{over ? ' · endet am Folgetag' : ''}
              </b>
              <small>abzüglich {LUNCH_MIN} Min. fixer Mittagspause</small>
              <div className="mini-scale">
                {scaleSegments(v.start, v.end).map(([a, b]) => (
                  <i key={a} style={{ left: `${(a / 24) * 100}%`, width: `${((b - a) / 24) * 100}%`, background: v.color }} />
                ))}
              </div>
            </div>
          </div>
        </div>
        <div className="dz-edit-col">
          <Field label="Mögliche Tage" note={!v.days.length ? 'Bitte mindestens einen Wochentag auswählen.' : v.days.length === 7 ? 'An jedem Tag möglich – am Wochenende nur, wenn die Teamregel es erlaubt.' : `Wird nur ${standbyWdLabel(v.days)} eingetragen, z. B. beim Einfügen für die ganze Woche.`}>
            <div className="wd-chips">
              {WD_SHORT.map((d, i) => (
                <label className="wd-chip" key={d}>
                  <input type="checkbox" checked={v.days.includes(i)} onChange={(e) => setV({ ...v, days: e.target.checked ? [...v.days, i].sort() : v.days.filter((x) => x !== i) })} />
                  <span>{d}</span>
                </label>
              ))}
            </div>
            <div className="dz-presets">
              {DAY_PRESETS.map(([l, d]) => (
                <button type="button" key={l} className={`dz-preset${same(v.days, d) ? ' on' : ''}`} onClick={() => setV({ ...v, days: d })}>
                  {l}
                </button>
              ))}
            </div>
          </Field>
          <div className={`vac-remove dz-multi${v.multi ? ' on' : ''}`} onClick={() => setV({ ...v, multi: !v.multi })}>
            <span className="vac-remove-txt">
              <b>Mehrfach am Tag besetzbar</b>
              <small>{v.multi ? 'Mehrere Personen können diesen Dienst am selben Tag haben.' : 'Pro Tag und Team bekommt nur eine Person diesen Dienst. Die automatische Rotation besetzt ihn mindestens einmal.'}</small>
            </span>
            <span onClick={(e) => e.stopPropagation()}>
              <Toggle on={v.multi} label="Mehrfach am Tag besetzbar" onChange={(multi) => setV({ ...v, multi })} />
            </span>
          </div>
          <Field label="Farbe" className="shift-color-field">
            <ColorChoice value={v.color} onChange={(color) => setV({ ...v, color })} swatches={SHIFT_SWATCHES} />
          </Field>
        </div>
      </div>
    </Modal>
  );
}
