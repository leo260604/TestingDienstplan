'use client';
/* Rollen & Berechtigungen, Audit Log (inkl. Exporte), Hilfe */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useApp } from '../AppProvider';
import { useShell } from '../shell/AppShell';
import { Avatar, FilterDropdown, Heading, Icon, useOutside } from '../ui';
import { DateField } from '../ui/pickers';
import { isoDate, pad2 } from '@/lib/dates';
import { canEdit, adminCaps, absenceTeams, manageableTeams, pagesFor, selfEditAllowed, standbyColorTeams, teamNoteTeams } from '@/lib/access';
import { permsFor, roleLabel } from '@/lib/permissions';
import { canRequestSwap, SWAP_ROLES } from '@/lib/swaps';
import { HELP_SECTIONS, type HelpCaps } from '@/lib/help';
import { featureOn } from '@/lib/features';
import { safeFileName, saveFile } from '@/lib/export/csv';
import { makePdf, makeXlsx, KIND_HEX } from '@/lib/export/formats';
import { addRole, deleteRole, renameRole, savePermissions } from '@/server/actions/admin';
import { logExport } from '@/server/actions/account';
import { PERM_AREAS, type PermLevel, type RolePermissions } from '@/lib/types';

/* ======================= Rollen & Berechtigungen ======================= */
const PERM_SHORT: Record<string, string> = { Abteilungsleiter: 'Abteilungsl.', Lohnverrechnung: 'Lohnverr.', Bereitschaftsadmin: 'Bereitschaftsadm.' };

export function Roles() {
  const { ctx, data, run, ask, askText, toast } = useApp();
  const editable = canEdit(ctx, 'Team Berechtigungen');
  const [roleSel, setRoleSel] = useState(data.roles.find((r) => r !== 'Admin') || data.roles[0]);
  const base = () => Object.fromEntries(data.roles.map((r) => [r, permsFor(r, data.permissions)])) as Record<string, RolePermissions>;
  const [draft, setDraft] = useState(base);
  const cur = base();
  const changes = data.roles.reduce((s, r) => s + PERM_AREAS.filter((a) => (draft[r] || cur[r])[a] !== cur[r][a]).length, 0);
  return (
    <>
      <Heading
        title="Rollen & Berechtigungen"
        actions={
          editable && (
            <>
              <button
                className="btn"
                onClick={async () => {
                  const v = (await askText(`Name der Kopie von „${roleSel}“:`, roleSel + ' (Kopie)')).trim();
                  if (v) await run(addRole(v, roleSel));
                }}
              >
                <Icon name="copy" />
                Rolle duplizieren
              </button>
              <button
                className="btn primary"
                onClick={async () => {
                  const v = (await askText('Name der neuen Rolle:')).trim();
                  if (v) await run(addRole(v));
                }}
              >
                <Icon name="plus" />
                Neue Rolle
              </button>
            </>
          )
        }
      />
      <div className="split-layout left-side">
        <section className="panel roles-list">
          <div className="panel-head">
            <h2>Rollen</h2>
            <span className="pill">{data.roles.length}</span>
          </div>
          {data.roles.map((r) => (
            <div key={r} className={`role-item ${r === roleSel ? 'active' : ''}`} role="button" tabIndex={0} onClick={(e) => !(e.target as HTMLElement).closest('button') && setRoleSel(r)}>
              <span className="role-ic">
                <Icon name="shield" />
              </span>
              <span className="role-txt">
                <b>{roleLabel(r)}</b>
                <small>{data.staff.filter((s) => s.role === r).length} Personen</small>
              </span>
              {r === 'Admin' ? (
                <span className="muted" title="Geschützt">
                  <Icon name="lock" />
                </span>
              ) : (
                editable && (
                  <span className="role-actions">
                    <button
                      className="icon-btn"
                      title="Bearbeiten"
                      aria-label="Rolle umbenennen"
                      onClick={async () => {
                        const v = (await askText('Rollenbezeichnung bearbeiten:', r)).trim();
                        if (v && v !== r) await run(renameRole(r, v));
                      }}
                    >
                      <Icon name="edit" />
                    </button>
                    <button
                      className="icon-btn danger"
                      title="Löschen"
                      aria-label="Rolle löschen"
                      onClick={async () => {
                        const used = data.staff.filter((s) => s.role === r).length;
                        if (used) return toast(`Die Rolle ist noch ${used} Person(en) zugeordnet.`);
                        if (await ask(`Rolle „${r}“ wirklich löschen?`)) await run(deleteRole(r));
                      }}
                    >
                      <Icon name="trash" />
                    </button>
                  </span>
                )
              )}
            </div>
          ))}
        </section>
        <section className="panel flush perm-card">
          <div className="panel-toolbar">
            <div>
              <b className="title">Berechtigungsmatrix</b>
            </div>
            {changes === 0 && (
              <div className="perm-legend push-right" aria-label="Legende">
                <span className="perm-leg">
                  <span className="perm e static">
                    <Icon name="edit" />
                  </span>
                  Bearbeiten
                </span>
                <span className="perm-leg">
                  <span className="perm r static">
                    <Icon name="eye" />
                  </span>
                  Lesen
                </span>
                <span className="perm-leg">
                  <span className="perm n static">—</span>Kein Zugriff
                </span>
              </div>
            )}
            {changes > 0 && (
              <span className="perm-save-bar push-right" role="status">
                <span className="pill warn-pill">
                  <Icon name="alert" />
                  {changes} ungespeicherte {changes === 1 ? 'Änderung' : 'Änderungen'}
                </span>
                <button className="btn small" onClick={() => setDraft(base())}>
                  Verwerfen
                </button>
                <button
                  className="btn small primary"
                  onClick={async () => {
                    const r = await run(savePermissions(draft));
                    if (r.ok) setDraft(base());
                  }}
                >
                  <Icon name="check" />
                  Speichern
                </button>
              </span>
            )}
          </div>
          <div className="table-wrap borderless perm-table">
            <table>
              <thead>
                <tr>
                  <th>Bereich</th>
                  {data.roles.map((r) => (
                    <th key={r} className={r === roleSel ? 'sel' : ''} title={r}>
                      {PERM_SHORT[r] || roleLabel(r)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {PERM_AREAS.map((a) => (
                  <tr key={a}>
                    <td>
                      <b>{a}</b>
                    </td>
                    {data.roles.map((r) => {
                      const v = ((draft[r] || cur[r])[a] || 'N') as PermLevel;
                      const locked = r === 'Admin' || a === 'Einstellungen' || !editable;
                      return (
                        <td key={r} className={r === roleSel ? 'sel' : ''}>
                          <button
                            type="button"
                            className={`perm ${v === 'E' ? 'e' : v === 'R' ? 'r' : 'n'} ${v !== cur[r][a] ? 'changed' : ''}`}
                            disabled={locked}
                            title={`${r} · ${a}: ${v === 'E' ? 'Bearbeiten' : v === 'R' ? 'Lesen' : 'Kein Zugriff'}`}
                            onClick={() => {
                              setRoleSel(r);
                              setDraft({ ...draft, [r]: { ...(draft[r] || cur[r]), [a]: v === 'N' ? 'R' : v === 'R' ? 'E' : 'N' } });
                            }}
                          >
                            {v === 'E' ? <Icon name="edit" /> : v === 'R' ? <Icon name="eye" /> : '—'}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </>
  );
}

/* ======================= Protokoll-Export (Audit Log) ======================= */
function ExportLogButton() {
  const { data, user, f, toast, refresh } = useApp();
  const [open, setOpen] = useState(false);
  const [fmt, setFmt] = useState<'PDF' | 'XLSX' | 'CSV'>('PDF');
  /* Esc schließt das Popup */
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [open]);
  const list = data.auditLog;
  const go = (fmt: 'PDF' | 'XLSX' | 'CSV') => {
    setOpen(false);
    if (!list.length) return toast('Das Protokoll ist leer.');
    const head = ['Zeitpunkt', 'Benutzer', 'Rolle', 'Aktion', 'Bereich', 'Titel', 'Objekt', 'Vorher', 'Nachher', 'Details'];
    const rows = data.auditLog.map((x) => [f.fmtDateTime(x.ts), x.user, x.role, x.action, x.area, x.title, x.object, x.before, x.after, x.detail]);
    const title = 'Audit Log';
    const sub = `${list.length.toLocaleString(f.locale)} Einträge · Stand ${f.fmtDateTime(new Date().getTime())}`;
    const base = safeFileName('Audit Log');
    let size = 0;
    if (fmt === 'CSV') size = saveFile(base + '.csv', new Blob(['﻿' + [head, ...rows].map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n')], { type: 'text/csv' }));
    else if (fmt === 'XLSX') size = saveFile(base + '.xlsx', makeXlsx(title, [head, ...rows], { title, subtitle: sub, intCols: [] }));
    else
      size = saveFile(
        base + '.pdf',
        makePdf(title, sub, head.slice(0, 7).concat('Details'), rows.map((r) => [...r.slice(0, 7).map(String), String(r[9] || (r[7] || r[8] ? `${r[7] || '—'} → ${r[8] || '—'}` : ''))]), [1.6, 1.8, 1.3, 1.1, 1.4, 2.2, 2, 3], {
          kindCol: 3,
          kindOf: (v) => (KIND_HEX[String(v)] ? String(v) : 'Info'),
          author: user.name,
        }),
      );
    void logExport({ report: title, format: fmt, rows: list.length, status: 'Erfolgreich', size }).then(refresh);
    toast(`Protokoll als ${fmt === 'XLSX' ? 'Excel' : fmt} exportiert.`);
  };
  const fmtName = fmt === 'XLSX' ? 'Excel' : fmt;
  return (
    <>
      <button className="btn primary" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Icon name="download" />
        Log exportieren
      </button>
      {open && (
        <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && setOpen(false)}>
          <div className="modal export-modal log-export" role="dialog" aria-modal="true" aria-labelledby="log-export-title">
            <div className="export-head">
              <span className="export-head-ic">
                <Icon name="download" />
              </span>
              <div>
                <h2 id="log-export-title">Audit Log exportieren</h2>
                <small>
                  {list.length.toLocaleString(f.locale)} {list.length === 1 ? 'Eintrag' : 'Einträge'} · vollständiges Protokoll
                </small>
              </div>
              <button type="button" className="icon-btn" aria-label="Schließen" onClick={() => setOpen(false)}>
                ×
              </button>
            </div>
            <div className="export-body">
              <div className="export-label">In welchem Format?</div>
              <div className="export-formats" role="radiogroup">
                {(
                  [
                    ['PDF', 'PDF', 'file', 'Zum Lesen & Drucken'],
                    ['XLSX', 'Excel', 'grid', 'Formatiert, mit Filter'],
                    ['CSV', 'CSV', 'download', 'Rohdaten für Importe'],
                  ] as const
                ).map(([v, l, ic, sub]) => (
                  <button key={v} type="button" role="radio" aria-checked={fmt === v} className={`export-fmt ${fmt === v ? 'on' : ''}`} onClick={() => setFmt(v)} onDoubleClick={() => go(v)}>
                    <Icon name={ic} />
                    <b>{l}</b>
                    <small>{sub}</small>
                  </button>
                ))}
              </div>
            </div>
            <div className="export-actions">
              <button type="button" className="btn ghost" onClick={() => setOpen(false)}>
                Abbrechen
              </button>
              <button type="button" className="btn primary" onClick={() => go(fmt)}>
                <Icon name="download" />
                Als {fmtName} exportieren
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export const fmtSize = (b: number) => (!b ? '—' : b < 1024 ? b + ' B' : b < 1048576 ? Math.round(b / 1024) + ' KB' : (b / 1048576).toLocaleString('de-AT', { maximumFractionDigits: 1 }) + ' MB');
const AREA_ICON: Record<string, string> = { Dienstplan: 'cal', Bereitschaft: 'moon', Dienstzeiten: 'clock', Kontakte: 'users', Teams: 'build', Rollen: 'shield', Berechtigungen: 'shield', Abwesenheit: 'plane', Arbeitsort: 'home', Bereitschaftszeiten: 'clock', Teamfarben: 'sliders', Export: 'download' };

/* ======================= Audit Log ======================= */
export function AuditLog() {
  const { data, f } = useApp();
  const [q, setQ] = useState('');
  const [action, setAction] = useState('Alle');
  const [range, setRange] = useState('7');
  const [userF, setUserF] = useState('Alle');
  const [area, setArea] = useState('Alle');
  /* Bestimmtes Datum (oder von–bis): hat Vorrang vor dem Zeitraum */
  const [dFrom, setDFrom] = useState('');
  const [dTo, setDTo] = useState('');
  const [limit, setLimit] = useState(100);
  const [dd, setDd] = useState<'' | 'range' | 'user' | 'area'>('');
  const barRef = useRef<HTMLDivElement>(null);
  useOutside(!!dd, barRef, () => setDd(''));
  const log = data.auditLog;
  const [now] = useState(() => Date.now());
  const minOf = (r: string) => (r === 'Alle' ? 0 : r === '1' ? new Date(new Date().setHours(0, 0, 0, 0)).getTime() : now - +r * 864e5);
  const minTs = minOf(range);
  const dateMode = !!dFrom;
  const okDate = (ts: number) => {
    const d = isoDate(new Date(ts));
    return d >= dFrom && d <= (dTo || dFrom);
  };
  const inRange = log.filter((x) => (dateMode ? okDate(x.ts) : x.ts >= minTs));
  const okQ = (x: (typeof log)[0]) => !q || JSON.stringify(x).toLowerCase().includes(q.toLowerCase());
  const okA = (x: (typeof log)[0]) => action === 'Alle' || x.action === action;
  const okU = (x: (typeof log)[0]) => userF === 'Alle' || x.user === userF;
  const okB = (x: (typeof log)[0]) => area === 'Alle' || x.area === area;
  const list = inRange.filter((x) => okA(x) && okU(x) && okB(x) && okQ(x));
  const users = [...new Set(log.map((x) => x.user))].sort(),
    areas = [...new Set(log.map((x) => x.area))].sort();
  /* Zahlen neben jeder Auswahl: was mit dieser Wahl (und den übrigen Filtern) angezeigt würde */
  const nAction = (a: string) => inRange.filter((x) => (a === 'Alle' || x.action === a) && okU(x) && okB(x) && okQ(x)).length;
  const nUser = (u: string) => inRange.filter((x) => (u === 'Alle' || x.user === u) && okA(x) && okB(x) && okQ(x)).length;
  const nArea = (b: string) => inRange.filter((x) => (b === 'Alle' || x.area === b) && okA(x) && okU(x) && okQ(x)).length;
  const nRange = (r: string) => log.filter((x) => x.ts >= minOf(r) && okA(x) && okU(x) && okB(x) && okQ(x)).length;
  const RANGES: [string, string][] = [
    ['1', 'Heute'],
    ['7', 'Letzte 7 Tage'],
    ['30', 'Letzte 30 Tage'],
    ['Alle', 'Gesamt'],
  ];
  const ACTIONS = ['Alle', 'Erstellt', 'Geändert', 'Gelöscht', 'Exportiert'];
  const dateLabel = !dateMode ? '' : dTo && dTo !== dFrom ? `${f.fmtIsoDate(dFrom)} – ${f.fmtIsoDate(dTo)}` : `Am ${f.fmtIsoDate(dFrom)}`;
  const rangeLabel = dateMode ? dateLabel : RANGES.find(([v]) => v === range)?.[1] || 'Gesamt';
  const todayIso = isoDate(new Date(now));
  const clearDate = () => {
    setDFrom('');
    setDTo('');
    setLimit(100);
  };
  const anyFilter = action !== 'Alle' || userF !== 'Alle' || area !== 'Alle' || !!q || range !== '7' || dateMode;
  const reset = () => {
    setQ('');
    setAction('Alle');
    setUserF('Alle');
    setArea('Alle');
    setRange('7');
    setDFrom('');
    setDTo('');
    setLimit(100);
  };
  const radioList = (title: string, items: [string, string, number, ReactNode?][], value: string, pick: (v: string) => void) => (
    <div className="dz-dd ad-dd au-dd" role="listbox" aria-label={title}>
      <div className="dz-dd-head">
        <b>{title}</b>
      </div>
      {items.map(([v, l, n, pre]) => (
        <label key={v} className={`dz-dd-item${value === v ? ' on' : ''}`}>
          <input
            type="radio"
            name={'au-' + title}
            checked={value === v}
            onChange={() => {
              pick(v);
              setLimit(100);
              setDd('');
            }}
          />
          {pre}
          <span>{l}</span>
          <em>{n}</em>
        </label>
      ))}
    </div>
  );
  let lastDay = '';
  return (
    <>
      <Heading title="Audit Log" actions={<ExportLogButton />} />
      <div className="au-bar" ref={barRef}>
        <label className="search-field au-search">
          <Icon name="search" />
          <input type="search" placeholder="Suchen in Aktionen, Personen …" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <div className="ad-ddw">
          <button type="button" className={`ad-ddbtn${range !== '7' && !dateMode ? ' act' : ''}`} aria-expanded={dd === 'range'} onClick={() => setDd(dd === 'range' ? '' : 'range')}>
            <Icon name="clock" />
            {dateMode ? 'Zeitraum' : rangeLabel}
            <Icon name="down" className="ad-caret" />
          </button>
          {dd === 'range' &&
            radioList('Zeitraum', RANGES.map(([v, l]) => [v, l, nRange(v)]), dateMode ? '' : range, (v) => {
              setRange(v);
              setDFrom('');
              setDTo('');
            })}
        </div>
        <div className={`au-date${dateMode ? ' act' : ''}`} role="group" aria-label="Datum">
          <DateField
            value={dFrom}
            compact
            max={todayIso}
            ariaLabel="Datum"
            onChange={(v) => {
              setDFrom(v);
              if (dTo && dTo < v) setDTo('');
              setLimit(100);
            }}
          />
          {dateMode && (
            <>
              <span className="au-date-sep">bis</span>
              <DateField value={dTo} compact min={dFrom} max={todayIso} ariaLabel="bis Datum" onChange={(v) => (setDTo(v), setLimit(100))} />
              <button type="button" className="au-date-x" aria-label="Datum entfernen" title="Datum entfernen" onClick={clearDate}>
                ×
              </button>
            </>
          )}
        </div>
        <div className="au-seg" role="group" aria-label="Aktion">
          {ACTIONS.map((a) => (
            <button key={a} type="button" className={`${action === a ? 'on' : ''} act-${a.toLowerCase()}`} aria-pressed={action === a} onClick={() => { setAction(a); setLimit(100); }}>
              {a !== 'Alle' && <i />}
              {a === 'Alle' ? 'Alle Aktionen' : a}
              <em>{nAction(a)}</em>
            </button>
          ))}
        </div>
        <div className="ad-ddw">
          <button type="button" className={`ad-ddbtn${userF !== 'Alle' ? ' act' : ''}`} aria-expanded={dd === 'user'} onClick={() => setDd(dd === 'user' ? '' : 'user')}>
            <Icon name="user" />
            {userF === 'Alle' ? 'Alle Benutzer' : userF}
            <Icon name="down" className="ad-caret" />
          </button>
          {dd === 'user' &&
            radioList(
              'Benutzer',
              [['Alle', 'Alle Benutzer', nUser('Alle')], ...users.map((u) => [u, u, nUser(u), <Avatar key="a" name={u} color="#14A1A9" size={24} />] as [string, string, number, ReactNode])],
              userF,
              setUserF,
            )}
        </div>
        <div className="ad-ddw">
          <button type="button" className={`ad-ddbtn${area !== 'Alle' ? ' act' : ''}`} aria-expanded={dd === 'area'} onClick={() => setDd(dd === 'area' ? '' : 'area')}>
            <Icon name="grid" />
            {area === 'Alle' ? 'Alle Bereiche' : `Bereich: ${area}`}
            <Icon name="down" className="ad-caret" />
          </button>
          {dd === 'area' &&
            radioList(
              'Bereich',
              [['Alle', 'Alle Bereiche', nArea('Alle')], ...areas.map((b) => [b, b, nArea(b), <Icon key="i" name={AREA_ICON[b] || 'file'} className="au-area-ic" />] as [string, string, number, ReactNode])],
              area,
              setArea,
            )}
        </div>
      </div>
      <div className="ad-active au-active">
        {anyFilter ? (
          <>
            <span>Gefiltert:</span>
            {dateMode && (
              <button type="button" className="ad-tag" onClick={clearDate}>
                {dateLabel}
                <span aria-label="entfernen">×</span>
              </button>
            )}
            {range !== '7' && !dateMode && (
              <button type="button" className="ad-tag" onClick={() => setRange('7')}>
                {rangeLabel}
                <span aria-label="entfernen">×</span>
              </button>
            )}
            {action !== 'Alle' && (
              <button type="button" className="ad-tag" onClick={() => setAction('Alle')}>
                {action}
                <span aria-label="entfernen">×</span>
              </button>
            )}
            {userF !== 'Alle' && (
              <button type="button" className="ad-tag" onClick={() => setUserF('Alle')}>
                {userF}
                <span aria-label="entfernen">×</span>
              </button>
            )}
            {area !== 'Alle' && (
              <button type="button" className="ad-tag" onClick={() => setArea('Alle')}>
                {area}
                <span aria-label="entfernen">×</span>
              </button>
            )}
            {q && (
              <button type="button" className="ad-tag" onClick={() => setQ('')}>
                „{q}“<span aria-label="entfernen">×</span>
              </button>
            )}
            <button type="button" className="ad-link" onClick={reset}>
              Filter zurücksetzen
            </button>
          </>
        ) : (
          <span>{rangeLabel}</span>
        )}
        <span className="au-count">
          {list.length} von {inRange.length} {inRange.length === 1 ? 'Ereignis' : 'Ereignissen'}
        </span>
      </div>
      <div className="au-layout">
        <section className="panel log-list">
          {list.length ? (
            list.slice(0, limit).map((x) => {
              const d = isoDate(new Date(x.ts));
              const head =
                d !== lastDay ? (
                  <div className="log-day" key={'d' + d}>
                    <b>
                      {d === isoDate(new Date()) ? 'Heute · ' : ''}
                      {f.fmtWithWeekday(new Date(x.ts))}
                    </b>
                    <span className="muted small">{list.filter((y) => isoDate(new Date(y.ts)) === d).length} Ereignisse</span>
                  </div>
                ) : null;
              lastDay = d;
              const t = new Date(x.ts);
              const diff = x.before && x.after ? `${x.before} → ${x.after}` : x.after || x.detail;
              return [
                head,
                <article className="log-entry" key={x.id}>
                  <span className="log-time">
                    {pad2(t.getHours())}:{pad2(t.getMinutes())}
                  </span>
                  <span className={`log-icon act-${x.action.toLowerCase()}`}>
                    <Icon name={AREA_ICON[x.area] || (x.action === 'Gelöscht' ? 'trash' : x.action === 'Erstellt' ? 'plus' : 'edit')} />
                  </span>
                  <div className="log-body">
                    <div className="log-title">
                      <b>{x.title || `${x.area}: ${x.action}`}</b>
                      <span className={`pill act-${x.action.toLowerCase()}`}>{x.action}</span>
                    </div>
                    <div className="log-meta">
                      <span>{x.user}</span> · <span>{x.role}</span> · <span>{x.area}</span>
                      {x.object ? <> · <span>{x.object}</span></> : null}
                    </div>
                    {diff && <code className="diff">{diff}</code>}
                  </div>
                </article>,
              ];
            })
          ) : (
            <div className="empty-note">{log.length ? 'Keine Einträge für diesen Filter.' : 'Noch keine Änderungen protokolliert.'}</div>
          )}
          {list.length > limit && (
            <div className="btn-row center">
              <button className="btn" onClick={() => setLimit(limit + 100)}>
                Weitere {Math.min(100, list.length - limit)} laden
              </button>
            </div>
          )}
        </section>
      </div>
    </>
  );
}

/* ======================= Hilfe ======================= */
export function Help() {
  const { ctx, data, user } = useApp();
  const shell = useShell();
  const [q, setQ] = useState('');
  const caps: HelpCaps = useMemo(() => {
    const pages = pagesFor(ctx);
    return {
      role: user.role,
      admin: user.role === 'Admin',
      /* Leitungsrollen – Lohnverrechnung und Bereitschaftsadmin planen keine Teams */
      lead: ['Teamleiter', 'Deputy', 'Abteilungsleiter', 'Admin'].includes(user.role),
      plan: manageableTeams(ctx, 'Dienstplan').length > 0,
      planSb: manageableTeams(ctx, 'Bereitschaft').length > 0,
      selfDuty: data.teams.some((t) => selfEditAllowed(ctx, t.name, 'Dienstplan')),
      selfSb: data.teams.some((t) => selfEditAllowed(ctx, t.name, 'Bereitschaft')),
      swap: SWAP_ROLES.includes(user.role) && canRequestSwap(ctx),
      absence: absenceTeams(ctx).length > 0,
      shifts: manageableTeams(ctx, 'Dienstzeiten').length > 0,
      contactsEdit: canEdit(ctx, 'Kontakte'),
      reports: canEdit(ctx, 'Berichte / Export'),
      adminCaps: adminCaps(ctx),
      sbTimes: user.role === 'Admin',
      sbColors: standbyColorTeams(ctx).length > 0,
      rolesEdit: canEdit(ctx, 'Team Berechtigungen'),
      teamNotes: teamNoteTeams(ctx).length > 0,
      rotDuty: data.settings.features.rotationDuty !== false,
      rotSb: data.settings.features.rotationStandby !== false,
      feat: (k) => featureOn(data.settings, k),
      has: (p) => pages.includes(p),
    };
  }, [ctx, data, user.role]);
  const secs = HELP_SECTIONS.filter((s) => !s.page || caps.has(s.page))
    .map((s) => ({ ...s, items: s.items.filter((it) => !it.when || it.when(caps)) }))
    .filter((s) => s.items.length);
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const tipOf = (tip: string | ((c: HelpCaps) => string) | undefined) => (typeof tip === 'function' ? tip(caps) : tip || '');
  const hit = (title: string, it: (typeof secs)[0]['items'][0]) => !words.length || words.every((w) => `${title} ${it.t} ${it.s.join(' ')} ${tipOf(it.tip)}`.toLowerCase().includes(w));
  const shown = secs.map((s) => ({ ...s, items: s.items.filter((it) => hit(s.title, it)) })).filter((s) => s.items.length);
  const total = shown.reduce((n, s) => n + s.items.length, 0);
  /* Zum Abschnitt springen und ihn kurz hervorheben (wie bisher) */
  const jump = (id: string) => {
    const el = document.getElementById('help-' + id);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    el.classList.remove('help-flash');
    setTimeout(() => {
      el.classList.add('help-flash');
      setTimeout(() => el.classList.remove('help-flash'), 1400);
    }, 30);
  };
  return (
    <>
      <Heading title="Hilfe" />
      <div className="help-top">
        <label className="search-field help-search">
          <Icon name="search" />
          <input type="search" placeholder="Anleitung suchen, z. B. „Urlaub“ oder „Rotation“ …" value={q} autoComplete="off" onChange={(e) => setQ(e.target.value)} />
        </label>
        <span className="muted small">
          {total} {words.length ? 'Treffer' : 'Anleitungen'}
        </span>
      </div>
      <FilterDropdown className="help-dd" icon="menu" label="Abschnitte" options={shown.map((s) => ({ value: s.id, label: s.title, icon: s.icon, small: s.items.length, cls: 'help-dd-opt' }))} onPick={jump} />
      <div className="help-layout">
        <nav className="help-toc" aria-label="Inhalt der Hilfe">
          {shown.map((s) => (
            <button key={s.id} type="button" className="help-toc-item" onClick={() => jump(s.id)}>
              <Icon name={s.icon} />
              <span>{s.title}</span>
              <small>{s.items.length}</small>
            </button>
          ))}
        </nav>
        <div className="help-main">
          {shown.map((s) => (
            <section className="panel help-sec" id={'help-' + s.id} key={s.id}>
              <div className="help-sec-head">
                <span className="ta-mark help-mark">
                  <Icon name={s.icon} />
                </span>
                <div className="help-sec-txt">
                  <h2>{s.title}</h2>
                  <p className="sub">{s.intro}</p>
                </div>
                {s.page && (
                  <button type="button" className="btn small help-open" onClick={() => shell.go(s.page!)}>
                    Seite öffnen
                    <Icon name="chev" />
                  </button>
                )}
              </div>
              <div className="help-items">
                {s.items.map((it) => {
                  const tip = tipOf(it.tip);
                  return (
                    <details className="help-item" key={it.t} open={words.length > 0}>
                      <summary>
                        <span className="help-q">{it.t}</span>
                        <Icon name="down" className="help-chev" />
                      </summary>
                      <ol className="help-steps">
                        {it.s.map((x) => (
                          <li key={x}>{x}</li>
                        ))}
                      </ol>
                      {tip && (
                        <p className="help-tip">
                          <Icon name="spark" />
                          <span>{tip}</span>
                        </p>
                      )}
                    </details>
                  );
                })}
              </div>
            </section>
          ))}
          {!shown.length && <div className="empty-note help-empty">Keine Anleitung gefunden. Versuche einen anderen Begriff.</div>}
        </div>
      </div>
    </>
  );
}
