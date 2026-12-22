'use client';
/* Berichte / Export: Filter, Kennzahlen, Einträge-Tabelle, Export-Zentrale (PDF / Excel / CSV) */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useApp } from '../AppProvider';
import { Avatar, DateField, Dot, FilterDropdown, Heading, Icon, Picker, TeamFilter } from '../ui';
import { addDays, day, durationHours, isoDate, weekStart } from '@/lib/dates';
import { isVariableStandby, kindLabel, netHours, tRange } from '@/lib/entries';
import { exportReports, renderReport } from '@/lib/export/reports';
import { KIND_HEX, KIND_LIGHT, KIND_ORDER, setTeamColors, teamLight, teamDark } from '@/lib/export/formats';
import { csvCells } from '@/lib/export/csv';
import type { ReportSpec } from '@/lib/export/reports';
import { saveFile } from '@/lib/export/csv';
import { canEdit, currentUserTeamNames } from '@/lib/access';
import { exportAllowed, logExport } from '@/server/actions/account';

const KINDS = ['Dienst', 'Bereitschaft', 'Abwesenheit', 'Arbeitsort'];
const PAGE = 25;
type Fmt = 'PDF' | 'XLSX' | 'CSV';

export function Reports() {
  const { ctx, data, user, f, toast, teamColor, refresh } = useApp();
  const now = new Date();
  const [from, setFrom] = useState(isoDate(now));
  const [to, setTo] = useState(isoDate(new Date(now.getFullYear(), now.getMonth() + 1, 0)));
  const [teams, setTeams] = useState<string[]>([]);
  const [member, setMember] = useState('Alle Mitarbeiter');
  const [kinds, setKinds] = useState(KINDS);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(0);
  /* Export-Popup: Schritt 1 = Auswahl & Filter, Schritt 2 = Vorschau mit Download */
  const [exp, setExp] = useState<{ rep: string; step?: 1 | 2 } | null>(null);
  const [fmt, setFmt] = useState<Fmt>('PDF');

  const allTeamsRole = ['Admin', 'Abteilungsleiter', 'Lohnverrechnung'].includes(user.role);
  const myTeams = currentUserTeamNames(ctx);
  const rowsAll = (allKinds = false) =>
    data.entries
      .filter((a) => (!teams.length || teams.includes(a.team)) && (member === 'Alle Mitarbeiter' || a.employee === member) && (allKinds || kinds.includes(kindLabel(a))) && (!from || a.date >= from) && (!to || a.date <= to) && (allTeamsRole || myTeams.includes(a.team)))
      .sort((a, b) => b.date.localeCompare(a.date) || (a.start || '').localeCompare(b.start || '') || a.employee.localeCompare(b.employee));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const filtered = useMemo(() => rowsAll(), [data.entries, teams, member, kinds, from, to]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const pg = Math.min(page, pages - 1);
  const shown = filtered.slice(pg * PAGE, (pg + 1) * PAGE);
  const duties = filtered.filter((a) => a.kind === 'Dienstplan' && !a.isAbsence),
    sbs = filtered.filter((a) => a.kind === 'Bereitschaft'),
    abs = filtered.filter((a) => a.isAbsence);
  const dutyHours = duties.reduce((s, a) => s + netHours(a), 0),
    standbyHours = sbs.reduce((s, a) => s + durationHours(a.start, a.end), 0),
    people = new Set(duties.map((a) => a.employee)).size;
  const vac = abs.filter((a) => String(a.shift).startsWith('Urlaub')).length;
  const ws = weekStart(now);
  const q = { week: [isoDate(ws), isoDate(addDays(ws, 6))], month: [isoDate(new Date(now.getFullYear(), now.getMonth(), 1)), isoDate(new Date(now.getFullYear(), now.getMonth() + 1, 0))], last: [isoDate(new Date(now.getFullYear(), now.getMonth() - 1, 1)), isoDate(new Date(now.getFullYear(), now.getMonth(), 0))] };
  const rangeText = `${from ? f.fmtIsoDate(from) : '…'} – ${to ? f.fmtIsoDate(to) : '…'}`;
  const filterText = `${teams.length ? teams.join(', ') : 'Alle Teams'}${member !== 'Alle Mitarbeiter' ? ' · ' + member : ''}`;
  const reports = exportReports(user.name);
  const srcOf = (id: string) => {
    const r = reports.find((x) => x.id === id)!;
    return r.src === 'filtered' ? filtered : r.src === 'selection' ? filtered.filter((a) => sel.has(a.id)) : rowsAll(true);
  };
  const members = data.staff.filter((s) => !teams.length || data.teams.some((t) => teams.includes(t.name) && t.memberIds.includes(s.id)));

  const runExport = async (id: string, format: Fmt) => {
    const rep = reports.find((r) => r.id === id);
    if (!rep) return;
    if (!canEdit(ctx, 'Berichte / Export') || !(await exportAllowed(rep.title, format, rangeText))) {
      toast('Keine Berechtigung zum Exportieren. Der Versuch wurde protokolliert.');
      return;
    }
    const spec = rep.build(srcOf(id));
    if (!spec.rows.length) return toast('Keine Daten für diesen Bericht im gewählten Zeitraum.');
    const sub = `Zeitraum ${rangeText} · ${filterText} · ${spec.count.toLocaleString(f.locale)} ${rep.unit}`;
    /* Teamfarben in PDF und Excel übernehmen */
    setTeamColors(Object.fromEntries(data.teams.map((t) => [t.name, teamColor(t)])));
    const { blob, ext } = renderReport(spec, format, sub, rep.unit, user.name);
    const size = saveFile(`${spec.file}-${from || 'alle'}_${to || ''}.${ext}`, blob);
    await logExport({ report: rep.title, format, rows: spec.rows.length, status: spec.rows.length > 1000 ? 'Groß (>1.000 Zeilen)' : 'Erfolgreich', range: rangeText, size });
    refresh();
    toast(`„${rep.title}“ als ${format === 'XLSX' ? 'Excel' : format} erstellt.`);
    setExp(null);
  };

  const allChecked = shown.length > 0 && shown.every((a) => sel.has(a.id));
  const setRange = (k: keyof typeof q) => {
    setFrom(q[k][0]);
    setTo(q[k][1]);
    setPage(0);
  };
  const isQ = (k: keyof typeof q) => from === q[k][0] && to === q[k][1];
  return (
    <>
      <Heading
        title="Berichte / Export"
        actions={
          <button className="btn primary" onClick={() => setExp({ rep: sel.size ? 'selection' : 'entries' })}>
            <Icon name="download" />
            Exportieren
          </button>
        }
      />
      <section className="panel filter-panel report-filters">
        <span className="date-range">
          <Icon name="cal" />
          <DateField compact required value={from} ariaLabel="Von" rangeFrom={from} rangeTo={to} onChange={(v) => { setFrom(v); if (to && v > to) setTo(v); setPage(0); }} />
          <span>–</span>
          <DateField compact required value={to} ariaLabel="Bis" min={from || undefined} rangeFrom={from} rangeTo={to} onChange={(v) => { setTo(v); setPage(0); }} />
        </span>
        <button type="button" className={`chip ${isQ('week') ? 'active' : ''}`} onClick={() => setRange('week')}>
          Diese Woche
        </button>
        <button type="button" className={`chip ${isQ('month') ? 'active' : ''}`} onClick={() => setRange('month')}>
          Dieser Monat
        </button>
        <button type="button" className={`chip ${isQ('last') ? 'active' : ''}`} onClick={() => setRange('last')}>
          Letzter Monat
        </button>
        <span className="report-break" aria-hidden="true" />
        <div className="report-who">
          <TeamFilter teams={data.teams.map((t) => ({ name: t.name, color: teamColor(t) }))} selected={teams} count={(n) => data.teams.find((t) => t.name === n)?.memberIds.length || 0} onChange={(v) => { setTeams(v); setPage(0); }} />
          <label className="search-field report-member-search">
            <Icon name="search" />
            <input
              type="search"
              list="report-member-options"
              placeholder="Mitarbeiter suchen …"
              defaultValue={member === 'Alle Mitarbeiter' ? '' : member}
              autoComplete="off"
              onChange={(e) => {
                const v = e.target.value.trim();
                if (!v || v === 'Alle Mitarbeiter') setMember('Alle Mitarbeiter');
                else if (data.staff.some((s) => s.name === v)) setMember(v);
                setPage(0);
              }}
            />
            <datalist id="report-member-options">
              <option value="Alle Mitarbeiter" />
              {members.map((s) => (
                <option key={s.id} value={s.name} />
              ))}
            </datalist>
          </label>
        </div>
        <span className="report-kind-chips">
          {KINDS.map((k) => (
            <button
              key={k}
              type="button"
              className={`chip ${kinds.includes(k) ? 'active' : ''}`}
              onClick={() => {
                const next = kinds.includes(k) ? kinds.filter((x) => x !== k) : [...kinds, k];
                setKinds(next.length ? next : [k]);
                setPage(0);
              }}
            >
              {k}
            </button>
          ))}
        </span>
        <FilterDropdown
          className="kind-dd"
          icon="filter"
          multi
          active={kinds.length < KINDS.length}
          label={kinds.length === KINDS.length ? 'Alle Arten' : kinds.join(', ')}
          options={KINDS.map((k) => ({ value: k, label: k, on: kinds.includes(k) }))}
          onPick={(k) => {
            const next = kinds.includes(k) ? kinds.filter((x) => x !== k) : [...kinds, k];
            setKinds(next.length ? next : [k]);
            setPage(0);
          }}
        />
      </section>
      {(() => {
        /* Kennzahlen zum gewählten Zeitraum und Filter */
        const all = rowsAll(true);
        const kindColors: Record<string, string> = { Dienst: 'var(--accent-color)', Bereitschaft: '#7b6cd6', Abwesenheit: '#e0a23c', Arbeitsort: '#4f9be0' };
        const kn = (k: string) => all.filter((a) => kindLabel(a) === k).length;
        /* Dienststunden je Tag (bei langen Zeiträumen je Woche) */
        const days: string[] = [];
        if (from && to && from <= to) for (let d = new Date(from + 'T00:00:00'); isoDate(d) <= to && days.length < 400; d = addDays(d, 1)) days.push(isoDate(d));
        const byWeek = days.length > 62;
        const buckets = new Map<string, number>();
        days.forEach((d) => buckets.set(byWeek ? isoDate(weekStart(new Date(d + 'T00:00:00'))) : d, 0));
        duties.forEach((a) => {
          const k = byWeek ? isoDate(weekStart(new Date(a.date + 'T00:00:00'))) : a.date;
          if (buckets.has(k)) buckets.set(k, (buckets.get(k) || 0) + netHours(a));
        });
        const spark = [...buckets.entries()];
        const sparkMax = Math.max(1, ...spark.map(([, v]) => v));
        const sbTeams = [...new Set(sbs.map((a) => a.team))]
          .map((t) => ({ t, h: sbs.filter((a) => a.team === t).reduce((n, a) => n + durationHours(a.start, a.end), 0) }))
          .sort((x, y) => y.h - x.h);
        const sbMax = sbTeams[0]?.h || 1;
        const tc = (name: string) => teamColor(data.teams.find((t) => t.name === name));
        const absPeople = new Set(abs.map((a) => a.employee)).size;
        return (
          <div className="sbx-stats four">
            <div className="sbx-stat">
              <span className="sbx-stat-label">Einträge</span>
              <b className="sbx-stat-val">{filtered.length.toLocaleString(f.locale)}</b>
              <span className="sbx-split" aria-hidden="true">
                {KINDS.map((k) => (kn(k) && kinds.includes(k) ? <i key={k} style={{ flex: kn(k), background: kindColors[k] }} /> : null))}
              </span>
              <span className="sbx-legend wrap">
                {KINDS.map((k) => (
                  <button
                    key={k}
                    type="button"
                    className={kinds.includes(k) ? '' : 'off'}
                    title={kinds.length === 1 && kinds[0] === k ? 'Alle Arten anzeigen' : `Nur ${k} anzeigen`}
                    onClick={() => {
                      setKinds(kinds.length === 1 && kinds[0] === k ? KINDS : [k]);
                      setPage(0);
                    }}
                  >
                    <i style={{ background: kindColors[k] }} />
                    {kn(k)} {k}
                  </button>
                ))}
              </span>
            </div>
            <div className="sbx-stat">
              <span className="sbx-stat-label">Dienststunden</span>
              <b className="sbx-stat-val">
                {f.num(dutyHours)}
                <small> h netto</small>
              </b>
              <span className="sbx-spark" aria-hidden="true" title={byWeek ? 'Dienststunden je Woche' : 'Dienststunden je Tag'}>
                {spark.map(([d, v]) => (
                  <i key={d} style={{ height: `${Math.max(v ? 8 : 2, (v / sparkMax) * 100)}%` }} className={v ? '' : 'zero'} />
                ))}
              </span>
              <span className="sbx-stat-note">
                Ø {f.num(people ? dutyHours / people : 0)} h je Mitarbeiter · {people} {people === 1 ? 'Person' : 'Personen'}
              </span>
            </div>
            <div className="sbx-stat">
              <span className="sbx-stat-label">Bereitschaftsstunden</span>
              <b className="sbx-stat-val">
                {f.num(standbyHours)}
                <small> h · {sbs.length} Einsätze</small>
              </b>
              {sbTeams.length ? (
                <span className="sbx-mini-rank">
                  {sbTeams.slice(0, 3).map(({ t, h }) => (
                    <span key={t}>
                      <small>{t}</small>
                      <span className="sbx-rank-bar">
                        <i style={{ width: `${(h / sbMax) * 100}%`, background: tc(t) }} />
                      </span>
                      <em>{f.num(h)} h</em>
                    </span>
                  ))}
                </span>
              ) : (
                <span className="muted sbx-stat-empty">Keine Bereitschaft im Zeitraum</span>
              )}
            </div>
            <div className="sbx-stat">
              <span className="sbx-stat-label">Abwesenheitstage</span>
              <b className="sbx-stat-val">
                {abs.length}
                <small>
                  {' '}
                  · {absPeople} {absPeople === 1 ? 'Person' : 'Personen'}
                </small>
              </b>
              <span className="sbx-split" aria-hidden="true">
                {vac > 0 && <i style={{ flex: vac, background: '#e0a23c' }} />}
                {abs.length - vac > 0 && <i style={{ flex: abs.length - vac, background: 'var(--muted)' }} />}
              </span>
              <span className="sbx-legend">
                <span>
                  <i style={{ background: '#e0a23c' }} />
                  {vac} Urlaub
                </span>
                <span>
                  <i style={{ background: 'var(--muted)' }} />
                  {abs.length - vac} Sonstige
                </span>
              </span>
            </div>
          </div>
        );
      })()}
      <div className="split-layout no-side">
        <section className="panel flush">
          <div className="panel-toolbar">
            {sel.size ? (
              <>
                <b>{sel.size} ausgewählt</b>
                <button className="btn small push-right" onClick={() => setExp({ rep: 'selection' })}>
                  <Icon name="download" />
                  Auswahl exportieren
                </button>
                <button className="btn small ghost" onClick={() => setSel(new Set())}>
                  Auswahl aufheben
                </button>
              </>
            ) : (
              <>
                <b>Einträge</b>
                <span className="rt-count">{filtered.length.toLocaleString(f.locale)}</span>
                <span className="push-right" />
              </>
            )}
            <label className="rt-selall">
              <input
                type="checkbox"
                checked={allChecked}
                onChange={(e) => {
                  const n = new Set(sel);
                  shown.forEach((a) => (e.target.checked ? n.add(a.id) : n.delete(a.id)));
                  setSel(n);
                }}
              />
              Seite auswählen
            </label>
          </div>
          <div className="table-wrap borderless report-table-wrap">
            <table className="report-table">
              <thead>
                <tr>
                  <th className="cb-col">
                    <input
                      type="checkbox"
                      aria-label="Alle auf dieser Seite auswählen"
                      checked={allChecked}
                      onChange={(e) => {
                        const n = new Set(sel);
                        shown.forEach((a) => (e.target.checked ? n.add(a.id) : n.delete(a.id)));
                        setSel(n);
                      }}
                    />
                  </th>
                  <th>Datum</th>
                  <th>Mitarbeiter</th>
                  <th>Art</th>
                  <th>Dienst</th>
                  <th className="num">Std.</th>
                </tr>
              </thead>
              <tbody>
                {shown.length ? (
                  shown.map((a) => {
                    const k = kindLabel(a);
                    const c = teamColor(a.team);
                    const dd = day(a.date);
                    const h = a.start && a.end && !a.isAbsence ? f.num(a.kind === 'Bereitschaft' ? durationHours(a.start, a.end) : netHours(a), 2) : '';
                    return (
                      <tr key={a.id} className={sel.has(a.id) ? 'is-selected' : ''}>
                        <td className="cb-col rt-cb">
                          <input
                            type="checkbox"
                            aria-label="Auswählen"
                            checked={sel.has(a.id)}
                            onChange={(e) => {
                              const n = new Set(sel);
                              if (e.target.checked) n.add(a.id);
                              else n.delete(a.id);
                              setSel(n);
                            }}
                          />
                        </td>
                        <td className="rt-date">
                          <span className="rt-day">{f.weekdayName(dd, 'short')}</span>
                          <b>{f.fmtIsoDate(a.date)}</b>
                        </td>
                        <td className="rt-person">
                          <span className="person">
                            <Avatar name={a.employee} color={c} size={30} />
                            <span className="rt-name">
                              <b>{a.employee}</b>
                              <small>
                                <Dot color={c} />
                                {a.team}
                              </small>
                            </span>
                          </span>
                        </td>
                        <td className="rt-kind">
                          <span className={`pill kind-${k.toLowerCase()}`}>{k}</span>
                        </td>
                        <td className="rt-shift" data-date={`${f.weekdayName(dd, 'short')} ${f.fmtShort(dd)}`}>
                          <b>{a.shift || k}</b>
                          <small>
                            <Icon name="clock" />
                            {a.start ? tRange(a) : isVariableStandby(a) ? 'variabel' : 'ganztägig'}
                          </small>
                        </td>
                        <td className="num rt-hours">
                          {h ? (
                            <>
                              <b>{h}</b>
                              <small>Std.</small>
                            </>
                          ) : (
                            <span className="muted">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={6} className="empty-note">
                      Keine Einträge für diese Filter gefunden.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="pager">
            <span className="muted small">{filtered.length ? `${pg * PAGE + 1}–${Math.min(filtered.length, (pg + 1) * PAGE)} von ${filtered.length.toLocaleString(f.locale)}` : '0 Einträge'}</span>
            <span className="btn-row">
              <button className="btn small" disabled={!pg} aria-label="Vorherige Seite" onClick={() => setPage(pg - 1)}>
                ‹
              </button>
              <button className="btn small" disabled={pg >= pages - 1} aria-label="Nächste Seite" onClick={() => setPage(pg + 1)}>
                ›
              </button>
            </span>
          </div>
        </section>
      </div>
      {exp && (
        <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && setExp(null)}>
          <div className="modal export-modal" role="dialog" aria-modal="true" aria-labelledby="export-title">
            <div className="export-head">
              <span className="export-head-ic">
                <Icon name="download" />
              </span>
              <div>
                <h2 id="export-title">{exp.step === 2 ? `Vorschau: ${reports.find((r) => r.id === exp.rep)?.title || ''}` : 'Exportieren'}</h2>
                <small>
                  Zeitraum {rangeText} · {filterText}
                </small>
              </div>
              <span className="export-steps" aria-hidden="true">
                <span className={exp.step !== 2 ? 'on' : ''}>1 Auswahl</span>
                <span className={exp.step === 2 ? 'on' : ''}>2 Vorschau</span>
              </span>
                            <button type="button" className="icon-btn" aria-label="Schließen" onClick={() => setExp(null)}>
                ×
              </button>
            </div>
            {exp.step !== 2 ? (
              <div className="export-body">
                <div className="export-label">Was möchtest du exportieren?</div>
                <div className="export-list export-grid" role="radiogroup">
                  {reports
                    .filter((r) => r.id !== 'selection' || sel.size)
                    .map((r) => {
                      const cnt = r.build(srcOf(r.id)).count;
                      return (
                        <button key={r.id} type="button" role="radio" aria-checked={exp.rep === r.id} className={`export-opt ${exp.rep === r.id ? 'on' : ''}`} data-empty={cnt ? undefined : '1'} onClick={() => setExp({ rep: r.id })}>
                          <span className={`export-opt-ic tone-${r.id}`}>
                            <Icon name={r.icon} />
                          </span>
                          <span className="export-opt-text">
                            <b>{r.title}</b>
                            <small>{r.sub}</small>
                          </span>
                          <span className="export-opt-count">
                            {cnt.toLocaleString(f.locale)} {r.unit}
                          </span>
                        </button>
                      );
                    })}
                </div>
                <div className="export-label">Filter</div>
                <div className="export-filter">
                  <span className="date-range">
                    <Icon name="cal" />
                    <DateField compact required value={from} ariaLabel="Von" rangeFrom={from} rangeTo={to} onChange={(v) => { setFrom(v); if (to && v > to) setTo(v); setPage(0); }} />
                    <span>–</span>
                    <DateField compact required value={to} ariaLabel="Bis" min={from || undefined} rangeFrom={from} rangeTo={to} onChange={(v) => { setTo(v); setPage(0); }} />
                  </span>
                  <TeamFilter teams={data.teams.filter((t) => allTeamsRole || myTeams.includes(t.name)).map((t) => ({ name: t.name, color: teamColor(t) }))} selected={teams} count={(n) => data.teams.find((t) => t.name === n)?.memberIds.length || 0} onChange={(v) => { setTeams(v); setPage(0); }} />
                  <div className="export-member">
                    <Picker
                      value={member === 'Alle Mitarbeiter' ? '' : member}
                      noneLabel="Alle Mitarbeiter"
                      search="Mitarbeiter suchen …"
                      options={members.filter((s) => allTeamsRole || data.teams.some((t) => myTeams.includes(t.name) && t.memberIds.includes(s.id))).map((s) => ({ value: s.name, label: s.name, pic: 'person' as const }))}
                      onChange={(v) => { setMember(v || 'Alle Mitarbeiter'); setPage(0); }}
                    />
                  </div>
                </div>
                <div className="export-presets">
                  <button type="button" className={`chip ${isQ('week') ? 'active' : ''}`} onClick={() => setRange('week')}>
                    Diese Woche
                  </button>
                  <button type="button" className={`chip ${isQ('month') ? 'active' : ''}`} onClick={() => setRange('month')}>
                    Dieser Monat
                  </button>
                  <button type="button" className={`chip ${isQ('last') ? 'active' : ''}`} onClick={() => setRange('last')}>
                    Letzter Monat
                  </button>
                </div>
                <div className="export-label">Format</div>
                <div className="export-formats" role="radiogroup">
                  {(
                    [
                      ['PDF', 'PDF', 'file', 'Zum Lesen & Drucken'],
                      ['XLSX', 'Excel', 'grid', 'Formatiert, mit Summen'],
                      ['CSV', 'CSV', 'download', 'Rohdaten für Importe'],
                    ] as const
                  ).map(([v, l, ic, s]) => (
                    <button key={v} type="button" role="radio" aria-checked={fmt === v} className={`export-fmt ${fmt === v ? 'on' : ''}`} onClick={() => setFmt(v)}>
                      <Icon name={ic} />
                      <b>{l}</b>
                      <small>{s}</small>
                    </button>
                  ))}
                </div>
                {fmt === 'CSV' && (
                  <p className="export-note">
                    <Icon name="alert" />
                    CSV enthält nur die Werte – Farben und Spaltenbreiten kann das Format nicht speichern.
                  </p>
                )}
              </div>
            ) : (
              (() => {
                const rep = reports.find((r) => r.id === exp.rep);
                const spec = rep ? rep.build(srcOf(rep.id)) : null;
                return (
                  <ExportPreview
                    spec={spec}
                    fmt={fmt}
                    sub={spec && rep ? `Zeitraum ${rangeText} · ${filterText} · ${spec.count.toLocaleString(f.locale)} ${rep.unit}` : ''}
                    unit={rep?.unit || ''}
                    author={user.name}
                    teamHex={Object.fromEntries(data.teams.map((t) => [t.name, teamColor(t)]))}
                  />
                );
              })()
            )}
            <div className="export-actions">
              {exp.step === 2 ? (
                <>
                  <button type="button" className="btn ghost" onClick={() => setExp({ rep: exp.rep, step: 1 })}>
                    <Icon name="chev" />
                    Zurück zur Auswahl
                  </button>
                  <span className="export-info" />
                  <button type="button" className="btn primary" onClick={() => runExport(exp.rep, fmt)}>
                    <Icon name="download" />
                    {fmt === 'XLSX' ? 'Excel' : fmt} herunterladen
                  </button>
                </>
              ) : (
                <>
                  <span className="export-info">
                    {(() => {
                      const rep = reports.find((r) => r.id === exp.rep);
                      const c = rep ? rep.build(srcOf(rep.id)).count : 0;
                      return `${c.toLocaleString(f.locale)} ${rep?.unit || ''}`;
                    })()}
                  </span>
                  <button type="button" className="btn ghost" onClick={() => setExp(null)}>
                    Abbrechen
                  </button>
                  <button type="button" className="btn primary" onClick={() => setExp({ rep: exp.rep, step: 2 })}>
                    <Icon name="eye" />
                    Vorschau anzeigen
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}


/* Vorschau im Export-Popup – zeigt die Datei so, wie sie heruntergeladen wird:
   PDF = die echte PDF-Datei, Excel = Nachbau des Arbeitsblatts mit denselben Farben und Zahlenformaten, CSV = der echte Dateiinhalt */
function ExportPreview({ spec, fmt, sub, unit, author, teamHex }: { spec: ReportSpec | null; fmt: 'PDF' | 'XLSX' | 'CSV'; sub: string; unit: string; author: string; teamHex: Record<string, string> }) {
  const { f } = useApp();
  const hexKey = JSON.stringify(teamHex);
  const pdfUrl = useMemo(() => {
    if (!spec || !spec.rows.length || fmt !== 'PDF') return '';
    setTeamColors(teamHex);
    return URL.createObjectURL(renderReport(spec, 'PDF', sub, unit, author).blob);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spec, fmt, sub, unit, author, hexKey]);
  useEffect(() => () => { if (pdfUrl) URL.revokeObjectURL(pdfUrl); }, [pdfUrl]);
  if (!spec || !spec.rows.length) return <div className="export-body"><div className="empty-note">Für diesen Bericht gibt es mit diesen Filtern keine Daten. Geh zurück und ändere Zeitraum oder Teams.</div></div>;
  const head = (
    <div className="xp-head">
      <b>So sieht die Datei aus</b>
      <span>
        {spec.rows.length.toLocaleString(f.locale)} {spec.rows.length === 1 ? 'Zeile' : 'Zeilen'}
      </span>
    </div>
  );
  if (fmt === 'PDF')
    return (
      <div className="export-body export-preview">
        {head}
        <iframe className="xp-pdf" title="Vorschau der PDF-Datei" src={`${pdfUrl}#toolbar=0&navpanes=0&view=FitH`} />
      </div>
    );
  if (fmt === 'CSV') {
    /* CSV wie in einer Tabelle geöffnet: schlichte Spalten, keine Farben – Werte genau wie in der Datei */
    const cells = csvCells([spec.head, ...spec.rows], true, { numCols: spec.numCols, intCols: spec.intCols });
    const MAXC = 60;
    return (
      <div className="export-body export-preview">
        {head}
        <div className="xp-csv">
          <div className="xp-csv-bar">
            <Icon name="file" />
            {spec.file}.csv
          </div>
          <div className="xp-csv-scroll">
            <FitWidth>
            <table className="xp-csv-table">
              <tbody>
                {cells.slice(0, MAXC + 1).map((row, ri) => (
                  <tr key={ri}>
                    {row.map((v, ci) => (
                      <td key={ci} className={ri > 0 && /^-?\d+(,\d+)?$/.test(v) ? 'n' : ''}>
                        {v}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            </FitWidth>
          </div>
          {cells.length > MAXC + 1 && <div className="xp-more">… und {(cells.length - MAXC - 1).toLocaleString(f.locale)} weitere Zeilen</div>}
        </div>
      </div>
    );
  }
  /* Excel: gleiche Regeln wie beim Erzeugen der .xlsx (Kopf in Art-Farben, Art- und Teamzellen eingefärbt, Zahlen mit 2 Nachkommastellen, Summenzeile „Gesamt“) */
  const tcol = spec.head.findIndex((h) => String(h) === 'Team');
  const num = new Set(spec.numCols || []),
    ints = new Set(spec.intCols || []),
    sums = spec.sumCols || [];
  const hx = (v: unknown) => String(teamHex[String(v)] || '').replace('#', '');
  const fmtCell = (v: unknown, ci: number) => (typeof v === 'number' ? (ints.has(ci) ? v.toLocaleString(f.locale, { maximumFractionDigits: 0 }) : num.has(ci) ? v.toLocaleString(f.locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : String(v)) : String(v ?? ''));
  const MAXX = 60;
  const letter = (i: number) => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
  const rows = spec.rows.slice(0, MAXX);
  return (
    <div className="export-body export-preview">
      {head}
      <div className="xp-xl">
        <div className="xp-xl-bar">
          <span className="xp-xl-ic">X</span>
          {spec.file}.xlsx
        </div>
        <div className="xp-table-wrap xp-xl-scroll">
          <FitWidth>
          <table className="xp-xl-grid">
            <thead>
              <tr>
                <th className="rn" />
                {spec.head.map((_, i) => (
                  <th key={i} className="cl">
                    {letter(i)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr className="ttl">
                <td className="rn">1</td>
                <td colSpan={spec.head.length}>{spec.title}</td>
              </tr>
              <tr className="sub">
                <td className="rn">2</td>
                <td colSpan={spec.head.length}>
                  {sub} · erstellt {f.fmtIsoDate(isoDate(new Date()))} von {author}
                </td>
              </tr>
              <tr className="gap">
                <td className="rn">3</td>
                <td colSpan={spec.head.length} />
              </tr>
              <tr className="hd">
                <td className="rn">4</td>
                {spec.head.map((h, i) => {
                  const k = (spec.headKinds || [])[i];
                  return (
                    <td key={i} style={k && KIND_ORDER.includes(k) ? { background: '#' + KIND_HEX[k] } : undefined}>
                      {h}
                    </td>
                  );
                })}
              </tr>
              {rows.map((row, ri) => (
                <tr key={ri}>
                  <td className="rn">{ri + 5}</td>
                  {row.map((v, ci) => {
                    const h = ci === tcol ? hx(v) : '';
                    const k = ci === spec.kindCol && KIND_ORDER.includes(String(v)) ? String(v) : '';
                    const st: CSSProperties | undefined = h && /^[0-9a-f]{6}$/i.test(h) ? { background: '#' + teamLight(h), color: '#' + teamDark(h), fontWeight: 700 } : k ? { background: '#' + KIND_LIGHT[k], color: '#' + KIND_HEX[k], fontWeight: 700, textAlign: 'center' } : undefined;
                    return (
                      <td key={ci} className={typeof v === 'number' ? 'n' : ''} style={st}>
                        {fmtCell(v, ci)}
                      </td>
                    );
                  })}
                </tr>
              ))}
              {sums.length > 0 && spec.rows.length <= MAXX && (
                <tr className="sum">
                  <td className="rn">{rows.length + 5}</td>
                  {spec.head.map((_, i) => (
                    <td key={i} className={sums.includes(i) ? 'n' : ''}>
                      {sums.includes(i) ? fmtCell(spec.rows.reduce((t, r) => t + (typeof r[i] === 'number' ? (r[i] as number) : 0), 0), i) : i === 0 ? 'Gesamt' : ''}
                    </td>
                  ))}
                </tr>
              )}
            </tbody>
          </table>
          </FitWidth>
        </div>
        {spec.rows.length > MAXX && <div className="xp-more">… und {(spec.rows.length - MAXX).toLocaleString(f.locale)} weitere Zeilen, Summenzeile „Gesamt“ am Ende</div>}
      </div>
    </div>
  );
}


/* Vorschau so verkleinern, dass alle Spalten sichtbar sind (kein seitliches Scrollen) */
function FitWidth({ children, className = '' }: { children: ReactNode; className?: string }) {
  const box = useRef<HTMLDivElement>(null),
    inner = useRef<HTMLDivElement>(null);
  const [z, setZ] = useState(1);
  useLayoutEffect(() => {
    const fit = () => {
      if (!box.current || !inner.current) return;
      const w = inner.current.scrollWidth,
        avail = box.current.clientWidth;
      setZ(w > 0 ? Math.min(1, avail / w) : 1);
    };
    fit();
    const ro = new ResizeObserver(fit);
    if (box.current) ro.observe(box.current);
    return () => ro.disconnect();
  }, [children]);
  return (
    <div ref={box} className={`xp-fit ${className}`}>
      <div ref={inner} className="xp-fit-in" style={{ zoom: z } as CSSProperties}>
        {children}
      </div>
    </div>
  );
}
