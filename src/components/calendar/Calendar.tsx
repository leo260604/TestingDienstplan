'use client';
/* Kalender: Dienstplan & Bereitschaft – Ansichten Tag, Woche, Monat, Team (Dienstplan) bzw. Mein Team (Bereitschaft) */
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'next/navigation';
import { useApp } from '../AppProvider';
import { useShell } from '../shell/AppShell';
import { Avatar, DayPickerPop, Dot, Icon, InfoDialog, Modal, ModalActions, MonthPickerPop, Segmented, TeamFilter, Toggle, useClientDate } from '../ui';
import { setUnavailable } from '@/server/actions/availability';
import { AbsenceDialog, DutyDialog, DutyRotationDialog, StandbyRotationDialog, WorkplaceDialog, type DutyPreset } from './dialogs';
import { WeekTemplatesDialog } from './templates';
import { NoteDialog, NoteTip, NotesPopup, TeamNoteDialog, TeamNotesPopup, noteKey } from './notes';
import { addDays, day, daysBetween, durationHours, isoDate, isoWeek, weekStart } from '@/lib/dates';
import { holidayName, isHoliday } from '@/lib/holidays';
import { buildWpIndex, compactTime, groupRuns, computeConflicts, computeRestIssues, distinctShiftColors, entryColor, isVariableStandby, readableOn, shiftCode, shiftDayOk, standbyDayOk, standbyTimeByName, standbyTimeForTeam, tRange } from '@/lib/entries';
import {
  absenceTeams,
  areaOf,
  canCreateAbsenceFor,
  canEdit,
  canEditEntry,
  canDecideVacation,
  canManageTeam,
  canNoteFor,
  canSeeStandbyInDutyPlan,
  currentUserTeamNames,
  entryTeams,
  manageableTeams,
  managesTeam,
  orderedMembers,
  selfEditAllowed,
  teamNoteTeams,
  teamSettings,
  canSetWorkplaceFor,
} from '@/lib/access';
import { canSwapDuty, swapOpenFor } from '@/lib/swaps';
import { isLockedOffice, officeLockEnabled } from '@/lib/officeLock';
import { hasMinStaff, minStaffOn, staffedOn, understaffed } from '@/lib/staffing';
import { decideVacation, deleteEntries, deleteEntry, moveEntry, pasteEntries, swapEntries, type PasteItem } from '@/server/actions/entries';
import type { Entry, TeamNote } from '@/lib/types';

type Area = 'Dienstplan' | 'Bereitschaft';

/* ---------- Zwischenablage für Dienste (bleibt beim Wechsel der Ansicht erhalten) ---------- */
type ClipItem = Omit<PasteItem, 'date'> & { d: number; r?: number };
interface Clip {
  mode: 'entry' | 'week' | 'block';
  /** block: Zeilen (Personen) relativ zur obersten markierten Zeile mitkopiert */
  rows?: boolean;
  /** Strg X: diese Einträge werden beim Einfügen verschoben */
  cut?: string[];
  area: Area;
  items: ClipItem[];
  label: string;
  /** Woche nur einer Person kopiert → beim Einfügen in einer anderen Zeile auf diese Person übertragen */
  person?: string;
}
let clipStore: Clip | null = null;
/* ---------- Raster für die Markierung (aus den sichtbaren Zellen gelesen) ---------- */
const GRID_CELL = '.tm-cell,.week-day-cell,.month-cell';
const ck = (date: string, emp?: string, team?: string) => `${emp || ''}|${team || ''}|${date}`;
const parseCk = (k: string) => {
  const [emp, team, date] = k.split('|');
  return { emp: emp || undefined, team: team || undefined, date };
};
const cellKeyOf = (el: HTMLElement) => ck(el.dataset.calendarDay || '', el.dataset.emp, el.dataset.team);
type Grid = { rows: string[]; cols: string[]; keys: Set<string> };
const readGrid = (): Grid => {
  const rows: string[] = [];
  const cols = new Set<string>();
  const keys = new Set<string>();
  document.querySelectorAll<HTMLElement>('[data-calendar-day]').forEach((el) => {
    if (!el.matches(GRID_CELL) || !el.offsetParent) return;
    const r = `${el.dataset.emp || ''}|${el.dataset.team || ''}`;
    if (!rows.includes(r)) rows.push(r);
    cols.add(el.dataset.calendarDay || '');
    keys.add(cellKeyOf(el));
  });
  return { rows, cols: [...cols].sort(), keys };
};
const gridHasRows = (g: Grid) => g.rows.some((r) => r !== '|');
const posOf = (g: Grid, k: string) => {
  const i = k.lastIndexOf('|');
  return { r: Math.max(0, g.rows.indexOf(k.slice(0, i))), c: g.cols.indexOf(k.slice(i + 1)) };
};
const rectCells = (g: Grid, a: string, b: string) => {
  const pa = posOf(g, a),
    pb = posOf(g, b);
  const out: string[] = [];
  for (let r = Math.min(pa.r, pb.r); r <= Math.max(pa.r, pb.r); r++)
    for (let c = Math.min(pa.c, pb.c); c <= Math.max(pa.c, pb.c); c++) {
      const k = `${g.rows[r]}|${g.cols[c]}`;
      if (g.keys.has(k)) out.push(k);
    }
  return out;
};
const readClip = (): Clip | null => {
  if (clipStore) return clipStore;
  try {
    const raw = sessionStorage.getItem('dp-clip');
    clipStore = raw ? (JSON.parse(raw) as Clip) : null;
  } catch {
    clipStore = null;
  }
  return clipStore;
};
const writeClip = (c: Clip | null) => {
  clipStore = c;
  try {
    if (c) sessionStorage.setItem('dp-clip', JSON.stringify(c));
    else sessionStorage.removeItem('dp-clip');
  } catch {
    /* privat */
  }
};
const isWeekend = (date: string) => [0, 6].includes(day(date).getDay());
const wkCls = (date: string) => (isWeekend(date) ? ' is-weekend' : '');
/** Kontextmenü (Rechtsklick) */
interface CtxItem {
  label: string;
  icon?: string;
  hint?: string;
  danger?: boolean;
  primary?: boolean;
  sep?: boolean;
  disabled?: boolean;
  run?: () => void;
}
type NoteGroup = { kind: 'NotizGruppe'; id: string; employee: string; team: string; date: string; notes: Entry[] };
type Item = Entry | NoteGroup;

type Dlg =
  | { t: 'duty'; preset: DutyPreset }
  | { t: 'absence' }
  | { t: 'workplace'; preset: { from?: string; to?: string; type?: 'Homeoffice' | 'Büro'; employee?: string } }
  | { t: 'range'; from: string; to: string; emp?: string; team?: string; only?: string[] }
  | { t: 'order' }
  | { t: 'swapAsk'; a: string; b: string }
  | { t: 'vacation'; id: string }
  | { t: 'vacList' }
  | { t: 'rotStandby' }
  | { t: 'rotDuty' }
  | { t: 'notes'; k: string }
  | { t: 'note'; note?: Entry; date?: string; forWho?: string }
  | { t: 'teamNotes'; date: string }
  | { t: 'teamNote'; note?: TeamNote; date?: string }
  | { t: 'day'; date: string }
  | { t: 'contact'; id: string }
  | { t: 'actions' }
  | { t: 'templates' }
  | { t: 'ctx'; x: number; y: number; title: string; items: CtxItem[] }
  | null;

export function Calendar({ area }: { area: Area }) {
  const app = useApp();
  const { ctx, data, user, prefs, setPrefs, f, cal, setCal, run, ask, toast, teamColor } = app;
  const shell = useShell();
  /* Bereitschaft: Klick = „Bereitschaft kontaktieren“, Doppelklick = Seite „Jetzt erreichbar“.
     Der Einzelklick wartet kurz, damit beim Doppelklick nicht erst der Dialog aufgeht. */
  const sbClickTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const openStandby = (id: string, detail = 0) => {
    clearTimeout(sbClickTimer.current);
    if (detail >= 2) return shell.go('Jetzt erreichbar');
    if (detail === 0) return setDlg({ t: 'contact', id });
    sbClickTimer.current = setTimeout(() => setDlg({ t: 'contact', id }), 260);
  };
  const params = useSearchParams();
  const isDuty = area === 'Dienstplan';
  const st = cal[area];
  const views = isDuty ? ['Tag', 'Woche', 'Monat', 'Team'] : ['Tag', 'Woche', 'Monat', 'Mein Team'];
  const [dlg, setDlg] = useState<Dlg>(null);
  const nowDate = useClientDate();
  const today = nowDate ? isoDate(nowDate) : '';
  const [limit, setLimit] = useState(99);

  /* Strg Z / ⌘ Z: letzte eigene Änderung zurücknehmen (nur Dienstplan & Bereitschaft, nicht in Eingabefeldern) */
  const { undo, redo } = app;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      const isUndo = k === 'z' && !e.shiftKey,
        isRedo = (k === 'y' && !e.shiftKey) || (k === 'z' && e.shiftKey);
      if (!isUndo && !isRedo) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest('input,textarea,select,[contenteditable]') || document.querySelector('.modal-backdrop,.cp-layer,.dpk-pop')) return;
      e.preventDefault();
      void (isUndo ? undo() : redo());
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [undo, redo]);

  /* Startzustand: eigenes Team, Standardansicht, Datum aus der URL (z. B. aus einer Benachrichtigung) */
  useEffect(() => {
    const qDate = params.get('date');
    const qView = params.get('view');
    const qTeam = params.get('team');
    const patch: Record<string, unknown> = {};
    if (!st) Object.assign(patch, { teams: isDuty ? currentUserTeamNames(ctx).slice(0, 1) : [], member: 'Alle Mitarbeiter', onlyConflicts: false, mobileDate: '' });
    let defView = prefs.defaults[area] || 'Woche';
    if (!views.includes(defView)) defView = 'Woche';
    if (!st?.view) patch.view = defView;
    if (qView && views.includes(qView)) patch.view = qView;
    if (qDate) Object.assign(patch, { date: qDate, mobileDate: qDate });
    else if (!st?.date) patch.date = isoDate(new Date());
    if (qTeam) patch.teams = [qTeam];
    if (params.get('conflicts')) patch.onlyConflicts = true;
    if (Object.keys(patch).length) setCal(area, patch);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [area]);

  const view = st?.view && views.includes(st.view) ? st.view : 'Woche';
  /* Notizen & Teamnotizen: nur im Dienstplan – die Bereitschaft hat keine Notizen */
  const notesOn = isDuty;
  /* Bereitschaft „Mein Team“: Monatsübersicht der eigenen Teams */
  const myTeam = !isDuty && view === 'Mein Team';
  const myTeamNames = useMemo(() => currentUserTeamNames(ctx), [ctx]);
  const cur = useMemo(() => (st?.date ? day(st.date) : day(isoDate(new Date()))), [st?.date]);
  const calTeams = st?.teams || [];
  /* Bereitschaft: Tag, Woche und Monat zeigen immer alle Teams mit Bereitschaft – beim Wechsel der Ansicht wird ein Team-Filter zurückgesetzt */
  useEffect(() => {
    if (!st || isDuty) return;
    if (calTeams.length || (st.member && st.member !== 'Alle Mitarbeiter')) setCal(area, { teams: [], member: 'Alle Mitarbeiter' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, area, !!st]);
  const member = st?.member || 'Alle Mitarbeiter';
  const onlyConflicts = !!st?.onlyConflicts;
  const n = isDuty ? prefs.dutyDays : prefs.standbyDays;
  const set = useCallback((patch: Partial<NonNullable<typeof st>>) => setCal(area, patch), [area, setCal]);

  /* Wie viele Einträge pro Tag direkt sichtbar sind: am PC wird der Kalender an die Fensterhöhe angepasst
     (siehe useLayoutEffect „Kalender einpassen“ weiter unten), sonst grobe Schätzung nach Fensterhöhe */
  const cardRef = useRef<HTMLDivElement>(null);
  const [fitTick, setFitTick] = useState(0);
  const fitRef = useRef<{ key: string; guard: number }>({ key: '', guard: 0 });
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const onResize = () => {
      clearTimeout(t);
      t = setTimeout(() => {
        if (document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
        setFitTick((x) => x + 1);
      }, 150);
    };
    window.addEventListener('resize', onResize);
    return () => {
      clearTimeout(t);
      window.removeEventListener('resize', onResize);
    };
  }, []);
  useEffect(
    () => () => {
      document.body.classList.remove('cal-fit', 'cal-tight', 'cal-one-team', 'cal-fitall');
    },
    [],
  );

  const teamOk = (team: string) => (myTeam ? myTeamNames.includes(team) : !calTeams.length || calTeams.includes(team));
  const conflicts = useMemo(() => computeConflicts(data.entries), [data.entries]);
  /* Ruhezeit nach AZG: weniger als 11 h zwischen zwei Diensten */
  const restIssues = useMemo(() => computeRestIssues(data.entries), [data.entries]);
  /* Wunsch-frei: Person|Datum → Eintrag (nur eigene und die der geplanten Personen) */
  const wish = useMemo(() => new Map((data.unavailable || []).map((u) => [u.employee + '|' + u.date, u])), [data.unavailable]);
  const wp = useMemo(() => buildWpIndex(data.entries), [data.entries]);
  const visible = useMemo(
    () =>
      data.entries.filter((a) => {
        const kindOk = !isDuty ? a.kind === 'Bereitschaft' || (a.kind === 'Notiz' && notesOn) : a.kind === 'Dienstplan' || a.kind === 'Arbeitsort' || a.kind === 'Notiz' || (a.kind === 'Bereitschaft' && canSeeStandbyInDutyPlan(ctx, a));
        return kindOk && teamOk(a.team) && (member === 'Alle Mitarbeiter' || a.employee === member) && (!onlyConflicts || conflicts.has(a.id)) && !wp.merged(a);
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data.entries, isDuty, notesOn, calTeams, member, onlyConflicts, conflicts, wp, ctx, myTeam, myTeamNames],
  );
  const byDate = useMemo(() => {
    const m: Record<string, Entry[]> = {};
    visible.forEach((a) => (m[a.date] ||= []).push(a));
    return m;
  }, [visible]);

  const rankMap = useMemo(() => {
    const m = new Map<string, number>();
    let k = 0;
    [...data.teams.filter((t) => teamOk(t.name)), ...data.teams].forEach((t) =>
      orderedMembers(t, data.staff, prefs.memberOrder[t.id]).forEach((p) => {
        if (!m.has(p.name)) m.set(p.name, k++);
      }),
    );
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.teams, data.staff, prefs.memberOrder, calTeams]);

  const dayEntries = useCallback(
    (date: string): Item[] => {
      // Notizen stehen im festen Notizbereich des Tages (notesStrip), nicht zwischen den Diensten
      const list: Item[] = (byDate[date] || []).filter((a) => a.kind !== 'Notiz');
      const isNg = (a: Item) => (a.kind === 'NotizGruppe' ? 1 : 0);
      {
        /* Reihenfolge der Mitarbeiter gilt im Dienstplan und in der Bereitschaft */
        const rk = (e: string) => (rankMap.has(e) ? rankMap.get(e)! : 1e6);
        return list.sort((a, b) => isNg(a) - isNg(b) || rk(a.employee) - rk(b.employee) || a.employee.localeCompare(b.employee) || (a.kind === 'Bereitschaft' ? 1 : 0) - (b.kind === 'Bereitschaft' ? 1 : 0) || ((a as Entry).start || '').localeCompare((b as Entry).start || ''));
      }
    },
    [byDate, rankMap],
  );

  /* ---------- Rechte & Aktionen ---------- */
  const canAdd = entryTeams(ctx, area).length > 0;
  const canManageAny = manageableTeams(ctx, area).length > 0;
  const features = data.settings.features;
  const movable = (a: Entry) => (!a.isAbsence && a.kind !== 'Arbeitsort' && a.kind !== 'Notiz' && canEditEntry(ctx, a.team, a.employee, areaOf(a))) || (a.kind === 'Arbeitsort' && managesTeam(ctx, a.team, 'Dienstplan'));
  const noteSelf = member !== 'Alle Mitarbeiter' ? member : user.name;
  const tnShown = useMemo(() => new Set(data.teams.filter((t) => teamOk(t.name)).map((t) => t.name)), [data.teams, calTeams]); // eslint-disable-line react-hooks/exhaustive-deps

  /* Darf gelöscht werden? Normale Mitarbeiter löschen keine Dienste/Bereitschaften (auch nicht die eigenen). */
  const mayDelete = (a: Entry) => {
    const own = a.kind === 'Arbeitsort' && a.employee === user.name;
    const absenceOk = !!a.isAbsence && canCreateAbsenceFor(ctx, data.staff.find((p) => p.name === a.employee));
    if (a.kind === 'Arbeitsort') return own || canSetWorkplaceFor(ctx, a.employee);
    if (!a.isAbsence && user.role === 'Mitarbeiter') return false;
    return canManageTeam(ctx, a.team) || own || absenceOk || (!a.isAbsence && canEditEntry(ctx, a.team, a.employee, areaOf(a)));
  };
  const askDelete = async (a: Entry) => {
    if (!mayDelete(a)) return toast('Du darfst diesen Eintrag nicht löschen.');
    // Keine Rückfrage mehr – Strg Z bzw. „Rückgängig“ stellt den Eintrag wieder her
    await run(deleteEntry(a.id), { undo: `${a.employee} · ${a.shift} gelöscht`, undoHint: true });
    if (selected === a.id) setSelected('');
  };

  const doMove = async (id: string, date: string, emp?: string) => {
    const a = data.entries.find((x) => x.id === id);
    if (!a) return;
    const target = emp || a.employee;
    if (a.date === date && target === a.employee) return;
    const fullAbs = data.entries.some((x) => x.isAbsence && x.employee === target && x.date === date && !x.start && x.shift !== 'Urlaub 1/2 Tag');
    /* Ziel hat schon einen Dienst/eine Bereitschaft: tauschen anbieten statt Fehlermeldung */
    const other = a.kind !== 'Arbeitsort' && !a.isAbsence ? data.entries.find((x) => x.id !== a.id && x.employee === target && x.date === date && x.kind === a.kind && !x.isAbsence) : undefined;
    if (other && other.team === a.team) return setDlg({ t: 'swapAsk', a: a.id, b: other.id });
    if (a.kind !== 'Arbeitsort' && fullAbs && !(await ask(`${target} ist am ${f.fmtIsoDate(date)} abwesend. Trotzdem verschieben?`, 'Verschieben'))) return;
    await run(moveEntry(id, date, emp), { undo: `${a.shift} verschoben`, undoHint: true });
  };

  /* ---------- Farben je Diensttyp (automatisch unterscheidbar) ---------- */
  const distinct = useMemo(() => distinctShiftColors(data.shiftTypes), [data.shiftTypes]);
  const colorOf = useCallback((a: Entry) => entryColor(a, data.teams, data.shiftTypes, distinct), [data.teams, data.shiftTypes, distinct]);
  const shiftVars = (a: Entry) => {
    const c = colorOf(a);
    return { '--shift-color': c, '--shift-fg': readableOn(c) } as CSSProperties;
  };

  /* ---------- Kopieren & Einfügen ---------- */
  const [clip, setClipState] = useState<Clip | null>(null);
  useEffect(() => setClipState(readClip()), []);
  const setClip = (c: Clip | null) => {
    writeClip(c);
    setClipState(c);
  };
  const [selected, setSelected] = useState('');
  const hover = useRef<{ date?: string; emp?: string; team?: string; entryId?: string }>({});
  const clipFits = (c: Clip | null) => !!c && c.area === area;
  const copyable = (a: Entry) => !a.isAbsence && (isDuty ? a.kind === 'Dienstplan' : a.kind === 'Bereitschaft');
  const toItem = (a: Entry, d: number): ClipItem => ({ kind: a.kind as ClipItem['kind'], team: a.team, employee: a.employee, d, shift: a.shift, start: a.start || '', end: a.end || '', color: a.color || '', groupId: a.groupId || '', groupName: a.groupName || '' });
  const copyEntry = (a: Entry) => {
    if (!copyable(a)) return toast(a.isAbsence ? 'Abwesenheiten lassen sich nicht kopieren.' : 'Dieser Eintrag lässt sich hier nicht kopieren.');
    setClip({ mode: 'entry', area, items: [toItem(a, 0)], label: `${a.shift} · ${a.employee}` });
    toast(`„${a.shift}“ von ${a.employee} kopiert – Strg V fügt ihn ein, Strg ⇧ V für die ganze Woche.`);
  };
  const weekDatesOf = (date: string) => {
    const w = weekStart(day(date));
    return Array.from({ length: n }, (_, i) => isoDate(addDays(w, i)));
  };
  /** Woche kopieren – mit Person nur deren Woche, sonst alle sichtbaren Einträge */
  const copyWeek = (date: string, emp?: string) => {
    const dates = weekDatesOf(date);
    const list = visible.filter((a) => dates.includes(a.date) && copyable(a) && (!emp || a.employee === emp));
    const kw = `KW ${isoWeek(day(dates[0]))}`;
    if (!list.length) return toast(`${emp ? emp + ' hat' : 'In dieser Woche gibt es'} keine ${isDuty ? 'Dienste' : 'Bereitschaften'} ${emp ? 'in dieser Woche ' : ''}zum Kopieren.`);
    setClip({ mode: 'week', area, person: emp, items: list.map((a) => toItem(a, dates.indexOf(a.date))), label: `${kw}${emp ? ' · ' + emp : ''} · ${list.length} ${isDuty ? 'Dienste' : 'Bereitschaften'}` });
    toast(`${kw}${emp ? ' von ' + emp : ''} kopiert (${list.length} ${list.length === 1 ? 'Eintrag' : 'Einträge'}) – in einer anderen Woche mit Strg V einfügen.`);
  };
  const doPaste = async (items: PasteItem[], replace: boolean, label: string, move?: string[]) => {
    if (!items.length) return;
    return run(pasteEntries({ items, replace, label, move }), { undo: label, undoHint: true });
  };
  /** Kopierten Dienst bzw. kopierte Woche an einem Tag einfügen (optional für eine bestimmte Person/Team) */
  const pasteAt = (date: string, emp?: string, team?: string) => {
    const c = readClip();
    if (!clipFits(c) || !c) return toast(`Zuerst ${isDuty ? 'einen Dienst' : 'eine Bereitschaft'} oder eine Woche kopieren (Rechtsklick → Kopieren oder Strg C).`);
    if (c.mode === 'block') return pasteBlockAt(ck(date, emp, team));
    if (c.mode === 'week') {
      const dates = weekDatesOf(date);
      /* Woche einer Person in die Zeile einer anderen Person einfügen → für diese Person */
      const to = c.person && emp && emp !== c.person ? { employee: emp, ...(team ? { team } : {}) } : {};
      return doPaste(
        c.items.filter((it) => it.d < dates.length).map(({ d, ...it }) => ({ ...it, ...to, date: dates[d] })),
        false,
        `Woche eingefügt (KW ${isoWeek(day(dates[0]))})`,
      );
    }
    const { d: _d, ...it } = c.items[0];
    void _d;
    return doPaste([{ ...it, employee: emp || it.employee, team: team || it.team, date }], true, `${it.shift} eingefügt`);
  };
  /** Darf dieser Dienst an diesem Tag stehen? (Feiertag, Teamregel Wochenende, „Mögliche Tage“ der Dienstzeit) */
  const dutyDayOk = (shift: string, teamName: string, dt: string) => {
    if (!isDuty) return true;
    if (isHoliday(dt)) return false;
    const t = data.teams.find((x) => x.name === teamName);
    if ([0, 6].includes(day(dt).getDay()) && !teamSettings(t).weekendDuty) return false;
    return shiftDayOk(data.shiftTypes.find((x) => x.team === teamName && x.name === shift), dt);
  };
  /** Kopierten Dienst an allen Tagen der Woche einfügen */
  const pasteWeekFill = (date: string, emp?: string, team?: string) => {
    const c = readClip();
    if (!clipFits(c) || !c) return toast('Zuerst einen Dienst kopieren.');
    if (c.mode === 'week') return pasteAt(date, emp, team);
    const { d: _d, ...it } = c.items[0];
    void _d;
    const dates = weekDatesOf(date).filter((dt) => dutyDayOk(it.shift, team || it.team, dt));
    if (!dates.length) return toast(`${it.shift} ist in dieser Woche an keinem Tag vorgesehen.`);
    return doPaste(
      dates.map((dt) => ({ ...it, employee: emp || it.employee, team: team || it.team, date: dt })),
      false,
      `${it.shift} für KW ${isoWeek(day(dates[0]))} eingefügt`,
    );
  };
  /** Dienst auf den nächsten Arbeitstag duplizieren */
  const nextWorkday = (date: string) => {
    let x = addDays(day(date), 1);
    for (let i = 0; i < 7 && ((x.getDay() + 6) % 7 >= n || (isDuty && isHoliday(isoDate(x)))); i++) x = addDays(x, 1);
    return isoDate(x);
  };
  const duplicateNext = (a: Entry) => {
    if (!copyable(a)) return toast('Dieser Eintrag lässt sich nicht duplizieren.');
    const it = toItem(a, 0);
    /* nächster Tag, an dem dieser Dienst erlaubt ist */
    let target = nextWorkday(a.date);
    for (let i = 0; i < 14 && !dutyDayOk(a.shift, a.team, target); i++) target = nextWorkday(target);
    void doPaste([{ ...it, date: target }], false, `${a.shift} dupliziert`);
  };
  const repeatRestOfWeek = (a: Entry) => {
    if (!copyable(a)) return;
    const it = toItem(a, 0);
    const dates = weekDatesOf(a.date).filter((dt) => dt > a.date && dutyDayOk(a.shift, a.team, dt));
    if (!dates.length) return toast('Nach diesem Tag gibt es in dieser Woche keine passenden Tage mehr.');
    void doPaste(dates.map((dt) => ({ ...it, date: dt })), false, `${a.shift} für die restliche Woche`);
  };

  /* Rechtsklick-Menü öffnen */
  const openCtx = (e: React.MouseEvent, title: string, items: CtxItem[]) => {
    if (!items.length || window.matchMedia('(pointer: coarse)').matches) return;
    e.preventDefault();
    e.stopPropagation();
    setDlg({ t: 'ctx', x: e.clientX, y: e.clientY, title, items });
  };
  const clipLabel = clipFits(clip) && clip ? clip.label : '';
  const pasteItems = (date: string, emp?: string, team?: string): CtxItem[] => {
    const c = clipFits(clip) ? clip : null;
    if (!canAdd) return [];
    /* Nichts kopiert → kein ausgegrauter Eintrag (wirkt wie kaputt); „Einfügen“ erscheint erst nach dem Kopieren */
    if (!c) return [];
    if (c.mode === 'block') return [{ label: `Einfügen (${c.label})`, icon: 'paste', hint: 'Strg V', run: () => void pasteBlockAt(ck(date, emp, team)) }];
    if (c.mode === 'week') return [{ label: `Woche einfügen${c.person && emp && emp !== c.person ? ' für ' + emp : ''} (${c.label})`, icon: 'paste', hint: 'Strg V', run: () => void pasteAt(date, emp, team) }];
    const who = emp && emp !== c.items[0].employee ? ` für ${emp}` : '';
    return [
      { label: `${isDuty ? 'Dienst' : 'Bereitschaft'} einfügen${who}`, icon: 'paste', hint: 'Strg V', run: () => void pasteAt(date, emp, team) },
      { label: `${isDuty ? 'Dienst' : 'Bereitschaft'} ganze Woche einfügen${who}`, icon: 'week', hint: 'Strg ⇧ V', run: () => void pasteWeekFill(date, emp, team) },
    ];
  };
  const entryCtx = (e: React.MouseEvent, a: Entry) => {
    setSelected(a.id);
    const cp = copyable(a);
    const items: CtxItem[] = [];
    if (cp) items.push({ label: `${isDuty ? 'Dienst' : 'Bereitschaft'} kopieren`, icon: 'copy', hint: 'Strg C', run: () => copyEntry(a) });
    if (cp && canAdd) items.push(...pasteItems(a.date, a.employee, a.team));
    if (cp && movable(a)) {
      items.push({ label: 'Auf nächsten Arbeitstag duplizieren', icon: 'dup', hint: 'Strg D', run: () => duplicateNext(a) });
      items.push({ label: 'Für restliche Woche wiederholen', icon: 'week', run: () => repeatRestOfWeek(a) });
    }
    if (canAdd) items.push({ label: `Woche von ${a.employee.split(' ')[0]} kopieren`, icon: 'copy', hint: 'Strg ⇧ C', run: () => copyWeek(a.date, a.employee), sep: true });
    const rest = menuItems(a).map((m, i): CtxItem => ({ label: m.label, icon: m.icon, danger: m.danger, run: m.run, sep: i === 0, hint: m.danger ? 'Entf' : undefined }));
    openCtx(e, `${a.employee} · ${a.shift}`, [...items, ...rest]);
  };
  const cellCtx = (e: React.MouseEvent, date: string, emp?: string, team?: string) => {
    if ((e.target as HTMLElement).closest('[data-entry-id],.day-notes button')) return;
    const items: CtxItem[] = [];
    /* Neu eintragen steht oben – das ist der häufigste Weg per Rechtsklick */
    if (canAdd && !(isDuty && isHoliday(date))) items.push({ label: `${isDuty ? 'Dienst' : 'Bereitschaft'} eintragen${emp ? ' für ' + emp : ''}`, icon: 'plus', primary: true, run: () => setDlg({ t: 'duty', preset: { date, team, employee: emp } }) });
    const paste = pasteItems(date, emp, team);
    if (paste.length) items.push({ ...paste[0], sep: items.length > 0 }, ...paste.slice(1));
    if (canAdd) items.push({ label: emp ? `Woche von ${emp.split(' ')[0]} kopieren` : 'Ganze Woche kopieren', icon: 'copy', hint: 'Strg ⇧ C', run: () => copyWeek(date, emp), sep: true });
    /* Arbeitsort direkt per Rechtsklick: für sich selbst, Admins für alle, Teamleiter für ihre Teammitglieder */
    if (isDuty && emp && canSetWorkplaceFor(ctx, emp) && ![0, 6].includes(day(date).getDay()) && !isHoliday(date)) {
      const w = data.entries.find((x) => x.kind === 'Arbeitsort' && x.employee === emp && x.date === date);
      items.push({ label: w ? 'Arbeitsort ändern' : 'Arbeitsort hinzufügen', icon: 'home', run: () => setDlg({ t: 'workplace', preset: { from: date, to: date, employee: emp, ...(w ? { type: w.shift as 'Homeoffice' } : {}) } }), sep: true });
    }
    /* Wunsch-frei: für sich selbst (Admins auch für andere) – ab heute */
    {
      const who = emp || user.name;
      if ((who === user.name || user.role === 'Admin') && date >= isoDate(new Date()) && data.staff.some((p) => p.name === who)) {
        const w = wish.get(who + '|' + date);
        items.push({
          label: w ? 'Wunsch-frei entfernen' : who === user.name ? 'Wunsch-frei an diesem Tag' : `Wunsch-frei für ${who.split(' ')[0]}`,
          icon: 'flag',
          sep: true,
          run: async () => {
            await run(setUnavailable({ dates: [date], on: !w, employee: who }));
          },
        });
      }
    }
    if (isDuty) {
      const who = emp || (noteSelfShown ? noteSelf : '');
      if (who ? canNoteFor(ctx, who) : data.staff.some((p) => canNoteFor(ctx, p.name))) items.push({ label: emp ? `Notiz für ${emp}` : 'Notiz hinzufügen', icon: 'chat', run: () => setDlg({ t: 'note', date, forWho: who || undefined }), sep: !canAdd });
      if (teamNoteTeams(ctx).some((t) => tnShown.has(t))) items.push({ label: 'Teamnotiz hinzufügen', icon: 'chat', run: () => setDlg({ t: 'teamNote', date }) });
    }
    openCtx(e, f.fmtWithWeekday(day(date)) + (emp ? ` · ${emp}` : ''), items);
  };

  /* Tastenkürzel: Strg C / Strg V / Strg ⇧ V / Strg ⇧ C / Strg D / Entf */
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest('input,textarea,select,[contenteditable]') || document.querySelector('.modal-backdrop,.cp-layer,.dpk-pop,.ctx-menu')) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      const h = hover.current;
      const entry = data.entries.find((x) => x.id === (h.entryId || selected));
      /* Esc: Kopierten Dienst bzw. kopierte Woche verwerfen (Laufrahmen weg), sonst Markierung aufheben */
      if (e.key === 'Escape' && !mod && readClip()) {
        setClip(null);
        setCopySrc([]);
        toast('Kopieren aufgehoben.');
        return;
      }
      const s0 = selRef.current;
      if (e.key === 'Escape' && !mod && s0) {
        setSel(null);
        if (!selected) return;
      }
      /* Markierung (Excel): Pfeiltasten, Strg C / X / V, Entf */
      if (s0 && !mod && !e.altKey && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault();
        return moveSel(e.key, e.shiftKey);
      }
      if (s0 && mod && !e.altKey && !e.shiftKey && (k === 'c' || k === 'x')) {
        if (window.getSelection()?.toString()) return;
        e.preventDefault();
        return copySel(k === 'x');
      }
      if (s0 && mod && !e.altKey && !e.shiftKey && k === 'v') {
        e.preventDefault();
        return pasteSel();
      }
      if (s0 && !mod && (e.key === 'Delete' || e.key === 'Backspace')) {
        e.preventDefault();
        return deleteSel();
      }
      if (mod && !e.altKey && k === 'c' && !e.shiftKey) {
        if (window.getSelection()?.toString()) return;
        if (!entry) return;
        e.preventDefault();
        copyEntry(entry);
      } else if (mod && !e.altKey && k === 'c' && e.shiftKey) {
        const date = h.date || entry?.date;
        if (!date) return;
        e.preventDefault();
        copyWeek(date, h.emp || entry?.employee);
      } else if (mod && !e.altKey && k === 'v') {
        const date = h.date || entry?.date;
        if (!date || !clipFits(readClip())) return;
        e.preventDefault();
        if (e.shiftKey) void pasteWeekFill(date, h.emp, h.team);
        else void pasteAt(date, h.emp, h.team);
      } else if (mod && !e.altKey && !e.shiftKey && k === 'd') {
        if (!entry) return;
        e.preventDefault();
        duplicateNext(entry);
      } else if (!mod && (e.key === 'Delete' || e.key === 'Backspace') && selected) {
        const a = data.entries.find((x) => x.id === selected);
        if (!a) return;
        e.preventDefault();
        void askDelete(a);
      } else if (e.key === 'Escape' && selected) {
        e.preventDefault();
        setSelected('');
      }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  });
  /* Merkt sich, worauf die Maus zeigt (für Strg V an der richtigen Stelle) */
  const trackHover = (e: React.MouseEvent) => {
    const el = e.target as HTMLElement;
    const card = el.closest<HTMLElement>('[data-entry-id]');
    const cell = el.closest<HTMLElement>('[data-calendar-day]');
    hover.current = { entryId: card?.dataset.entryId, date: cell?.dataset.calendarDay, emp: cell?.dataset.emp, team: cell?.dataset.team };
  };

  /* ---------- Fokusmodus ---------- */
  const [, setFocus] = useState(false);
  useEffect(() => {
    const on = (e: Event) => {
      setFocus(!!(e as CustomEvent<boolean>).detail);
      setFitTick((x) => x + 1);
    };
    window.addEventListener('dp-focus', on);
    return () => window.removeEventListener('dp-focus', on);
  }, []);
  /* F / Esc für den Fokusmodus regelt die Seitenleiste (gilt auf jeder Seite) */

  /* ---------- Bausteine ---------- */
  const holTag = (date: string, cls = '') => {
    const nm = holidayName(date);
    return nm ? (
      <span className={`hol-badge ${cls}`} title={`Gesetzlicher Feiertag: ${nm}${isDuty ? ' – keine Dienste möglich' : ''}`}>
        <Icon name="flag" />
        <span>{nm}</span>
      </span>
    ) : null;
  };
  const holCls = (date: string) => (isHoliday(date) ? ' is-holiday' : '');
  /* ===== Einheitlicher Notizbereich: fester Platz oben im Tag, Text sofort sichtbar =====
     Teamnotizen (für das ganze Team) und persönliche Notizen (je Person) stehen gemeinsam an einer Stelle. */
  /* Persönliche Notizen hängen am Dienst derselben Person (auch wenn der Dienst erst später eingetragen wird).
     Ohne Dienst stehen sie im Notizbereich des Tages; Teamnotizen bleiben immer dort. */
  /* Notiz hängt am Dienst; in Team- und Wochenansicht ohne Dienst am Büro/Homeoffice-Eintrag (sieht dann aus wie ein Dienst) */
  const noteHostOf = (emp: string, date: string) =>
    (byDate[date] || []).find((a) => a.employee === emp && a.kind === (isDuty ? 'Dienstplan' : 'Bereitschaft') && !a.isAbsence) || (isDuty && (view === 'Team' || view === 'Woche') ? (byDate[date] || []).find((a) => a.employee === emp && a.kind === 'Arbeitsort') : undefined);
  const notesOf = (emp: string, date: string) => (byDate[date] || []).filter((a) => a.kind === 'Notiz' && a.employee === emp);
  const cardNotes = (a: Entry, cls = '') => {
    if (!notesOn || onlyConflicts || (a.kind !== 'Dienstplan' && a.kind !== 'Arbeitsort' && a.kind !== 'Bereitschaft') || a.isAbsence || noteHostOf(a.employee, a.date)?.id !== a.id) return null;
    const ns = notesOf(a.employee, a.date);
    if (!ns.length) return null;
    const k = noteKey(a);
    // Nur das Symbol: zeigt, dass eine Notiz eingetragen ist (Text beim Darüberfahren, Klick öffnet sie)
    return (
      <button
        type="button"
        className={`ca-note-ic ${cls}`}
        data-notes-open={k}
        aria-label={`${ns.length === 1 ? 'Notiz' : ns.length + ' Notizen'} von ${a.employee} anzeigen`}
        onClick={(e) => {
          e.stopPropagation();
          setDlg({ t: 'notes', k });
        }}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <Icon name="chat" />
        {ns.length > 1 && <i>{ns.length}</i>}
      </button>
    );
  };
  const notesStrip = (date: string, opt: { emp?: string; team?: boolean; personal?: boolean; cls?: string } = {}) => {
    if (!notesOn || onlyConflicts) return null;
    const tns = opt.team ? data.teamNotes.filter((x) => x.date === date && tnShown.has(x.team)) : [];
    const groups: { emp: string; notes: Entry[] }[] = [];
    if (opt.personal !== false)
      (byDate[date] || [])
        .filter((a) => a.kind === 'Notiz' && (!opt.emp || a.employee === opt.emp) && !noteHostOf(a.employee, date))
        .forEach((a) => {
          const g = groups.find((x) => x.emp === a.employee);
          if (g) g.notes.push(a);
          else groups.push({ emp: a.employee, notes: [a] });
        });
    const canTn = !!opt.team && teamNoteTeams(ctx).some((t) => tnShown.has(t));
    const who = opt.emp || (noteSelfShown ? noteSelf : '');
    const canOwn = opt.personal !== false && day(date).getDay() !== 6 && (who ? canNoteFor(ctx, who) : data.staff.some((p) => canNoteFor(ctx, p.name)));
    if (!tns.length && !groups.length && !canTn && !canOwn) return null;
    const add = (e: React.MouseEvent) => {
      e.stopPropagation();
      if (canTn && canOwn) {
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        setDlg({
          t: 'ctx',
          x: r.left,
          y: r.bottom + 4,
          title: 'Notiz hinzufügen',
          items: [
            { label: 'Teamnotiz (für das ganze Team)', icon: 'users', run: () => setDlg({ t: 'teamNote', date }) },
            { label: who ? `Eigene Notiz${opt.emp ? ' für ' + opt.emp : ''}` : 'Notiz für eine Person', icon: 'chat', run: () => setDlg({ t: 'note', date, forWho: who || undefined }) },
          ],
        });
      } else if (canTn) setDlg({ t: 'teamNote', date });
      else setDlg({ t: 'note', date, forWho: who || undefined });
    };
    const empty = !tns.length && !groups.length;
    return (
      <div className={`day-notes${empty ? ' is-empty' : ''} ${opt.cls || ''}`} onPointerDown={(e) => e.stopPropagation()}>
        {tns.map((x) => (
          <button key={x.id} type="button" className="dn-item dn-team" data-tip={`Teamnotiz · ${x.team}${x.author ? ' · von ' + x.author : ''}`} onClick={(e) => { e.stopPropagation(); setDlg({ t: 'teamNotes', date }); }}>
            <Icon name="users" />
            <span className="dn-text">{x.text}</span>
          </button>
        ))}
        {groups.map((g) => (
          <button key={g.emp} type="button" className="dn-item dn-own" data-notes-open={g.emp + '|' + date} onClick={(e) => { e.stopPropagation(); setDlg({ t: 'notes', k: g.emp + '|' + date }); }}>
            <Icon name="chat" />
            {!opt.emp && <span className="dn-who">{g.emp.split(' ')[0]}:</span>}
            <span className="dn-text">{g.notes.map((n) => n.note).join(' · ')}</span>
          </button>
        ))}
        {(canTn || canOwn) && (
          <button type="button" className="dn-add" data-tip={canTn && canOwn ? 'Teamnotiz oder eigene Notiz hinzufügen' : canTn ? 'Teamnotiz hinzufügen' : 'Notiz hinzufügen'} aria-label="Notiz hinzufügen" onClick={add}>
            {/* in den Team-Zellen ein Sprechblasen-Symbol, damit es nicht wie „Dienst eintragen“ aussieht */}
            <Icon name={opt.cls === 'dn-tm' ? 'chat' : 'plus'} />
            <span>Notiz</span>
          </button>
        )}
      </div>
    );
  };
  const noteSelfShown = (() => {
    const id = data.staff.find((p) => p.name === noteSelf)?.id;
    return !!id && data.teams.some((t) => teamOk(t.name) && t.memberIds.includes(id));
  })();
  const wpHint = (a: Entry, cls = '') => {
    const w = wp.wpFor(a);
    return w ? (
      <span className={`wp-hint ${w.shift === 'Homeoffice' ? 'is-home' : 'is-office'} ${cls}`} title={`Arbeitsort: ${w.shift}`}>
        <Icon name={w.shift === 'Homeoffice' ? 'home' : 'work'} />
        {w.shift}
      </span>
    ) : null;
  };
  /* Arbeitsort nur als Symbol direkt neben dem Namen */
  const wpIcon = (a: Entry) => {
    const w = wp.wpFor(a);
    return w ? (
      <span className={`ca-wp ${w.shift === 'Homeoffice' ? 'is-home' : 'is-office'}`} aria-label={`Arbeitsort: ${w.shift}`}>
        <Icon name={w.shift === 'Homeoffice' ? 'home' : 'work'} />
      </span>
    ) : null;
  };
  /* Teamname im Dienst nur, wenn mehrere Teams angezeigt werden */
  const multiTeam = data.teams.filter((t) => teamOk(t.name)).length > 1;
  const swapPill = (a: Entry) => {
    if (a.kind !== 'Dienstplan' || a.isAbsence) return null;
    const x = swapOpenFor(data.swaps, a.id);
    return x ? (
      <span className="swap-pill" title={`Tausch zwischen ${x.from} und ${x.to} wartet auf Bestätigung`}>
        <Icon name="refresh" />
        Tausch angefragt
      </span>
    ) : null;
  };
  const foot = (small: ReactNode, chip: ReactNode) =>
    chip ? (
      <div className="ca-foot">
        {small}
        {chip}
      </div>
    ) : (
      small
    );

  /* Offene Urlaubsanträge, die ich freigeben darf – je Antrag (zusammenhängender Zeitraum) ein Eintrag */
  const pendingVac = useMemo(() => {
    const mayDecide = (a: Entry) => canDecideVacation(ctx, a.team, a.employee);
    const list = data.entries.filter((a) => a.approval === 'pending' && mayDecide(a)).sort((x, y) => x.employee.localeCompare(y.employee) || x.shift.localeCompare(y.shift) || x.date.localeCompare(y.date));
    const out: { id: string; employee: string; from: string; to: string; shift: string; team: string; n: number }[] = [];
    let last: (typeof out)[number] = { id: '', employee: '', from: '', to: '', shift: '', team: '', n: 0 };
    for (const a of list) {
      if (last.id && last.employee === a.employee && last.shift === a.shift && Math.round((day(a.date).getTime() - day(last.to).getTime()) / 864e5) <= 3) {
        last.to = a.date;
        last.n++;
      } else {
        last = { id: a.id, employee: a.employee, from: a.date, to: a.date, shift: a.shift, team: a.team, n: 1 };
        out.push(last);
      }
    }
    return out.sort((x, y) => x.from.localeCompare(y.from) || x.employee.localeCompare(y.employee));
  }, [data.entries, user, ctx]);
  const spanLabel = (from: string, to: string) => (from === to ? f.fmtShortWd(day(from)) : `${f.fmtShortWd(day(from))} – ${f.fmtShortWd(day(to))}`);
  const menuItems = (a: Entry): MenuItem[] => {
    const w = wp.wpFor(a);
    const items: MenuItem[] = [];
    /* Urlaub zur Freigabe: Teamleitung/Stellvertretung bestätigt oder lehnt ab */
    if (a.approval === 'pending' && canDecideVacation(ctx, a.team, a.employee)) items.push({ label: `${a.shift} freigeben …`, icon: 'check', run: () => setDlg({ t: 'vacation', id: a.id }) });
    if (notesOn && canNoteFor(ctx, a.employee)) items.push({ label: 'Notiz hinzufügen', icon: 'chat', run: () => setDlg({ t: 'note', date: a.date, forWho: a.employee }) });
    if (!a.isAbsence && a.kind !== 'Arbeitsort' && canEditEntry(ctx, a.team, a.employee, areaOf(a)) && (a.kind === 'Bereitschaft') === !isDuty) items.push({ label: 'Bearbeiten', icon: 'edit', run: () => setDlg({ t: 'duty', preset: { edit: a } }) });
    if (canSwapDuty(ctx, a)) items.push({ label: 'Dienst tauschen', icon: 'refresh', run: () => shell.openSwapRequest(a.id) });
    if (w && canSetWorkplaceFor(ctx, w.employee)) {
      /* Bürotag-Sperre: eigener Bürotag kurz vor Dienstbeginn – Ändern/Entfernen nur über das Fenster mit Begründung (Bestätigung durch die Teamleitung) */
      const locked = w.employee === user.name && officeLockEnabled(data, w.employee) && isLockedOffice(data.entries, w);
      const openWp = () => setDlg({ t: 'workplace', preset: { from: w.date, to: w.date, type: w.shift as 'Homeoffice', employee: w.employee } });
      items.push({ label: locked ? 'Arbeitsort ändern (gesperrt – mit Begründung)' : 'Arbeitsort ändern', run: openWp });
      items.push({ label: 'Arbeitsort entfernen', run: () => (locked ? openWp() : askDelete(w)) });
    } else if (!w && isDuty && a.kind === 'Dienstplan' && !a.isAbsence && canSetWorkplaceFor(ctx, a.employee) && ![0, 6].includes(day(a.date).getDay()) && !isHoliday(a.date)) {
      items.push({ label: 'Arbeitsort hinzufügen', icon: 'home', run: () => setDlg({ t: 'workplace', preset: { from: a.date, to: a.date, employee: a.employee } }) });
    }
    if (mayDelete(a)) items.push({ label: 'Löschen', icon: 'trash', danger: true, run: () => askDelete(a) });
    return items;
  };

  /* Notizen ohne eigenen Eintrag am Tag: nur das Notiz-Symbol mit Namen (wie im Dienst), keine eigene Karte */
  const noteStub = (g: NoteGroup, agenda?: boolean) => {
    const k = g.employee + '|' + g.date;
    return (
      <button key={g.id} type="button" className={`note-chip note-solo${agenda ? ' note-agenda' : ''}`} data-notes-open={k} aria-label={`${g.notes.length > 1 ? g.notes.length + ' Notizen' : 'Notiz'} von ${g.employee} anzeigen`} onClick={(e) => { e.stopPropagation(); setDlg({ t: 'notes', k }); }}>
        <Icon name="chat" />
        <span className="note-solo-name">{g.employee}</span>
        {g.notes.length > 1 && <span>{g.notes.length}</span>}
      </button>
    );
  };

  /* Service der Bereitschaftszeit (für Hover-Hinweise) */
  const svcOf = (a: Item) => (a.kind === 'Bereitschaft' ? standbyTimeByName(data.standbyTimes, data.teams, a.shift, a.team)?.service : undefined);
  /* Woche: Bereitschaft desselben Mitarbeiters als farbiges Kürzel direkt im Dienst (keine eigene Zeile) */
  const sbChips = (list?: Entry[]) =>
    list?.map((sb) => {
      const c = colorOf(sb);
      const time = sb.start && sb.end ? tRange(sb) : isVariableStandby(sb) ? 'variabel' : '';
      return (
        <span
          key={sb.id}
          className="ca-code ca-sb-code"
          style={{ '--sb-color': c, '--sb-fg': readableOn(c) } as CSSProperties}
          data-tip={`Bereitschaft: ${sb.shift}${svcOf(sb) ? ' · Service: ' + svcOf(sb) : ''}${time ? ' · ' + time : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            openStandby(sb.id, e.detail);
          }}
        >
          {shiftCode(sb.shift) || '◷'}
        </span>
      );
    });
  /* Teamregel „Anzeige der Dienste“: Kürzel oder kurze Uhrzeit (z. B. „6–14“) */
  const timeLabel = (a: Entry) => a.kind === 'Dienstplan' && !a.isAbsence && !!a.start && !!a.end && teamSettings(data.teams.find((t) => t.name === a.team)).dutyLabel === 'time';
  const codeOf = (a: Entry) => (timeLabel(a) ? compactTime(a.start || '', a.end || '') : shiftCode(a.shift));
  /* Uhrzeit mit Minuten (z. B. „6:30–14:30“): in engen Spalten zweizeilig (Beginn / Ende) */
  const codeView = (code: string) => {
    const m = code.includes(':') ? code.match(/^(.+?)–(.+)$/) : null;
    return m ? (
      <span className="ca-code is-time2">
        <span>{m[1]}</span>
        <span>{m[2]}</span>
      </span>
    ) : (
      <span className="ca-code">{code}</span>
    );
  };
  const dayCard = (a: Item, standby?: Entry[]) => {
    if (a.kind === 'NotizGruppe') return noteStub(a);
    const c = conflicts.has(a.id);
    const rest = restIssues.get(a.id);
    const wf = !a.isAbsence && a.kind !== 'Arbeitsort' ? wish.get(a.employee + '|' + a.date) : undefined;
    const drag = movable(a);
    const code = !a.isAbsence && a.kind !== 'Arbeitsort' ? codeOf(a as Entry) : '';
    return (
      <div
        key={a.id}
        data-entry-id={a.id}
        className={`calendar-assignment ${a.kind === 'Bereitschaft' ? 'standby-assignment ' : ''}${a.isAbsence ? 'absence-assignment ' : ''}${(a as Entry).approval === 'pending' ? 'is-pending ' : ''}${a.kind === 'Arbeitsort' ? 'workplace-assignment ' : ''}${c ? 'conflict ' : ''}${(rest || wf) && !c ? 'rest-warn ' : ''}${selected === a.id ? 'is-selected ' : ''}${a.kind === 'Bereitschaft' && svcOf(a) ? 'has-svc ' : ''}`}
        data-tip={(() => {
          /* Beim Darüberfahren: welcher Dienst (mit Zeit) und Arbeitsort ausgeschrieben */
          const w = a.kind !== 'Arbeitsort' && !a.isAbsence ? wp.wpFor(a as Entry) : null;
          const time = a.start && a.end ? tRange(a as Entry) : isVariableStandby(a as Entry) ? 'variabel' : '';
          const svc = svcOf(a);
          return `${a.employee} · ${a.isAbsence ? 'Abwesenheit: ' : ''}${a.shift}${svc ? ' · Service: ' + svc : ''}${time ? ' · ' + time : ''}${w ? ' · ' + w.shift : ''}${multiTeam ? ' · ' + a.team : ''}${a.note ? ' · ' + a.note : ''}${(a as Entry).approval === 'pending' ? ' · Warten auf Freigabe / Bestätigung' : (a as Entry).approval === 'approved' ? ' · ' + ((a as Entry).approvalNote || 'Bestätigt') : ''}${c ? ' · Konflikt' : ''}${rest ? ' · ' + rest : ''}${wf ? ' · Wunsch-frei' + (wf.note ? ': ' + wf.note : '') : ''}`;
        })()}
        data-tip-card={(() => {
          /* Strukturierter Hinweis beim Darüberfahren: Kopf mit Person + Dienst, darunter Zeilen mit Symbol */
          const w = a.kind !== 'Arbeitsort' && !a.isAbsence ? wp.wpFor(a as Entry) : null;
          const svc = svcOf(a);
          const time = a.start && a.end ? `${tRange(a as Entry)} Uhr` : isVariableStandby(a as Entry) ? 'variabel' : '';
          const rows: [string, string, string][] = [];
          if (svc) rows.push(['build', 'Service', svc]);
          if (time) rows.push(['clock', 'Zeit', time]);
          rows.push(['users', 'Team', a.team]);
          if (w) rows.push([w.shift === 'Homeoffice' ? 'home' : 'work', 'Arbeitsort', w.shift]);
          if (a.kind === 'Arbeitsort') rows.push([a.shift === 'Homeoffice' ? 'home' : 'work', 'Arbeitsort', a.shift]);
          if (a.note) rows.push(['chat', 'Bemerkung', a.note]);
          const flags: [string, string][] = [];
          if ((a as Entry).approval === 'pending') flags.push(['warn', 'Warten auf Freigabe']);
          else if ((a as Entry).approval === 'approved') flags.push(['ok', (a as Entry).approvalNote || 'Bestätigt']);
          if (c) flags.push(['bad', 'Konflikt']);
          if (rest) flags.push(['warn', rest]);
          if (wf) flags.push(['warn', 'Wunsch-frei' + (wf.note ? ': ' + wf.note : '')]);
          return JSON.stringify({
            t: a.employee,
            s: a.kind === 'Arbeitsort' ? 'Arbeitsort' : `${a.isAbsence ? 'Abwesenheit: ' : a.kind === 'Bereitschaft' ? 'Bereitschaft · ' : ''}${a.shift}`,
            c: colorOf(a as Entry),
            r: rows,
            f: flags,
          });
        })()}
        style={shiftVars(a)}
        draggable={drag}
        onDragStart={(e) => {
          e.dataTransfer.setData('text/plain', a.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        tabIndex={0}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('button,a')) return;
          setSelected(a.id);
          if (a.kind === 'Bereitschaft') openStandby(a.id, e.detail);
        }}
        onContextMenu={(e) => entryCtx(e, a)}
      >
        {c && !a.isAbsence && <span className="conflict-indicator">⚠ Konflikt</span>}
        {a.kind === 'Bereitschaft' && isDuty && <span className="standby-indicator">◷ Bereitschaft</span>}
        <b className="ca-emp">
          <span>{a.employee}</span>
        </b>
        {a.kind === 'Bereitschaft' && svcOf(a) && (
          <span className="ca-svc">
            <Icon name="build" />
            <span>{svcOf(a)}</span>
          </span>
        )}
        {a.kind === 'Arbeitsort' ? (
          /* Nur Arbeitsort (kein Dienst): gleich wie beim Dienst – Symbol neben dem Namen */
          <span className={`ca-wp ${a.shift === 'Homeoffice' ? 'is-home' : 'is-office'}`} aria-label={`Arbeitsort: ${a.shift}`}>
            <Icon name={a.shift === 'Homeoffice' ? 'home' : 'work'} />
          </span>
        ) : (isDuty || a.kind === 'Bereitschaft') && !a.isAbsence && ((a.start && a.end) || isVariableStandby(a)) ? (
          /* Nur das Kürzel – Dienstname und Dienstzeit beim Darüberfahren */
          <span className="ca-shift ca-shift-row ca-code-only">
            {code ? codeView(code) : <span className="ca-shift-name">{a.shift}</span>}
            {/* Team-Ansicht: ausgeschriebener Dienst, wenn der Eintrag breit genug ist */}
            {code && <span className="ca-full">{timeLabel(a as Entry) ? tRange(a as Entry) : a.shift}</span>}
            {sbChips(standby)}
          </span>
        ) : (
          <>
            <span className="ca-shift">
              {code && codeView(code)}
              {(a as Entry).approval === 'pending' ? (
                <>
                  <span className="pend-long">{a.shift}?</span>
                  <span className="pend-short">{String(a.shift).charAt(0).toUpperCase()}?</span>
                </>
              ) : (
                <>
                  {a.isAbsence ? 'Abwesenheit: ' : ''}
                  {/* Name = Uhrzeit und schon als Kürzel sichtbar → nicht doppelt */}
                  {code && code.includes(':') && /^\s*\d{1,2}[:.]?\d{0,2}\s*[-–]/.test(String(a.shift)) ? null : a.shift}
                </>
              )}
            </span>
            {a.start && a.end ? <span className="ca-time">{tRange(a)}</span> : isVariableStandby(a) ? <span className="ca-time">variabel</span> : null}
          </>
        )}
        {wpIcon(a)}
        {swapPill(a)}
        {a.note && (
          <div className="absence-note">
            <span className="absence-note-label">Bemerkung</span>
            <span>{a.note}</span>
          </div>
        )}
        {multiTeam && foot(<small>{a.team}</small>, null)}
        {cardNotes(a)}
        <EntryMenu
          items={[
            ...(standby?.length ? [...menuItems(a), ...standby.flatMap((sb) => menuItems(sb).map((m) => ({ ...m, label: `Bereitschaft: ${m.label}` })))] : menuItems(a)),
            /* Team-Ansicht: Büro/Homeoffice ohne Dienst verhält sich wie ein Dienst – Dienst direkt hier anlegen */
            ...(view === 'Team' && isDuty && canAdd && a.kind === 'Arbeitsort' && !isHoliday(a.date) ? [{ label: 'Dienst anlegen', icon: 'plus', run: () => setDlg({ t: 'duty', preset: { date: a.date, team: a.team, employee: a.employee } }) }] : []),
          ]}
        />
      </div>
    );
  };

  /* Handy-Listen: Notiztext direkt im Dienst lesbar (nicht nur das Symbol); Tippen öffnet die Notizen */
  const agendaNoteText = (a: Entry) => {
    if (!notesOn || onlyConflicts || (a.kind !== 'Dienstplan' && a.kind !== 'Arbeitsort' && a.kind !== 'Bereitschaft') || a.isAbsence || noteHostOf(a.employee, a.date)?.id !== a.id) return null;
    const ns = notesOf(a.employee, a.date);
    if (!ns.length) return null;
    return (
      <button
        type="button"
        className="ma-notes"
        onClick={(e) => {
          e.stopPropagation();
          setDlg({ t: 'notes', k: noteKey(a) });
        }}
      >
        {ns.map((n) => (
          <span key={n.id} className="ma-note">
            <Icon name="chat" />
            <span>{n.note}</span>
          </span>
        ))}
      </button>
    );
  };
  const agendaCard = (a: Item) => {
    if (a.kind === 'NotizGruppe') return noteStub(a, true);
    return (
      <div
        key={a.id}
        className={`mobile-agenda-card ${a.kind === 'Bereitschaft' ? 'standby-assignment' : ''} ${a.isAbsence ? 'absence-assignment' : ''} ${conflicts.has(a.id) ? 'conflict' : ''}`}
        style={shiftVars(a)}
        onClick={a.kind === 'Bereitschaft' ? (ev) => openStandby(a.id, ev.detail) : undefined}
      >
        <div className={`mobile-agenda-time${a.kind === 'Arbeitsort' ? ' is-wp' : ''}`}>
          {a.kind === 'Arbeitsort' ? (
            <Icon name={a.shift === 'Homeoffice' ? 'home' : 'work'} />
          ) : (
            <>
              {a.start || (isVariableStandby(a) ? 'Var.' : '—')}
              <small>{a.end || ''}</small>
            </>
          )}
        </div>
        <div className="mobile-agenda-content">
          {a.kind === 'Bereitschaft' && isDuty && <span className="standby-indicator">◷ Bereitschaft</span>}
          <b>
            {!a.isAbsence && a.kind !== 'Arbeitsort' && <span className="ca-code">{codeOf(a)}</span>}
            {a.shift}
            {(a as Entry).approval === 'pending' ? '? · wartet auf Freigabe' : ''}
          </b>
          <span>
            {cardNotes(a, 'ca-note-agenda')}
            {a.employee}
          </span>
          {wpHint(a)}
          {agendaNoteText(a)}
          {swapPill(a)}
          {multiTeam && foot(<small>{a.team}</small>, null)}
        </div>
        <EntryMenu items={menuItems(a)} />
      </div>
    );
  };

  /* Geburtstage im Team (nur Dienstplan). Der Server liefert Geburtstage ohnehin nur für Mitglieder der eigenen Teams. */
  const bdayPeople = (date: string) => {
    if (!isDuty) return [];
    const md = date.slice(5);
    return data.staff.filter(
      (p) => p.birthday === md && (member === 'Alle Mitarbeiter' || p.name === member) && data.teams.some((t) => t.memberIds.includes(p.id) && teamOk(t.name)),
    );
  };
  const bdays = (date: string) =>
    bdayPeople(date).map((p) => (
      <div key={'bd' + p.id} className="bday-chip" title={`${p.name} hat heute Geburtstag`}>
        <span aria-hidden="true">🎂</span>
        <span>{p.name}</span>
      </div>
    ));

  /* Kompakte Geburtstags-Markierung neben der Tageszahl (Woche/Monat) – teilt sich die Zeile mit einem Feiertag */
  /* Mindestbesetzung: Warnung bei Unterbesetzung (nur Dienstplan) */
  const minTeams = isDuty ? data.teams.filter((t) => teamOk(t.name) && hasMinStaff(t)) : [];
  const underOn = (date: string) => (minTeams.length ? understaffed(data.entries, minTeams, data.staff, [date]) : []);
  const underText = (date: string) =>
    underOn(date)
      .map((x) => `${x.team.name}: ${x.have} von mind. ${x.need}`)
      .join(' · ');
  const underMark = (date: string, cls = '') => {
    const u = underOn(date);
    if (!u.length) return null;
    const txt = `Unterbesetzt – ${underText(date)}`;
    return (
      <span className={`under-mark ${cls}`} title={txt} aria-label={txt}>
        <Icon name="alert" />
        <span className="under-mark-txt">{u.length === 1 ? `${u[0].have}/${u[0].need}` : `${u.length} Teams`}</span>
      </span>
    );
  };
  const underBanner = (date: string) =>
    underOn(date).length ? (
      <div className="under-banner">
        <Icon name="alert" />
        <span>
          <b>Unterbesetzt:</b> {underText(date)}
        </span>
      </div>
    ) : null;
  const bdayMark = (date: string, cls = '') => {
    const ppl = bdayPeople(date);
    if (!ppl.length) return null;
    const names = ppl.map((p) => p.name).join(', ');
    const short = ppl.length === 1 ? ppl[0].name.split(' ')[0] : `${ppl.length} Geburtstage`;
    return (
      <span className={`bday-mark ${cls}`} title={`Geburtstag: ${names}`} aria-label={`Geburtstag: ${names}`}>
        <span aria-hidden="true">🎂</span>
        <span className="bday-mark-txt">{short}</span>
      </span>
    );
  };

  const dayStack = (date: string) => {
    let all = dayEntries(date);
    /* Woche: Bereitschaft wandert als Kürzel in den Dienst desselben Mitarbeiters */
    const merged = new Map<string, Entry[]>();
    if ((view === 'Woche' || view === 'Monat') && isDuty) {
      const hostOf = (sb: Item) => all.find((x) => x.kind === 'Dienstplan' && !(x as Entry).isAbsence && x.employee === sb.employee && x.team === sb.team && ((x.start && x.end) || isVariableStandby(x as Entry)));
      const moved = new Set<string>();
      all.forEach((sb) => {
        if (sb.kind !== 'Bereitschaft') return;
        const h = hostOf(sb);
        if (!h) return;
        merged.set(h.id, [...(merged.get(h.id) || []), sb as Entry]);
        moved.add(sb.id);
      });
      all = all.filter((a) => !moved.has(a.id));
    }
    const card = (a: Item) => dayCard(a, merged.get(a.id));
    if ((view === 'Monat' || view === 'Woche') && prefs.expandedMonthView) return all.map((a) => card(a));
    // Reihenfolge immer wie eingestellt (Reihenfolge der Mitarbeiter) – Dienste mit Notiz werden nicht nach oben gezogen
    const entries = all;
    const shown = entries.slice(0, limit),
      remaining = entries.length - shown.length;
    return (
      <>
        {shown.map((a) => card(a))}
        {remaining > 0 && (
          <button type="button" className="calendar-more" aria-label={`${remaining} weitere Einträge am ${date} anzeigen`} onClick={(e) => { e.stopPropagation(); setDlg({ t: 'day', date }); }}>
            +{remaining} weitere
          </button>
        )}
      </>
    );
  };

  /* Drop-Ziel (Drag & Drop) */
  const [dropOn, setDropOn] = useState('');
  const dropProps = (date: string, emp?: string) => ({
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault();
      setDropOn(date + '|' + (emp || ''));
    },
    onDragLeave: () => setDropOn(''),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      setDropOn('');
      const id = e.dataTransfer.getData('text/plain');
      if (id) void doMove(id, date, emp);
    },
  });
  const dropCls = (date: string, emp?: string) => (dropOn === date + '|' + (emp || '') ? ' drop-target' : '');

  /* Arbeitsort-Zeitraum per Ziehen über mehrere Tage markieren (Woche/Monat, Dienstplan) */
  const [range, setRange] = useState<{ a: string; b: string; emp?: string; team?: string } | null>(null);
  /* ===== Markierung wie in Excel: Klick = Zelle, Shift+Klick = Bereich, Strg+Klick = einzelne Zellen dazu,
     Pfeiltasten bewegen, Strg C/X/V kopieren/ausschneiden/einfügen, Entf löscht, Esc hebt auf ===== */
  const [sel, setSel] = useState<{ cells: string[]; anchor: string; focus: string } | null>(null);
  const selRef = useRef(sel);
  selRef.current = sel;
  const [copySrc, setCopySrc] = useState<string[]>([]);
  const ctrlUsedRef = useRef(false);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || e.pointerType === 'touch') return;
      const t = e.target as HTMLElement;
      if (t.closest('.ctx-menu,.modal-backdrop,.cp-layer,.dpk-pop,.toast,.toasts')) return;
      const cell = t.closest<HTMLElement>('[data-calendar-day]');
      if (!cell || !cell.matches(GRID_CELL)) {
        if (selRef.current && !t.closest('.calendar-toolbar,.clip-bar,.top-tools,.topbar')) setSel(null);
        return;
      }
      if (t.closest('.day-notes,details,a,input,select')) return;
      /* Woche/Monat: Klick auf einen Dienst wählt den Dienst, nicht den ganzen Tag */
      if (t.closest('[data-entry-id]') && !cell.dataset.emp) {
        if (!e.shiftKey && !(e.ctrlKey || e.metaKey)) setSel(null);
        return;
      }
      const k = cellKeyOf(cell);
      const cur = selRef.current;
      if (e.ctrlKey || e.metaKey) {
        const cells = cur?.cells.includes(k) ? cur.cells.filter((x) => x !== k) : [...(cur?.cells || []), k];
        setSel(cells.length ? { cells, anchor: k, focus: k } : null);
        return;
      }
      if (e.shiftKey && cur) {
        e.preventDefault();
        setSel({ cells: rectCells(readGrid(), cur.anchor, k), anchor: cur.anchor, focus: k });
        return;
      }
      setSel({ cells: [k], anchor: k, focus: k });
    };
    document.addEventListener('pointerdown', down);
    return () => document.removeEventListener('pointerdown', down);
  }, []);
  /* Einträge in einer markierten Zelle */
  const entriesInCell = (k: string, filter: (a: Entry) => boolean) => {
    const { emp, team, date } = parseCk(k);
    return visible.filter((a) => a.date === date && filter(a) && (!emp || (a.employee === emp && (!team || a.team === team))));
  };
  const copySel = (cut: boolean) => {
    const s0 = selRef.current;
    if (!s0) return;
    const g = readGrid();
    const pos = s0.cells.map((k) => ({ k, ...posOf(g, k), date: parseCk(k).date }));
    const minR = Math.min(...pos.map((p) => p.r));
    const minDate = pos.map((p) => p.date).sort()[0];
    const hasRows = gridHasRows(g);
    const items: ClipItem[] = [];
    const ids: string[] = [];
    for (const p of pos)
      for (const a of entriesInCell(p.k, copyable)) {
        items.push({ ...toItem(a, daysBetween(minDate, a.date)), ...(hasRows ? { r: p.r - minR } : {}) });
        if (cut && movable(a)) ids.push(a.id);
      }
    if (!items.length) return toast(`In der Markierung gibt es keine ${isDuty ? 'Dienste' : 'Bereitschaften'}.`);
    const what = `${items.length} ${items.length === 1 ? (isDuty ? 'Dienst' : 'Bereitschaft') : isDuty ? 'Dienste' : 'Bereitschaften'}`;
    setClip({ mode: 'block', area, rows: hasRows, items, label: what, ...(cut ? { cut: ids } : {}) });
    setCopySrc(s0.cells);
    toast(`${what} ${cut ? 'ausgeschnitten' : 'kopiert'} – Zelle markieren und Strg V drücken. Esc bricht ab.`);
  };
  /** Kopierten Block einfügen: oberste/linke Zelle = Ziel (wie in Excel) */
  const pasteBlockAt = async (target: string, fillCells?: string[]) => {
    const c = readClip();
    if (!c || !clipFits(c)) return toast('Zuerst etwas kopieren (Strg C).');
    const g = readGrid();
    const tgt = parseCk(target);
    const tr = posOf(g, target).r;
    const targetRows = gridHasRows(g);
    const persons = [...new Set(c.items.map((it) => it.employee + '|' + it.team))];
    let items: PasteItem[];
    if (c.mode === 'block') {
      items = c.items
        .map(({ d, r, ...it }) => {
          let employee = it.employee,
            team = it.team;
          if (targetRows) {
            const rk = c.rows && r !== undefined ? g.rows[tr + r] : persons.length === 1 ? g.rows[tr] : undefined;
            if (c.rows && r !== undefined && !rk) return null;
            if (rk) [employee, team] = rk.split('|');
          }
          return { ...it, employee, team: team || it.team, date: isoDate(addDays(day(tgt.date), d)) };
        })
        .filter((x): x is PasteItem => !!x);
    } else {
      /* einzelner Dienst: in jede markierte Zelle (Excel: eine Zelle in einen Bereich einfügen füllt ihn) */
      const { d: _d, r: _r, ...it } = c.items[0];
      void _d;
      void _r;
      items = (fillCells?.length ? fillCells : [target]).map((k) => {
        const p = parseCk(k);
        return { ...it, employee: p.emp || it.employee, team: p.team || it.team, date: p.date };
      });
    }
    items = items.filter((it) => dutyDayOk(it.shift, it.team, it.date));
    if (!items.length) return toast('An dieser Stelle passt nichts davon (Wochenende, Feiertag oder nicht vorgesehene Tage).');
    const res = await doPaste(items, true, c.cut?.length ? 'Verschoben' : 'Eingefügt', c.cut);
    if (res?.ok && c.cut?.length) {
      setClip(null);
      setCopySrc([]);
    }
  };
  const pasteSel = () => {
    const s0 = selRef.current;
    if (!s0) return;
    const c = readClip();
    if (!c || !clipFits(c)) return toast('Zuerst etwas kopieren (Strg C).');
    const g = readGrid();
    /* Ziel = obere linke Zelle der Markierung */
    const tl = [...s0.cells].sort((a, b) => posOf(g, a).r - posOf(g, b).r || parseCk(a).date.localeCompare(parseCk(b).date))[0];
    if (c.mode === 'week') {
      const p = parseCk(tl);
      return void pasteAt(p.date, p.emp, p.team);
    }
    void pasteBlockAt(tl, c.mode === 'entry' ? s0.cells : undefined);
  };
  const deleteSel = () => {
    const s0 = selRef.current;
    if (!s0) return;
    const list = s0.cells.flatMap((k) => entriesInCell(k, (a) => copyable(a) && mayDelete(a)));
    if (!list.length) return;
    if (list.length === 1) return void askDelete(list[0]);
    void run(deleteEntries(list.map((a) => a.id)), { undo: `${list.length} Einträge gelöscht`, undoHint: true });
  };
  const moveSel = (key: string, extend: boolean) => {
    const s0 = selRef.current;
    if (!s0) return;
    const g = readGrid();
    const p = posOf(g, s0.focus);
    const single = !gridHasRows(g);
    let { r, c } = p;
    if (key === 'ArrowLeft') c--;
    if (key === 'ArrowRight') c++;
    const vStep = view === 'Monat' ? n : 0;
    if (key === 'ArrowUp') {
      if (single) c -= vStep;
      else r--;
    }
    if (key === 'ArrowDown') {
      if (single) c += vStep;
      else r++;
    }
    r = Math.max(0, Math.min(g.rows.length - 1, r));
    c = Math.max(0, Math.min(g.cols.length - 1, c));
    const k = `${g.rows[r]}|${g.cols[c]}`;
    if (!g.keys.has(k)) return;
    setSel(extend ? { cells: rectCells(g, s0.anchor, k), anchor: s0.anchor, focus: k } : { cells: [k], anchor: k, focus: k });
    document.querySelector(`[data-calendar-day="${g.cols[c]}"]${parseCk(k).emp ? `[data-emp="${CSS.escape(parseCk(k).emp!)}"]` : ''}`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  /* mit Strg einzeln markierte Tage */
  const [pick, setPick] = useState<{ emp?: string; team?: string; dates: string[] } | null>(null);
  const dayPickRef = useRef(pick);
  dayPickRef.current = pick;
  /* Strg-Markierung eigener Stil (hell: schwarz, dunkel: weiß) */
  useEffect(() => {
    document.body.classList.toggle('dp-picking', !!pick?.dates.length);
  }, [pick]);
  useEffect(() => {
    if (!range) return;
    const up = () => {
      const [from, to] = range.a < range.b ? [range.a, range.b] : [range.b, range.a];
      setRange(null);
      document.body.classList.remove('dp-range-dragging');
      if (from !== to) {
        setSel(null);
        setDlg({ t: 'range', from, to, emp: range.emp, team: range.team });
      }
    };
    document.addEventListener('pointerup', up);
    return () => document.removeEventListener('pointerup', up);
  }, [range]);
  const rangeProps = (date: string, emp?: string, team?: string) =>
    isDuty && (view === 'Woche' || view === 'Monat' || view === 'Team')
      ? {
          onPointerDown: (e: React.PointerEvent) => {
            if (e.button !== 0 || e.pointerType === 'touch') return;
            /* Strg/⌘ + Klick: einzelne Tage (auch nicht aufeinanderfolgende) markieren – Fenster öffnet erst beim Loslassen von Strg */
            if ((e.ctrlKey || e.metaKey) && !(e.target as HTMLElement).closest('details,a,input,select')) {
              e.preventDefault();
              setPick((p) => {
                if (!p || p.emp !== emp) return { emp, team, dates: [date] };
                return { ...p, dates: p.dates.includes(date) ? p.dates.filter((d) => d !== date) : [...p.dates, date] };
              });
              return;
            }
            if ((e.target as HTMLElement).closest('button:not(.tm-add),details,a,input,select,[draggable="true"]')) return;
            /* Shift+Klick erweitert die Markierung (wie in Excel) */
            if (e.shiftKey) return;
            e.preventDefault();
            document.body.classList.add('dp-range-dragging');
            setRange({ a: date, b: date, emp, team });
          },
          /* Mac: Strg+Klick öffnet sonst das Kontextmenü – beim Auswählen unterdrücken */
          onContextMenuCapture: (e: React.MouseEvent) => {
            if (e.ctrlKey || e.metaKey) {
              e.preventDefault();
              e.stopPropagation();
            }
          },
          /* in der Team-Ansicht bleibt die Auswahl in der Zeile der Person */
          onPointerEnter: () => range && range.emp === emp && setRange({ ...range, b: date }),
        }
      : {};
  /* Strg (bzw. ⌘) gedrückt: „+“-Felder ausblenden, damit man Tage auswählen kann */
  useEffect(() => {
    const b = document.body;
    const on = (e: KeyboardEvent) => {
      const held = e.ctrlKey || e.metaKey;
      b.classList.toggle('dp-ctrl', held);
      /* Strg + Taste (z. B. C, X, V) → kein Eintrag-Fenster beim Loslassen */
      if (held && e.type === 'keydown' && e.key !== 'Control' && e.key !== 'Meta') ctrlUsedRef.current = true;
      if (e.key === 'Escape' && dayPickRef.current) {
        dayPickRef.current = null;
        setPick(null);
      }
      /* Strg losgelassen: Fenster für die markierten Tage öffnen */
      if (!held && e.type === 'keyup') {
        const used = ctrlUsedRef.current;
        ctrlUsedRef.current = false;
        if (dayPickRef.current?.dates.length) {
          const p = dayPickRef.current;
          const ds = [...p.dates].sort();
          setPick(null);
          if (!used) {
            setSel(null);
            setDlg({ t: 'range', from: ds[0], to: ds[ds.length - 1], emp: p.emp, team: p.team, only: ds });
          }
        }
      }
    };
    const off = () => {
      b.classList.remove('dp-ctrl');
      setPick(null);
    };
    window.addEventListener('keydown', on);
    window.addEventListener('keyup', on);
    window.addEventListener('blur', off);
    return () => {
      window.removeEventListener('keydown', on);
      window.removeEventListener('keyup', on);
      window.removeEventListener('blur', off);
      off();
    };
  }, []);
  const cellCls = (date: string, emp?: string, team?: string) => {
    const k = ck(date, emp, team);
    return `${sel && !range && sel.cells.includes(k) ? ' cell-selected' : ''}${copySrc.includes(k) ? ' cell-copied' : ''}${emp && wish.has(emp + '|' + date) ? ' is-wish' : ''}`;
  };
  const inRange = (date: string, emp?: string) => (!!pick && pick.emp === emp && pick.dates.includes(date)) || !!range && range.emp === emp && date >= (range.a < range.b ? range.a : range.b) && date <= (range.a < range.b ? range.b : range.a);

  /* ---------- Ansichten ---------- */
  const ws = weekStart(cur),
    we = addDays(ws, n - 1);
  const first = new Date(cur.getFullYear(), cur.getMonth(), 1),
    last = new Date(cur.getFullYear(), cur.getMonth() + 1, 0);
  const shownTeams = data.teams.filter((t) => teamOk(t.name));
  const mobileDate = st?.mobileDate || '';
  const selectDay = (date: string, focusEmp?: string) => set({ mobileDate: date, date, ...(focusEmp !== undefined ? {} : {}) });
  const W = f.weekdays;
  const [nowMin, setNowMin] = useState(-1);
  useEffect(() => {
    const tick = () => {
      const d = new Date();
      setNowMin(d.getHours() * 60 + d.getMinutes());
    };
    tick();
    const t = window.setInterval(tick, 60000);
    return () => window.clearInterval(t);
  }, []);
  const entryCount = (k: number) => (k === 0 ? 'Keine Einträge' : k === 1 ? '1 Eintrag' : k + ' Einträge');
  /* Handy: Datumsleisten/Monat endlos wischen (SwipePager) – gleiche Tageszeile, verschoben um Tage */
  const shiftIso = (iso: string, days: number) => isoDate(addDays(day(iso), days));
  const dateStrip = (start: Date, sel: string, onPick: (d: string) => void) => (
    <div className="mobile-date-strip cal-cols" style={{ '--cols': n } as CSSProperties}>
      {Array.from({ length: n }, (_, i) => isoDate(addDays(start, i))).map((d, i) => (
        <button key={d} type="button" className={`mobile-date-button ${d === sel ? 'selected' : ''} ${d === today ? 'is-today' : ''}${holCls(d)}`} onClick={() => onPick(d)}>
          <small>{W[i]}</small>
          <b>{day(d).getDate()}</b>
          {dayEntries(d).length ? <i /> : null}
        </button>
      ))}
    </div>
  );
  /* Tagesinhalt (Kopf, Notizen, Feiertag, Geburtstage, Unterbesetzung, Liste) – auch für die Nachbartage beim Wischen */
  const dayPanel = (date: string, empty = 'Keine Einträge für diesen Tag.') => {
    const list = dayEntries(date);
    return (
      <>
        <div className="mobile-day-head">
          <div className="mobile-agenda-heading">
            <b>{f.fmtWithWeekday(day(date))}</b>
            <span>{entryCount(list.length)}</span>
          </div>
          {notesStrip(date, { team: true, cls: 'dn-mobile' })}
        </div>
        {holTag(date, 'hol-mobile')}
        {bdays(date)}
        {underBanner(date)}
        <div className="mobile-agenda-list">{list.length ? list.map((a) => agendaCard(a)) : <div className="mobile-agenda-empty">{empty}</div>}</div>
      </>
    );
  };
  let body: ReactNode = null;
  /* Tagesansicht am PC: Zeitleiste mit Jetzt-Markierung und Status („noch 50 Min.“ / „ab 14:00“ / „beendet“) */
  const toMin = (t?: string) => {
    if (!t) return 0;
    const [h, m] = t.split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  };
  const fmtLeft = (min: number) => (min < 60 ? `${min} Min.` : `${Math.floor(min / 60)} Std.${min % 60 ? ' ' + String(min % 60).padStart(2, '0') : ''}`);
  /* ===== Bereitschaft – Tagesansicht am PC: „Wer hat jetzt Bereitschaft?“
     Pro Team genau eine Zeile mit der Person, die gerade Bereitschaft hat (sonst die nächste bzw. letzte des Tages),
     Telefon, Zeit, 24-Stunden-Leiste mit Jetzt-Linie, Status und wer danach dran ist. Alle Teams mit Bereitschaft automatisch. ===== */
  const sbDesk = (date: string) => {
    const isToday = date === today && nowMin >= 0;
    const prev = shiftIso(date, -1),
      next = shiftIso(date, 1);
    const sbOf = (d: string, team: string) => data.entries.filter((a) => a.kind === 'Bereitschaft' && a.date === d && a.team === team);
    /* Zeitspanne bezogen auf den angezeigten Tag (Minuten 0–1440; über Mitternacht reicht sie bis 24 Uhr bzw. kommt vom Vortag) */
    type Slot = { e: Entry; s: number; t: number; carry?: boolean };
    const slotsOf = (team: string): Slot[] => {
      const out: Slot[] = [];
      sbOf(prev, team).forEach((e) => {
        if (e.start && e.end && toMin(e.end) <= toMin(e.start) && toMin(e.end) > 0) out.push({ e, s: 0, t: toMin(e.end), carry: true });
      });
      sbOf(date, team).forEach((e) => {
        if (!e.start || !e.end) out.push({ e, s: 0, t: 1440 });
        else {
          const st = toMin(e.start);
          let en = toMin(e.end);
          if (en <= st) en = 1440;
          out.push({ e, s: st, t: en });
        }
      });
      return out.sort((x, y) => x.s - y.s);
    };
    const needsSb = (team: string) => data.standbyTimes.some((st) => standbyTimeForTeam(st, team, data.teams) && standbyDayOk(st, date));
    const teams = data.teams.filter((t) => needsSb(t.name) || data.entries.some((a) => a.kind === 'Bereitschaft' && a.team === t.name && (a.date === date || a.date === prev)));
    const mayAdd = (team: string) => entryTeams(ctx, 'Bereitschaft').some((t) => t.name === team);
    const rows = teams.map((t) => {
      const slots = slotsOf(t.name);
      let cur: Slot | undefined, after: Slot | Entry | undefined;
      if (isToday) {
        cur = slots.find((x) => nowMin >= x.s && nowMin < x.t) || slots.find((x) => x.s > nowMin) || slots[slots.length - 1];
      } else cur = slots.find((x) => !x.carry) || slots[0];
      if (cur) {
        const i = slots.indexOf(cur);
        after = slots.slice(i + 1).find((x) => x.e.employee !== cur!.e.employee || x.s >= cur!.t) || sbOf(next, t.name).sort((a, b) => (a.start || '').localeCompare(b.start || ''))[0];
      }
      return { t, cur, after };
    });
    const staffedNow = rows.filter((r) => r.cur && (!isToday || (nowMin >= r.cur.s && nowMin < r.cur.t))).length;
    const pct = (m: number) => (Math.min(Math.max(m, 0), 1440) / 1440) * 100;
    const nowHHMM = `${String(Math.floor(Math.max(nowMin, 0) / 60)).padStart(2, '0')}:${String(Math.max(nowMin, 0) % 60).padStart(2, '0')}`;
    const statusOf = (x: Slot) => {
      if (isVariableStandby(x.e)) return <span className="dd-st is-dur">variabel</span>;
      if (!isToday) return <span className="dd-st is-dur">{fmtLeft(x.t - x.s)}</span>;
      if (nowMin < x.s) return <span className="dd-st is-soon">ab {x.e.start}</span>;
      if (nowMin < x.t) return <span className="dd-st is-on">noch {fmtLeft(x.t - nowMin)}</span>;
      return <span className="dd-st is-done">beendet</span>;
    };
    const afterText = (a: Slot | Entry | undefined) => {
      if (!a) return <span className="muted">–</span>;
      const e = 'e' in a ? a.e : a;
      const nextDay = e.date !== date && !('e' in a && a.carry);
      return (
        <span>
          {e.start ? `${nextDay ? 'morgen ' : ''}ab ${e.start} ` : nextDay ? 'morgen ' : ''}
          <b>{e.employee}</b>
        </span>
      );
    };
    return (
      <div className="sbd">
        <div className="dd-head">
          <b>{isToday ? 'Wer hat jetzt Bereitschaft?' : `Bereitschaft am ${f.fmtWithWeekday(day(date))}`}</b>
          {isToday && <span className="muted sbd-stand">Stand {nowHHMM}</span>}
          {rows.length > 0 && <span className={`dd-cov ${staffedNow >= rows.length ? 'ok' : 'low'}`}>{staffedNow} von {rows.length} Teams {isToday ? 'besetzt' : 'eingeteilt'}</span>}
        </div>
        {holTag(date, 'hol-day')}
        {rows.length ? (
          <div className="sbd-list">
            <div className="sbd-row sbd-axis">
              <span>Team</span>
              <span>Bereitschaft</span>
              <span>Zeit</span>
              <span className="dd-ticks sbd-ticks">
                {[0, 6, 12, 18, 24].map((h) => (
                  <span key={h} style={{ left: (h / 24) * 100 + '%' }}>
                    {String(h).padStart(2, '0')}
                  </span>
                ))}
              </span>
              <span>Status</span>
              <span>Danach</span>
              <span />
            </div>
            {rows.map(({ t, cur, after }) => {
              const color = teamColor(t);
              if (!cur)
                return (
                  <div key={t.id} className="sbd-row is-gap">
                    <span className="sbd-team">
                      <i style={{ background: color }} />
                      {t.name}
                    </span>
                    <span className="sbd-who">
                      <b>Niemand eingeteilt</b>
                      <small>{isToday ? 'heute' : 'an diesem Tag'} keine Bereitschaft eingetragen</small>
                    </span>
                    <span className="muted">–</span>
                    <span className="dd-tl sbd-tl is-gap">{isToday && <i className="dd-now" style={{ left: pct(nowMin) + '%' }} />}</span>
                    <span className="dd-st is-gap">Nicht eingeteilt</span>
                    <span>
                      {/* „Jetzt einteilen“ nur für Personen, die für dieses Team Bereitschaften eintragen dürfen */}
                      {mayAdd(t.name) && (
                        <button type="button" className="sbd-add" onClick={() => setDlg({ t: 'duty', preset: { date, team: t.name } })}>
                          <Icon name="plus" />
                          Jetzt einteilen
                        </button>
                      )}
                    </span>
                    <span />
                  </div>
                );
              const e = cur.e;
              const svc = standbyTimeByName(data.standbyTimes, data.teams, e.shift, t.name)?.service;
              const p = data.staff.find((x) => x.name === e.employee);
              const tel = p?.phone || p?.teamsPhone || '';
              return (
                <div key={t.id} data-entry-id={e.id} className={`sbd-row is-click${selected === e.id ? ' is-selected' : ''}`}
                  style={shiftVars(e)}
                  role="button"
                  tabIndex={0}
                  aria-label={`${e.employee} kontaktieren`}
                  /* Klick auf die Person öffnet „Bereitschaft kontaktieren“ (Teams-Anruf oder Bereitschaftsnummer) */
                  onClick={(ev) => {
                    if ((ev.target as HTMLElement).closest('a,button,details,.duty-actions')) return;
                    setSelected(e.id);
                    openStandby(e.id, ev.detail);
                  }}
                  onKeyDown={(ev) => {
                    if (ev.key === 'Enter' && ev.target === ev.currentTarget) setDlg({ t: 'contact', id: e.id });
                  }}
                  onContextMenu={(ev) => entryCtx(ev, e)}
                >
                  <span className="sbd-team">
                    <i style={{ background: color }} />
                    <span className="sbd-team-txt">
                      {t.name}
                      {svc && <small className="sbd-svc">{svc}</small>}
                    </span>
                  </span>
                  <span className="sbd-who">
                    <b>{e.employee}</b>
                    {tel ? (
                      <a href={`tel:${tel.replace(/[^\d+]/g, '')}`} onClick={(ev) => ev.stopPropagation()} data-tip={`${e.employee} anrufen`}>
                        <Icon name="phone" />
                        {tel}
                      </a>
                    ) : (
                      <small>keine Telefonnummer hinterlegt</small>
                    )}
                  </span>
                  <span className="dd-time sbd-time">
                    <span className="dd-code" data-tip={svc ? `${e.shift} · Service: ${svc}` : e.shift}>
                      {shiftCode(e.shift) || '◷'}
                    </span>
                    {e.start && e.end ? `${e.start}–${e.end}` : 'variabel'}
                  </span>
                  <span className="dd-tl sbd-tl">
                    <b style={{ left: pct(cur.s) + '%', width: pct(cur.t) - pct(cur.s) + '%' }} />
                    {isToday && <i className="dd-now" style={{ left: pct(nowMin) + '%' }} />}
                  </span>
                  {statusOf(cur)}
                  <span className="sbd-next">{afterText(after)}</span>
                  <EntryMenu items={menuItems(e)} />
                </div>
              );
            })}
          </div>
        ) : (
          <div className="empty-note">Für diesen Tag ist keine Bereitschaft vorgesehen.</div>
        )}
      </div>
    );
  };
  const dayDesk = (date: string, entries: Item[]) => {
    const duties = entries.filter((a): a is Entry => a.kind === 'Dienstplan' && !(a as Entry).isAbsence && !!a.start && !!a.end);
    /* Abwesende stehen auch in der Liste – statt dem Dienst steht die Abwesenheit */
    const absents = entries.filter((a): a is Entry => !!(a as Entry).isAbsence && a.kind !== 'NotizGruppe');
    const others = entries.filter((a) => !duties.includes(a as Entry) && !absents.includes(a as Entry));
    const span = (a: Entry) => {
      const s = toMin(a.start);
      let e = toMin(a.end);
      if (e <= s) e = 1440;
      return [s, e] as const;
    };
    /* Zeitleiste immer von 04:00 bis 22:00 */
    const from = 240,
      to = 1320;
    const pct = (m: number) => ((Math.min(Math.max(m, from), to) - from) / (to - from)) * 100;
    const isToday = date === today && nowMin >= 0;
    /* 2-Stunden-Schritte; bei wenig Platz nur jede 4. Stunde (04, 08, 12, 16, 20) und 22 */
    const ticks = Array.from({ length: (to - from) / 120 + 1 }, (_, i) => from / 60 + i * 2);
    /* Gruppen nach Dienst (früheste Beginnzeit zuerst), innerhalb deine Reihenfolge */
    const groups: { name: string; items: Entry[] }[] = [];
    duties.forEach((a) => {
      const g = groups.find((x) => x.name === a.shift);
      if (g) g.items.push(a);
      else groups.push({ name: a.shift, items: [a] });
    });
    groups.sort((x, y) => Math.min(...x.items.map((a) => toMin(a.start))) - Math.min(...y.items.map((a) => toMin(a.start))));
    const members = new Set(shownTeams.flatMap((t) => t.memberIds));
    const staffed = new Set(duties.map((a) => a.employee)).size;
    /* Alle Mitarbeiter des Teams stehen in der Liste – auch ohne Dienst (für Notiz, Büro/Homeoffice, Abwesenheit) */
    const busy = new Set([...duties, ...absents].map((a) => a.employee));
    const idle = data.staff
      .filter((p) => members.has(p.id) && !busy.has(p.name) && (member === 'Alle Mitarbeiter' || p.name === member))
      .map((p) => p.name)
      .sort((a, b) => a.localeCompare(b, 'de'));
    const rowNames = new Set([...busy, ...idle]);
    const rest = others.filter((a) => !((a.kind === 'Arbeitsort' || a.kind === 'NotizGruppe' || a.kind === 'Notiz') && rowNames.has(a.employee)));
    const wpOf = (name: string) => data.entries.find((a) => a.kind === 'Arbeitsort' && a.date === date && a.employee === name);
    const noteBtn = (name: string) => {
      const ns = notesOf(name, date);
      if (!ns.length || !isDuty || onlyConflicts) return null;
      const k = name + '|' + date;
      return (
        <button type="button" className="ca-note-ic dd-note" data-notes-open={k} aria-label={`${ns.length === 1 ? 'Notiz' : ns.length + ' Notizen'} von ${name} anzeigen`} onClick={(e) => { e.stopPropagation(); setDlg({ t: 'notes', k }); }}>
          <Icon name="chat" />
          {ns.length > 1 && <i>{ns.length}</i>}
        </button>
      );
    };
    const status = (a: Entry) => {
      const [s, e] = span(a);
      if (!isToday) return <span className="dd-st is-dur">{fmtLeft(e - s)}</span>;
      if (nowMin < s) return <span className="dd-st is-soon">ab {a.start}</span>;
      if (nowMin < e) return <span className="dd-st is-on">noch {fmtLeft(e - nowMin)}</span>;
      return <span className="dd-st is-done">beendet</span>;
    };
    const wps = data.entries.filter((a) => a.kind === 'Arbeitsort' && a.date === date && teamOk(a.team) && (member === 'Alle Mitarbeiter' || a.employee === member));
    const standby = (byDate[date] || []).filter((a) => a.kind === 'Bereitschaft');
    const nowHHMM = `${String(Math.floor(nowMin / 60)).padStart(2, '0')}:${String(nowMin % 60).padStart(2, '0')}`;
    return (
      <div className="dd-wrap">
        <div className="dd-main">
          <div className="dd-head">
            <b>{f.fmtWithWeekday(day(date))}</b>
            {members.size > 0 && <span className={`dd-cov ${staffed >= members.size ? 'ok' : 'low'}`}>{staffed} von {members.size} besetzt</span>}
          </div>
          {holTag(date, 'hol-day')}
          {notesStrip(date, { team: true, personal: !rowNames.size, cls: 'dn-day' })}
          {bdays(date)}
          <div className={`day-assignment-list dd-list${dropCls(date)}`} data-calendar-day={date} {...dropProps(date)} onContextMenu={(e) => cellCtx(e, date)}>
            {duties.length + absents.length + idle.length > 0 && (
              <div className="dd-axis">
                <span />
                <span />
                <span />
                <span className="dd-ticks">
                  {ticks.map((h, i) => (
                    <span key={i} className={(h - from / 60) % 4 && i < ticks.length - 1 ? 'is-minor' : ''} style={{ left: ((h * 60 - from) / (to - from)) * 100 + '%' }}>
                      {String(h % 24).padStart(2, '0')}
                    </span>
                  ))}
                </span>
                <span>{isToday ? 'Status' : 'Dauer'}</span>
                <span />
              </div>
            )}
            {groups.map((g) => (
              <Fragment key={g.name}>
                {g.items.map((a) => {
                  const w = wp.wpFor(a);
                  const [s, e] = span(a);
                  return (
                    <div key={a.id} data-entry-id={a.id} className={`dd-row${conflicts.has(a.id) ? ' conflict' : ''}${selected === a.id ? ' is-selected' : ''}`} style={shiftVars(a)} onClick={() => setSelected(a.id)} onContextMenu={(ev) => entryCtx(ev, a)}>
                      <span className="dd-who">
                        <span className="dd-name">
                          <b>{a.employee}</b>
                          <small>
                            {w ? (
                              <>
                                <Icon name={w.shift === 'Homeoffice' ? 'home' : 'work'} />
                                {w.shift}
                              </>
                            ) : (
                              '–'
                            )}
                          </small>
                        </span>
                      </span>
                      <span className="dd-nc">{cardNotes(a, 'dd-note')}</span>
                      <span className="dd-time">
                        {/* Bei genug Platz ausgeschrieben, sonst Kürzel (Dienst beim Darüberfahren) */}
                        {/^\s*\d{1,2}[:.]?\d{0,2}\s*[-–]/.test(String(a.shift)) ? (
                          /* Dienstname ist selbst eine Uhrzeit → Bezeichnung zweizeilig im Kästchen (Beginn über Ende), überlappt nicht */
                          (() => {
                            const parts = String(a.shift).split(/\s*[-–]\s*/);
                            return (
                              <span className="dd-code dd-code-t2" data-tip={a.shift}>
                                <span>{parts[0]}</span>
                                {parts[1] && <span>{parts[1]}</span>}
                              </span>
                            );
                          })()
                        ) : (
                          <span className="dd-code" data-tip={a.shift}>
                            <span className="dd-full">{a.shift}</span>
                            {/* Die Zeit steht daneben – hier immer das Kürzel der Bezeichnung (auch bei Teamregel „Uhrzeit“) */}
                            <span className="dd-short">{shiftCode(a.shift)}</span>
                          </span>
                        )}
                        {a.start}–{a.end}
                      </span>
                      <span className="dd-tl">
                        <b style={{ left: pct(s) + '%', width: pct(e) - pct(s) + '%' }} />
                        {isToday && <i className="dd-now" style={{ left: pct(nowMin) + '%' }} />}
                      </span>
                      {status(a)}
                      <EntryMenu items={menuItems(a)} />
                    </div>
                  );
                })}
              </Fragment>
            ))}
            {idle.map((name) => {
              const w = wpOf(name);
              return (
                <div key={'idle' + name} className="dd-row is-idle" onContextMenu={(ev) => cellCtx(ev, date, name)}>
                  <span className="dd-who">
                    <span className="dd-name">
                      <b>{name}</b>
                      <small>
                        {w ? (
                          <>
                            <Icon name={w.shift === 'Homeoffice' ? 'home' : 'work'} />
                            {w.shift}
                          </>
                        ) : (
                          '–'
                        )}
                      </small>
                    </span>
                  </span>
                  <span className="dd-nc">{noteBtn(name)}</span>
                  <span className="dd-time">
                    <span className="dd-code dd-code-none" data-tip="Kein Dienst">
                      <span className="dd-full">Kein Dienst</span>
                      <span className="dd-short">–</span>
                    </span>
                  </span>
                  <span className="dd-tl" />
                  <span className="dd-st-empty" />
                  {w ? <EntryMenu items={menuItems(w)} /> : <span />}
                </div>
              );
            })}
            {absents.map((a) => (
              <div key={a.id} data-entry-id={a.id} className={`dd-row is-absent${selected === a.id ? ' is-selected' : ''}`} style={shiftVars(a)} onClick={() => setSelected(a.id)} onContextMenu={(ev) => entryCtx(ev, a)}>
                <span className="dd-who">
                  <span className="dd-name">
                    <b>{a.employee}</b>
                    <small>Abwesend</small>
                  </span>
                </span>
                <span className="dd-nc">{noteBtn(a.employee)}</span>
                <span className="dd-time">
                  <span className="dd-abs" data-tip={a.approval === 'pending' ? 'Warten auf Freigabe / Bestätigung' : a.approval === 'approved' ? a.approvalNote || 'Bestätigt' : undefined}>
                    <span className="dd-full">
                      {a.shift}
                      {a.approval === 'pending' ? '?' : ''}
                    </span>
                    <span className="dd-short">
                      {shiftCode(a.shift) || a.shift.slice(0, 2)}
                      {a.approval === 'pending' ? '?' : ''}
                    </span>
                  </span>
                </span>
                <span className="dd-tl is-absent" />
                <span className="dd-st is-done">abwesend</span>
                <EntryMenu items={menuItems(a)} />
              </div>
            ))}
            {rest.length > 0 && (
              <>
                {rowNames.size > 0 && <div className="dd-grp">Weitere Einträge</div>}
                <div className="dd-others">
                  {rest.map((a) => (
                    <div className="day-assignment-row" key={a.id}>
                      {dayCard(a)}
                    </div>
                  ))}
                </div>
              </>
            )}
            {!entries.length && !idle.length && <div className="empty-note">Für diesen Tag sind noch keine Dienste eingetragen.</div>}
          </div>
        </div>
        <aside className="dd-side">
          <div>
            <h3>{isToday ? `Jetzt im Dienst · ${nowHHMM}` : 'Dienste'}</h3>
            {groups.map((g) => (
              <div className="dd-kv" key={g.name}>
                <span>{g.name}</span>
                <b>{isToday ? g.items.filter((a) => nowMin >= span(a)[0] && nowMin < span(a)[1]).length : g.items.length}</b>
              </div>
            ))}
            {!groups.length && <small className="muted">Keine Dienste</small>}
          </div>
          <div>
            <h3>Arbeitsort</h3>
            <div className="dd-kv">
              <span>
                <Icon name="work" /> Büro
              </span>
              <b>{wps.filter((a) => a.shift === 'Büro').length}</b>
            </div>
            <div className="dd-kv">
              <span>
                <Icon name="home" /> Homeoffice
              </span>
              <b>{wps.filter((a) => a.shift === 'Homeoffice').length}</b>
            </div>
          </div>
          <div>
            <h3>Bereitschaft</h3>
            {standby.length ? (
              standby.map((a) => (
                <div className="dd-sb" key={a.id}>
                  {a.employee}
                  {a.start && a.end ? ` · ${a.start}–${a.end}` : ''}
                </div>
              ))
            ) : (
              <small className="muted">Keine Bereitschaft</small>
            )}
          </div>
        </aside>
      </div>
    );
  };

  if (view === 'Woche') {
    const dates = Array.from({ length: n }, (_, i) => isoDate(addDays(ws, i)));
    const selected = mobileDate && dates.includes(mobileDate) ? mobileDate : dates.includes(isoDate(cur)) ? isoDate(cur) : dates[0];
    body = (
      <>
        <div key="week-grid" className={`week-grid compact-week cal-cols mobile-hide-calendar${notesOn && !onlyConflicts ? ' has-tn-row' : ''}`} style={{ '--cols': n } as CSSProperties}>
          {dates.map((date, i) => (
            <div key={'h' + date} className={`day-head ${date === today ? 'today' : ''}${holCls(date)}${wkCls(date)}`} data-calendar-day={date} onContextMenu={(e) => cellCtx(e, date)}>
              {W[i]}
              <b>{day(date).getDate()}</b>
              {bdayMark(date, 'bday-week')}
              {underMark(date, 'under-week')}
              {holTag(date)}
            </div>
          ))}
          {/* Eigene, fixe Zeile für Teamnotizen (auch wenn leer – „+ Notiz“ erscheint beim Darüberfahren) */}
          {notesOn &&
            !onlyConflicts &&
            dates.map((date) => (
              <div key={'tn' + date} className={`week-tn-cell ${date === today ? 'today' : ''}${holCls(date)}${wkCls(date)}`} data-calendar-day={date} onContextMenu={(e) => cellCtx(e, date)}>
                {notesStrip(date, { team: true, personal: false, cls: 'dn-week-tn' })}
              </div>
            ))}
          {dates.map((date) => (
            <div key={date} className={`week-day-cell ${date === today ? 'today' : ''}${holCls(date)}${wkCls(date)}${dropCls(date)}${inRange(date) ? ' workplace-range-selected' : ''}${cellCls(date)}`} data-calendar-day={date} {...dropProps(date)} {...rangeProps(date)} onContextMenu={(e) => cellCtx(e, date)}>
              {notesStrip(date, {})}
              {dayEntries(date).length ? dayStack(date) : <span className="calendar-empty">—</span>}
            </div>
          ))}
        </div>
        <div className="mobile-agenda-view mobile-week-view">
          {/* Woche: Leiste folgt dem Finger, Nachbarwoche schiebt sich herein und rastet ein – endlos */}
          <SwipePager
            className="mobile-date-pager"
            onPage={(dir) => {
              const nx = shiftIso(selected, dir * 7);
              set({ date: nx, mobileDate: nx });
            }}
          >
            {(o) => dateStrip(addDays(ws, o * 7), shiftIso(selected, o * 7), selectDay)}
          </SwipePager>
          {/* Tag darunter: wischen = Tag für Tag (über das Wochenende hinaus wechselt die Woche mit) */}
          <SwipePager
            className="mobile-day-pager"
            onPage={(dir) => {
              const nx = shiftIso(selected, dir);
              set({ date: nx, mobileDate: nx });
            }}
          >
            {(o) => dayPanel(shiftIso(selected, o))}
          </SwipePager>
        </div>
      </>
    );
  } else if (myTeam) {
    /* Bereitschaft „Mein Team“: ganzer Monat, alle Mitglieder der eigenen Teams – auch ohne Bereitschaft */
    const monthDays: string[] = [];
    for (let d = 1; d <= last.getDate(); d++) {
      const x = new Date(cur.getFullYear(), cur.getMonth(), d, 12);
      if ((x.getDay() + 6) % 7 < n) monthDays.push(isoDate(x));
    }
    const mine = data.teams.filter((t) => myTeamNames.includes(t.name));
    body = mine.length ? (
      <div key="my-team" className="month-team-wrap my-team-wrap">
        <TeamMatrix
          dates={monthDays}
          ws={first}
          shownTeams={mine}
          isDuty={false}
          today={today}
          member="Alle Mitarbeiter"
          onlyConflicts={false}
          dayEntries={dayEntries}
          dayCard={dayCard}
          agendaCard={agendaCard}
          notesStrip={notesStrip}
          cellCtx={cellCtx}
          colorOf={colorOf}
          holTag={holTag}
          holCls={holCls}
          dropProps={dropProps}
          dropCls={dropCls}
          rangeProps={rangeProps}
          inRange={inRange}
          cellCls={cellCls}
          mobileDate={mobileDate}
          onSelectDay={selectDay}
          onQuickAdd={(team, emp, date) => setDlg({ t: 'duty', preset: { team, employee: emp, date } })}
          conflicts={conflicts}
          visible={visible}
          wpFor={wp.wpFor}
          sortable={false}
          monthMode
          allMembers
        />
      </div>
    ) : (
      <div className="my-team-empty">
        <Icon name="users" />
        <b>Du bist keinem Team zugeordnet</b>
        <span className="muted">„Mein Team“ zeigt die Monatsübersicht deines eigenen Teams. Alle Bereitschaften findest du unter Woche und Monat.</span>
      </div>
    );
  } else if (view === 'Monat') {
    const firstDow = (first.getDay() + 6) % 7,
      offset = firstDow < n ? firstDow : 0;
    const monthDays: string[] = [];
    for (let d = 1; d <= last.getDate(); d++) {
      const x = new Date(cur.getFullYear(), cur.getMonth(), d, 12);
      if ((x.getDay() + 6) % 7 < n) monthDays.push(isoDate(x));
    }
    const monthKey = isoDate(first).slice(0, 7);
    /* Team-Layout nur im Dienstplan – die Bereitschaft zeigt den Monat immer als Kalender */
    const teamMonth = isDuty && prefs.monthLayout === 'team';
    const selected = mobileDate && mobileDate.startsWith(monthKey) ? mobileDate : isoDate(cur);
    body = (
      <>
        {teamMonth ? (
          <div key="month-team" className="month-team-wrap mobile-hide-calendar">
  <TeamMatrix
            dates={monthDays}
            ws={first}
            shownTeams={shownTeams}
            isDuty={isDuty}
            today={today}
            member={member}
            onlyConflicts={onlyConflicts}
            dayEntries={dayEntries}
            dayCard={dayCard}
            agendaCard={agendaCard}
            notesStrip={notesStrip}
            cellCtx={cellCtx}
            colorOf={colorOf}
            holTag={holTag}
            holCls={holCls}
            dropProps={dropProps}
            dropCls={dropCls}
            rangeProps={rangeProps}
            inRange={inRange}
            cellCls={cellCls}
            mobileDate={mobileDate}
            onSelectDay={selectDay}
            onQuickAdd={(team, emp, date) => setDlg({ t: 'duty', preset: { team, employee: emp, date } })}
            conflicts={conflicts}
            visible={visible}
            wpFor={wp.wpFor}
            sortable={false}
            monthMode
          />
          </div>
        ) : (
        <div key="month-grid" className="month-grid cal-cols mobile-hide-calendar with-kw" style={{ '--cols': n } as CSSProperties}>
          <div className="month-head month-kw-head">KW</div>
          {W.slice(0, n).map((x, i) => (
            <div className={`month-head${i >= 5 ? ' is-weekend' : ''}`} key={x}>
              {x}
            </div>
          ))}
          {(() => {
            /* Zellen wochenweise: vorne die Kalenderwoche, Wochenwechsel deutlich abgesetzt */
            const cells: ReactNode[] = [];
            const all = [...Array.from({ length: offset }, () => ''), ...monthDays];
            for (let i = 0; i < all.length; i += n) {
              const row = all.slice(i, i + n);
              const firstReal = row.find(Boolean) || '';
              cells.push(
                <div key={'kw' + i} className={`month-kw${row.includes(today) ? ' is-current' : ''}`} title={firstReal ? `Kalenderwoche ${isoWeek(day(firstReal))}` : undefined}>
                  {firstReal ? isoWeek(day(firstReal)) : ''}
                </div>,
              );
              row.forEach((date, j) =>
                cells.push(
                  !date ? (
                    <div className="month-cell is-blank" key={'b' + i + j} />
                  ) : (
                    <div key={date} className={`month-cell ${date === today ? 'today' : ''}${holCls(date)}${wkCls(date)}${dropCls(date)}${inRange(date) ? ' workplace-range-selected' : ''}${cellCls(date)}${bdayPeople(date).length ? ' has-bday' : ''}`} data-calendar-day={date} {...dropProps(date)} {...rangeProps(date)} onContextMenu={(e) => cellCtx(e, date)}>
                      <div className="date">{day(date).getDate()}</div>
                      {bdayMark(date, 'bday-month')}
                      {underMark(date, 'under-month')}
                      {holTag(date, 'hol-month')}
                      {notesStrip(date, { team: true, cls: 'dn-month' })}
                      {dayStack(date)}
                    </div>
                  ),
                ),
              );
              for (let j = row.length; j < n; j++) cells.push(<div className="month-cell is-blank" key={'e' + i + j} />);
            }
            return cells;
          })()}
        </div>
        )}
        <div className="mobile-agenda-view mobile-month-view">
          {/* Monat: ganzer Kalender folgt dem Finger, Nachbarmonat schiebt sich herein – endlos */}
          <SwipePager className="mobile-month-pager" onPage={(dir) => set({ date: isoDate(new Date(cur.getFullYear(), cur.getMonth() + dir, 1)), mobileDate: '' })}>
            {(o) => {
              const m0 = new Date(cur.getFullYear(), cur.getMonth() + o, 1),
                mEnd = new Date(m0.getFullYear(), m0.getMonth() + 1, 0);
              const dow = (m0.getDay() + 6) % 7,
                off = dow < n ? dow : 0;
              const days: string[] = [];
              for (let d = 1; d <= mEnd.getDate(); d++) {
                const x = new Date(m0.getFullYear(), m0.getMonth(), d, 12);
                if ((x.getDay() + 6) % 7 < n) days.push(isoDate(x));
              }
              const key = isoDate(m0).slice(0, 7);
              return (
                <div className="mobile-month-overview">
                  <div className="mobile-month-title">
                    <div>
                      <span>MONATSÜBERSICHT</span>
                      <b>{f.monthName(m0)}</b>
                    </div>
                    <small>{visible.filter((a) => a.date.startsWith(key)).length} Einträge im Monat</small>
                  </div>
                  <div className="mobile-month-grid cal-cols" style={{ '--cols': n } as CSSProperties}>
                    {W.slice(0, n).map((x) => (
                      <span className="mobile-month-weekday" key={x}>
                        {x}
                      </span>
                    ))}
                    {Array.from({ length: off }, (_, i) => (
                      <span className="mobile-month-blank" key={'mb' + i} />
                    ))}
                    {days.map((date) => {
                      const count = dayEntries(date).length;
                      return (
                        <button key={date} type="button" className={`mobile-month-day ${o === 0 && date === selected ? 'selected' : ''} ${date === today ? 'is-today' : ''} ${count ? 'has-entries' : ''}${holCls(date)}`} onClick={() => selectDay(date)}>
                          <span>{day(date).getDate()}</span>
                          {count ? <i>{count > 9 ? '9+' : count}</i> : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            }}
          </SwipePager>
          <div className="mobile-month-selected-day">
            <div className="mobile-day-head">
              <div className="mobile-agenda-heading">
                <b>{f.fmtWithWeekday(day(selected))}</b>
                <span>{entryCount(dayEntries(selected).length)}</span>
              </div>
              {notesStrip(selected, { team: true, cls: 'dn-mobile' })}
            </div>
            {holTag(selected, 'hol-mobile')}
            {bdays(selected)}
            {underBanner(selected)}
            <div className="mobile-agenda-list">
              {dayEntries(selected).length ? dayEntries(selected).map((a) => agendaCard(a)) : <div className="mobile-agenda-empty">Keine Einträge für diesen Tag.</div>}
            </div>
          </div>
        </div>
      </>
    );
  } else if (view === 'Team') {
    body = (
      <TeamMatrix
        dates={Array.from({ length: n }, (_, i) => isoDate(addDays(ws, i)))}
        ws={ws}
        shownTeams={shownTeams}
        isDuty={isDuty}
        today={today}
        member={member}
        onlyConflicts={onlyConflicts}
        dayEntries={dayEntries}
        dayCard={dayCard}
        agendaCard={agendaCard}
        notesStrip={notesStrip}
        cellCtx={cellCtx}
        colorOf={colorOf}
        holTag={holTag}
        holCls={holCls}
        dropProps={dropProps}
        dropCls={dropCls}
        rangeProps={rangeProps}
        inRange={inRange}
        cellCls={cellCls}
        mobileDate={mobileDate}
        onSelectDay={selectDay}
        onQuickAdd={(team, emp, date) => setDlg({ t: 'duty', preset: { team, employee: emp, date } })}
        conflicts={conflicts}
        visible={visible}
        wpFor={wp.wpFor}
        sortable={false}
      />
    );
  } else {
    const date = isoDate(cur),
      entries = dayEntries(date);
    body = (
      <>
        <div className="mobile-agenda-view mobile-day-view">
          {/* Tagesleiste wie in der Woche (wischen = Woche weiter), darunter der Tag selbst (wischen = Tag für Tag) – beides endlos */}
          <SwipePager
            className="mobile-date-pager"
            onPage={(dir) => {
              const nx = shiftIso(date, dir * 7);
              set({ date: nx, mobileDate: nx });
            }}
          >
            {(o) => dateStrip(addDays(ws, o * 7), shiftIso(date, o * 7), (d) => set({ date: d, mobileDate: d }))}
          </SwipePager>
          <SwipePager
            className="mobile-day-pager"
            onPage={(dir) => {
              const nx = shiftIso(date, dir);
              set({ date: nx, mobileDate: nx });
            }}
          >
            {(o) => dayPanel(shiftIso(date, o), 'Für diesen Tag sind noch keine Dienste eingetragen.')}
          </SwipePager>
        </div>
        {!isDuty ? (
          <div className="mobile-hide-calendar day-desk dd-desk sbd-desk">{sbDesk(date)}</div>
        ) : isDuty ? (
          <div className="mobile-hide-calendar day-desk dd-desk">{dayDesk(date, entries)}</div>
        ) : (
        <div className="mobile-hide-calendar day-desk">
        {holTag(date, 'hol-day')}
        {notesStrip(date, { team: true, cls: 'dn-day' })}
        {bdays(date)}
        <div className={`day-assignment-list${dropCls(date)}`} data-calendar-day={date} {...dropProps(date)} onContextMenu={(e) => cellCtx(e, date)}>
          {entries.length ? (
            entries.map((a) => (
              <div className="day-assignment-row" key={a.id}>
                {dayCard(a)}
              </div>
            ))
          ) : (
            <div className="empty-note">Für diesen Tag sind noch keine Dienste eingetragen.</div>
          )}
        </div>
        </div>
        )}
      </>
    );
  }

  /* ---------- Kopf: Aktionen, Navigation, Filter ---------- */
  const actions: { id: string; label: string; icon: string; desc: string; primary?: boolean; run: () => void }[] = [];
  if (isDuty) {
    actions.push({ id: 'add-workplace', label: 'Arbeitsort', icon: 'home', desc: 'Homeoffice oder Büro eintragen', run: () => setDlg({ t: 'workplace', preset: {} }) });
    if (absenceTeams(ctx).length) actions.push({ id: 'add-absence', label: 'Abwesenheit', icon: 'travel', desc: 'Urlaub, Krankenstand & Co. eintragen', run: () => setDlg({ t: 'absence' }) });
    if (features.rotationDuty !== false && canManageAny && manageableTeams(ctx, 'Dienstplan').some((t) => data.shiftTypes.some((s) => s.team === t.name)))
      actions.push({ id: 'duty-rotation', label: 'Rotation automatisch planen', icon: 'spark', desc: 'Dienste im Wechsel automatisch verteilen', run: () => setDlg({ t: 'rotDuty' }) });
    if (canManageAny) actions.push({ id: 'week-templates', label: 'Wochenvorlagen', icon: 'copy', desc: 'Musterwoche speichern & auf andere Wochen anwenden', run: () => setDlg({ t: 'templates' }) });
    actions.push({ id: 'member-order', label: 'Reihenfolge der Mitarbeiter', icon: 'users', desc: 'Selbst festlegen, in welcher Reihenfolge die Dienste angezeigt werden', run: () => setDlg({ t: 'order' }) });
    if (canAdd) actions.push({ id: 'add', label: 'Eintrag erstellen', icon: 'plus', desc: 'Neuen Dienst einteilen', primary: true, run: () => setDlg({ t: 'duty', preset: { date: isoDate(new Date()) } }) });
  } else {
    if (features.rotationStandby !== false && canManageAny && data.standbyTimes.length)
      actions.push({ id: 'auto-rotation', label: 'Rotation automatisch planen', icon: 'spark', desc: 'Bereitschaften im Wechsel automatisch verteilen', run: () => setDlg({ t: 'rotStandby' }) });
    if (canManageAny) actions.push({ id: 'week-templates', label: 'Wochenvorlagen', icon: 'copy', desc: 'Musterwoche speichern & auf andere Wochen anwenden', run: () => setDlg({ t: 'templates' }) });
    actions.push({ id: 'member-order', label: 'Reihenfolge der Mitarbeiter', icon: 'users', desc: 'Selbst festlegen, in welcher Reihenfolge die Bereitschaften angezeigt werden', run: () => setDlg({ t: 'order' }) });
    if (canAdd) actions.push({ id: 'add', label: 'Bereitschaft einteilen', icon: 'plus', desc: 'Neue Bereitschaft einteilen', primary: true, run: () => setDlg({ t: 'duty', preset: { date: isoDate(new Date()) } }) });
  }
  /* „Aktionen“: am PC Dropdown unter dem Button (ohne Hauptaktion), am Handy Bottom-Sheet */
  const actToggle = useRef<HTMLButtonElement>(null);
  const [actPop, setActPop] = useState<{ top: number; right: number } | null>(null);
  const openActions = () => {
    const desk = !window.matchMedia('(max-width: 700px)').matches;
    const r = actToggle.current?.getBoundingClientRect();
    setActPop(desk && r ? { top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right) } : null);
    setDlg({ t: 'actions' });
  };
  const actionsOpen = dlg?.t === 'actions';
  useEffect(() => {
    if (!actionsOpen) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setDlg(null);
      }
    };
    const close = () => actPop && setDlg(null);
    document.addEventListener('keydown', key, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('keydown', key, true);
      window.removeEventListener('resize', close);
    };
  }, [actionsOpen, actPop]);

  const swipe = useRef<{ x: number; y: number; t: number; sc: HTMLElement | null } | null>(null);
  const step = (dir: 1 | -1) => {
    const d = new Date(cur);
    if (view === 'Monat' || myTeam) {
      d.setDate(1);
      d.setMonth(d.getMonth() + dir);
    } else d.setDate(d.getDate() + (view === 'Tag' ? dir : dir * 7));
    set({ date: isoDate(d), mobileDate: '' });
  };
  const rangeLabel =
    view === 'Woche' || view === 'Team' ? (
      <>
        <span className="rl-long">
          {f.fmt(ws)} – {f.fmt(we)}
        </span>
        {/* Handy: Kalenderwoche statt Datum */}
        <span className="rl-short">KW {isoWeek(ws)}</span>{' '}
        <span className="kw-pill">KW {isoWeek(ws)}</span>
      </>
    ) : view === 'Monat' || myTeam ? (
      <>
        <span className="rl-long">{f.monthName(cur)}</span>
        {/* Handy: zuerst die KW des ausgewählten Tages, dann Monat und Jahr */}
        <span className="rl-short">
          KW {isoWeek(mobileDate && mobileDate.slice(0, 7) === isoDate(cur).slice(0, 7) ? day(mobileDate) : cur)} · {f.monthName(cur)}
        </span>
      </>
    ) : (
      <>
        <span className="rl-long">{f.fmtWithWeekday(cur)}</span>
        <span className="rl-short">KW {isoWeek(cur)}</span>{' '}
        <span className="kw-pill">KW {isoWeek(cur)}</span>
      </>
    );
  const pickRef = useRef<HTMLButtonElement>(null);
  const [pickOpen, setPickOpen] = useState(false);
  const closePick = useCallback(() => setPickOpen(false), []);
  const conflictCount = [...conflicts].filter((id) => {
    const a = data.entries.find((x) => x.id === id);
    return a && !a.isAbsence && teamOk(a.team);
  }).length;
  const memberOptions = data.staff.filter((s) => !calTeams.length || data.teams.some((t) => calTeams.includes(t.name) && t.memberIds.includes(s.id)));
  /* Filter (Suche, Teams, Konflikte) – im Menü „Aktionen“ */
  const filtersActive = member !== 'Alle Mitarbeiter' || calTeams.length > 0 || onlyConflicts;
  const filterUI = (
    <div className="cal-filterbar dp-sheet-filters">
          <label className="search-field">
            <Icon name="search" />
            <input
              type="search"
              list={`member-options-${area}`}
              placeholder="Mitarbeiter suchen …"
              defaultValue={member === 'Alle Mitarbeiter' ? '' : member}
              key={member}
              autoComplete="off"
              onChange={(e) => {
                const v = e.target.value.trim();
                if (!v) set({ member: 'Alle Mitarbeiter' });
                else if (data.staff.some((s) => s.name === v)) set({ member: v });
              }}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                const v = (e.target as HTMLInputElement).value.trim();
                if (v && v !== 'Alle Mitarbeiter' && !data.staff.some((s) => s.name === v)) toast('Kein Mitarbeiter mit diesem Namen gefunden.');
              }}
            />
            <datalist id={`member-options-${area}`}>
              <option value="Alle Mitarbeiter" />
              {memberOptions.map((s) => (
                <option key={s.id} value={s.name} />
              ))}
            </datalist>
          </label>
          <TeamFilter
            teams={data.teams.map((t) => ({ name: t.name, color: teamColor(t) }))}
            selected={calTeams}
            count={(nm) => data.teams.find((t) => t.name === nm)?.memberIds.length || 0}
            onChange={(next) => {
              const keepMember = member === 'Alle Mitarbeiter' || !next.length || data.staff.some((s) => s.name === member && data.teams.some((t) => next.includes(t.name) && t.memberIds.includes(s.id)));
              set({ teams: next, ...(keepMember ? {} : { member: 'Alle Mitarbeiter' }) });
            }}
          />
          {isDuty && (
            <button type="button" className={`chip ${onlyConflicts ? 'active warn' : ''}`} onClick={() => set({ onlyConflicts: !onlyConflicts })}>
              <Icon name="alert" />
              Nur Konflikte{conflicts.size ? ` · ${conflictCount}` : ''}
            </button>
          )}
          {(member !== 'Alle Mitarbeiter' || calTeams.length > 0 || onlyConflicts) && (
            <button type="button" className="link-btn" onClick={() => set({ teams: [], onlyConflicts: false, member: 'Alle Mitarbeiter' })}>
              Filter zurücksetzen
            </button>
          )}
    </div>
  );

  /* ===== Kalender einpassen (wie bisher): Seite ohne Scrollen, was nicht passt steht unter „+ x weitere“ =====
     Woche: Kalender so hoch wie das Fenster, Anzahl sichtbarer Einträge aus dem gemessenen Platz pro Tag.
     Monat: jede Woche bekommt mindestens ihren Inhalt, der restliche Platz wird gleichmäßig verteilt.
     Passt selbst ein Eintrag pro Tag nicht hinein, wird der Kalender höher (mind. 1 Eintrag bleibt sichtbar). */
  useLayoutEffect(() => {
    const card = cardRef.current;
    const body = document.body;
    const grid = card?.querySelector<HTMLElement>('.month-grid');
    // Zeilenhöhen einer vorherigen Ansicht entfernen (sonst übernimmt z. B. die Woche die Zeilen des Monats)
    card?.querySelectorAll<HTMLElement>('.calendar-scroll > .month-grid, .calendar-scroll > .week-grid').forEach((g) => {
      g.style.gridTemplateRows = '';
      g.style.gridAutoRows = '';
      g.style.flex = '';
    });
    if (card) {
      card.style.height = '';
      card.style.minHeight = '';
    }
    grid?.style.removeProperty('--fa-row');
    /* Monat „Erweitert“ am PC: alle Einträge sichtbar und trotzdem ohne Scrollen – Einträge werden einzeilig und so klein wie nötig */
    const fitAll = view === 'Monat' && prefs.expandedMonthView && window.innerWidth >= 901 && !!card && !!grid;
    body.classList.toggle('cal-fitall', fitAll);
    if (fitAll && card && grid) {
      body.classList.remove('cal-fit', 'cal-tight', 'cal-one-team');
      /* Kalender bis zum unteren Fensterrand (abzüglich Innenabstand der Seite) */
      const contentEl = document.getElementById('content');
      const padB = contentEl ? parseFloat(getComputedStyle(contentEl).paddingBottom) || 0 : 0;
      const top = card.getBoundingClientRect().top + window.scrollY;
      card.style.height = Math.max(360, Math.floor(window.innerHeight - top - Math.min(padB, 24) - 4)) + 'px';
      card.style.minHeight = '0';
      const cells = [...grid.children].filter((c) => c.classList.contains('month-cell')) as HTMLElement[];
      if (!cells.length) return;
      grid.style.gridTemplateRows = 'auto';
      grid.style.gridAutoRows = 'auto';
      grid.style.flex = 'none';
      const tops = [...new Set(cells.map((c) => c.offsetTop))].sort((a, b) => a - b);
      const weeks = tops.map((t) => {
        const row = cells.filter((c) => c.offsetTop === t);
        let hdr = 0,
          n = 0;
        row.forEach((c) => {
          const st = getComputedStyle(c);
          let h = parseFloat(st.paddingTop) + parseFloat(st.paddingBottom) + parseFloat(st.borderTopWidth) + parseFloat(st.borderBottomWidth);
          let k = 0;
          [...c.children].forEach((ch) => {
            const s2 = getComputedStyle(ch);
            if (s2.position === 'absolute' || s2.display === 'none') return;
            if (ch.classList.contains('calendar-assignment')) k++;
            else h += (ch as HTMLElement).offsetHeight + parseFloat(s2.marginTop) + parseFloat(s2.marginBottom);
          });
          hdr = Math.max(hdr, Math.ceil(h));
          n = Math.max(n, k);
        });
        return { hdr: Math.max(hdr, 24), n };
      });
      const first = grid.firstElementChild as HTMLElement | null;
      const headH = cells[0].offsetTop - (first ? first.offsetTop : 0);
      grid.style.flex = '';
      grid.style.gridAutoRows = '';
      const sc = grid.parentElement as HTMLElement;
      const avail = sc.clientHeight - headH - 2;
      const totalN = weeks.reduce((a, w) => a + w.n, 0);
      const free = avail - weeks.reduce((a, w) => a + w.hdr, 0) - totalN * 2; // 2 px Abstand je Eintrag
      const rowH = Math.max(18, Math.min(30, totalN ? Math.floor(free / totalN) : 30));
      grid.style.setProperty('--fa-row', rowH + 'px');
      grid.style.gridTemplateRows = 'auto ' + weeks.map((w) => `minmax(${w.hdr + w.n * (rowH + 2)}px,1fr)`).join(' ');
      return;
    }
    const fillView = (view === 'Woche' || (view === 'Monat' && !(isDuty && prefs.monthLayout === 'team'))) && !prefs.expandedMonthView;
    if (!card || !fillView || window.innerWidth < 901) {
      body.classList.remove('cal-fit', 'cal-one-team');
      fitRef.current = { key: '', guard: 0 };
      const h = window.innerHeight || 800;
      const want = view === 'Woche' ? Math.max(4, Math.floor((h - 330) / 68)) : view === 'Monat' ? Math.max(2, Math.floor(((h - 330) / Math.ceil((new Date(cur.getFullYear(), cur.getMonth() + 1, 0).getDate() + 6) / 7) - 34) / 50)) : 99;
      if (limit !== want) setLimit(want);
      return;
    }
    body.classList.add('cal-fit');
    body.classList.toggle('cal-one-team', calTeams.length === 1);
    /* verfügbare Höhe: Kalender + Platz bis zum unteren Fensterrand */
    const content = document.getElementById('content');
    const main = content?.parentElement;
    let bottom = 0;
    if (content) {
      const pf = content.style.flex,
        pm = content.style.minHeight;
      content.style.flex = 'none';
      content.style.minHeight = '0';
      [...(main ? main.children : [])].forEach((e) => {
        const el = e as HTMLElement;
        if (el.offsetParent || getComputedStyle(el).position === 'sticky') {
          const r = el.getBoundingClientRect();
          if (r.height) bottom = Math.max(bottom, r.bottom + window.scrollY);
        }
      });
      const h0 = card.getBoundingClientRect().height;
      content.style.flex = pf;
      content.style.minHeight = pm;
      const tgt = Math.floor(h0 + (window.innerHeight - bottom) - 2);
      if (tgt < 280) {
        body.classList.remove('cal-fit', 'cal-one-team');
        return;
      }
      card.style.height = tgt + 'px';
      card.style.minHeight = '0';
    }
    const key = `${area}|${view}|${window.innerWidth}x${window.innerHeight}|${isoDate(cur)}|${visible.length}|${calTeams.join(',')}|${member}|${n}|${fitTick}`;
    const fresh = fitRef.current.key !== key;
    if (fresh) fitRef.current = { key, guard: 0 };
    const step = () => ++fitRef.current.guard < 14;
    const grow = (over: number) => {
      if (over > 0) card.style.height = card.offsetHeight + over + 4 + 'px';
    };

    if (view === 'Monat' && grid) {
      if (fresh && limit !== 4) {
        setLimit(4);
        return;
      }
      const cells = [...grid.children].filter((c) => c.classList.contains('month-cell')) as HTMLElement[];
      if (!cells.length) return;
      grid.style.gridTemplateRows = 'auto';
      grid.style.gridAutoRows = 'auto';
      grid.style.flex = 'none';
      const tops = [...new Set(cells.map((c) => c.offsetTop))].sort((a, b) => a - b);
      const rows = tops.map((t) =>
        Math.max(
          ...cells
            .filter((c) => c.offsetTop === t)
            .map((c) => {
              const st = getComputedStyle(c);
              let h = parseFloat(st.paddingTop) + parseFloat(st.paddingBottom) + parseFloat(st.borderTopWidth) + parseFloat(st.borderBottomWidth);
              [...c.children].forEach((ch) => {
                const s2 = getComputedStyle(ch);
                if (s2.position !== 'absolute') h += (ch as HTMLElement).offsetHeight + parseFloat(s2.marginTop) + parseFloat(s2.marginBottom);
              });
              return Math.ceil(h);
            }),
          40,
        ),
      );
      const first = grid.firstElementChild as HTMLElement | null;
      const headH = cells[0].offsetTop - (first ? first.offsetTop : 0);
      grid.style.flex = '';
      grid.style.gridAutoRows = '';
      grid.style.gridTemplateRows = 'auto ' + rows.map((h) => `minmax(${h}px,1fr)`).join(' ');
      const sc = grid.parentElement as HTMLElement;
      const avail = sc.clientHeight - headH - 2,
        need = rows.reduce((a, b) => a + b, 0);
      if (need > avail) {
        // reicht der Platz nicht einmal für einen Eintrag, steht nur noch „+ x weitere“ da – die Seite scrollt nicht
        if (limit > 0 && step()) setLimit(limit - 1);
        else grow(need - avail);
      }
      return;
    }

    if (view === 'Woche') {
      const cells = [...card.querySelectorAll<HTMLElement>('.week-day-cell')].filter((c) => c.offsetParent);
      if (!cells.length) return;
      const clipped = () => cells.some((c) => c.scrollHeight > c.clientHeight + 1);
      if (fresh) {
        /* Platz pro Tag messen und passende Anzahl Einträge bestimmen */
        const cardsEls = [...card.querySelectorAll<HTMLElement>('.week-day-cell .calendar-assignment')].filter((e) => e.offsetParent);
        const sample = cardsEls.slice(0, 20);
        const cs = sample.length ? sample.reduce((t, e) => { const st = getComputedStyle(e); return t + e.offsetHeight + parseFloat(st.marginTop) + parseFloat(st.marginBottom); }, 0) / sample.length : 68;
        let avail = Infinity;
        cells.forEach((c) => {
          const st = getComputedStyle(c);
          let used = parseFloat(st.paddingTop) + parseFloat(st.paddingBottom);
          [...c.children].forEach((ch) => {
            if (!ch.matches('.calendar-assignment,.calendar-more')) {
              const s2 = getComputedStyle(ch);
              used += (ch as HTMLElement).offsetHeight + parseFloat(s2.marginTop) + parseFloat(s2.marginBottom);
            }
          });
          avail = Math.min(avail, c.clientHeight - used);
        });
        const moreEl = card.querySelector<HTMLElement>('.calendar-more');
        const moreH = moreEl ? moreEl.offsetHeight + 4 : 24;
        const want = Math.max(1, Math.floor((avail - moreH) / cs) + 1);
        if (want !== limit) {
          setLimit(want);
          return;
        }
      }
      if (clipped()) {
        if (limit > 1 && step()) setLimit(limit - 1);
        else {
          const over = Math.max(0, ...cells.map((c) => c.scrollHeight - c.clientHeight));
          grow(over);
        }
      } else {
        /* Alles passt: Kalender nur so hoch wie die Einträge (wie in der Tagesansicht), keine leere Fläche darunter */
        const wg = card.querySelector<HTMLElement>('.calendar-scroll > .week-grid');
        const sc = wg?.parentElement as HTMLElement | null;
        if (wg && sc) {
          wg.style.flex = 'none';
          wg.style.gridTemplateRows = wg.classList.contains('has-tn-row') ? 'auto auto auto' : 'auto auto';
          const natural = Math.max(wg.offsetHeight, 160);
          const h = card.offsetHeight - sc.clientHeight + natural + 2;
          if (h < card.offsetHeight) card.style.height = h + 'px';
          else {
            wg.style.flex = '';
            wg.style.gridTemplateRows = '';
          }
        }
      }
    }
  });

  return (
    <>
      <div
        className={`calendar-shell panel standby-shell${isDuty ? ' duty-shell' : ''}`}
        onTouchStart={(e) => {
          /* Handy: in Team-Ansicht und „Mein Team“ wechselt Wischen den Zeitraum – erst, wenn die Tabelle seitlich am Rand ist */
          if (!(view === 'Team' || myTeam) || e.touches.length !== 1) return (swipe.current = null);
          const t = e.touches[0];
          let sc = e.target as HTMLElement | null;
          while (sc && sc !== e.currentTarget && !(sc.scrollWidth > sc.clientWidth + 2 && /(auto|scroll)/.test(getComputedStyle(sc).overflowX))) sc = sc.parentElement;
          swipe.current = { x: t.clientX, y: t.clientY, t: Date.now(), sc: sc && sc !== e.currentTarget ? sc : null };
        }}
        onTouchEnd={(e) => {
          const s0 = swipe.current;
          swipe.current = null;
          if (!s0) return;
          const t = e.changedTouches[0];
          const dx = t.clientX - s0.x,
            dy = t.clientY - s0.y;
          if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.6 || Date.now() - s0.t > 700) return;
          const sc = s0.sc;
          if (sc) {
            const atStart = sc.scrollLeft <= 2,
              atEnd = sc.scrollLeft + sc.clientWidth >= sc.scrollWidth - 2;
            if ((dx > 0 && !atStart) || (dx < 0 && !atEnd)) return;
          }
          step(dx < 0 ? 1 : -1);
        }}
      >
        {isDuty && pendingVac.length > 0 && (
          <div className="vac-banner" role="status">
            <span className="vac-banner-ic">
              <Icon name="travel" />
            </span>
            <span className="vac-banner-txt">
              <b>{pendingVac.length === 1 ? '1 Urlaubsantrag' : `${pendingVac.length} Urlaubsanträge`} zur Freigabe</b>
              <small>
                {pendingVac.length === 1
                  ? `${pendingVac[0].employee} · ${spanLabel(pendingVac[0].from, pendingVac[0].to)}`
                  : `Nächster: ${pendingVac[0].employee} ab ${f.fmtShortWd(day(pendingVac[0].from))}`}
              </small>
            </span>
            {pendingVac.length > 1 && (
              <span className="vac-banner-faces" aria-hidden>
                {[...new Set(pendingVac.map((g) => g.employee))].slice(0, 4).map((n) => (
                  <Avatar key={n} name={n} size={26} />
                ))}
                {new Set(pendingVac.map((g) => g.employee)).size > 4 && <span className="vac-more">+{new Set(pendingVac.map((g) => g.employee)).size - 4}</span>}
              </span>
            )}
            <button type="button" className="btn vac-banner-btn" onClick={() => (pendingVac.length === 1 ? setDlg({ t: 'vacation', id: pendingVac[0].id }) : setDlg({ t: 'vacList' }))}>
              {pendingVac.length === 1 ? 'Prüfen' : 'Alle ansehen'}
              <Icon name="chev" />
            </button>
          </div>
        )}
        <div className="calendar-toolbar">
          <div className={`calendar-nav nav-${myTeam ? 'monat' : view.toLowerCase()}`}>
            <button className="btn" aria-label="Zurück" onClick={() => step(-1)}>
              ‹
            </button>
            <button
              ref={pickRef}
              type="button"
              className={`cal-pick${pickOpen ? ' open' : ''}`}
              title={view === 'Tag' ? 'Tag auswählen' : view === 'Monat' || myTeam ? 'Monat auswählen' : 'Kalenderwoche auswählen'}
              aria-haspopup="dialog"
              aria-expanded={pickOpen}
              onClick={(e) => {
                e.stopPropagation();
                setPickOpen((o) => !o);
              }}
            >
              <strong>{rangeLabel}</strong>
            </button>
            {pickOpen &&
              (view === 'Monat' || myTeam ? (
                <MonthPickerPop anchor={pickRef.current} value={isoDate(cur)} onClose={closePick} onPick={(v) => set({ date: v, mobileDate: '' })} />
              ) : (
                <DayPickerPop anchor={pickRef.current} value={isoDate(cur)} week={view !== 'Tag'} onClose={closePick} onPick={(v) => v && set({ date: v, mobileDate: '' })} />
              ))}
            <button className="btn" aria-label="Weiter" onClick={() => step(1)}>
              ›
            </button>
            <button className="btn" onClick={() => set({ date: isoDate(new Date()), mobileDate: '' })}>
              Heute
            </button>
          </div>
          {clipLabel && (
            <span className="clip-pill" title="Kopiert – Strg V fügt an der Stelle ein, auf die die Maus zeigt (Rechtsklick für weitere Möglichkeiten)">
              <Icon name="paste" />
              <span>{clipLabel}</span>
              <button type="button" aria-label="Zwischenablage leeren" onClick={() => {
                  setClip(null);
                  setCopySrc([]);
                }}>
                ×
              </button>
            </span>
          )}
          <div className="cal-tools">
            <div className="view-switch">
              {views.map((v) => (
                <button key={v} className={view === v ? 'active' : ''} onClick={() => set({ view: v, mobileDate: '' })}>
                  {v}
                </button>
              ))}
            </div>
            {actions.length > 0 && (
              <>
                {(
                  <button
                    ref={actToggle}
                    type="button"
                    className="btn dp-actions-toggle tb-actions"
                    aria-label={filtersActive ? 'Aktionen (Filter aktiv)' : 'Aktionen'}
                    aria-haspopup="menu"
                    aria-expanded={actionsOpen}
                    onClick={() => (actionsOpen ? setDlg(null) : openActions())}
                  >
                    <Icon name="grid" className="dp-act-ic" />
                    <span>Aktionen</span>
                    {filtersActive && <i className="dp-filter-dot" aria-label="Filter aktiv" />}
                    <Icon name="down" className="dp-act-caret" />
                  </button>
                )}
                {actions
                  .filter((x) => x.primary)
                  .map((x) => (
                    <button key={x.id} id={x.id} type="button" className="btn primary tb-primary" aria-label={x.label} onClick={x.run}>
                      <Icon name={x.icon} />
                      <span>{x.label}</span>
                    </button>
                  ))}
              </>
            )}
          </div>
        </div>
        <div ref={cardRef} className={`calendar-card ${view === 'Monat' ? 'month-compact-card' : ''} view-${view.toLowerCase().replace(' ', '-')}`} onMouseOver={trackHover} onMouseLeave={() => (hover.current = {})} onClick={(e) => selected && !(e.target as HTMLElement).closest('[data-entry-id]') && setSelected('')}>
          <div className="calendar-scroll">{body}</div>
        </div>
      </div>

      {dlg?.t === 'ctx' && <CtxMenu x={dlg.x} y={dlg.y} title={dlg.title} items={dlg.items} onClose={() => setDlg(null)} />}
      {dlg?.t === 'duty' && <DutyDialog area={area} preset={dlg.preset} onClose={() => setDlg(null)} />}
      {dlg?.t === 'absence' && <AbsenceDialog onClose={() => setDlg(null)} />}
      <HoverTip />
      {dlg?.t === 'workplace' && <WorkplaceDialog preset={dlg.preset} onClose={() => setDlg(null)} />}
      {dlg?.t === 'vacList' && (
        <Modal title="Urlaubsanträge zur Freigabe" sub={`${pendingVac.length} offen · nach Beginn sortiert`} icon="travel" className="vac-list-modal" onClose={() => setDlg(null)}>
          <ul className="vac-list">
            {pendingVac.map((g) => (
              <li key={g.id}>
                <button type="button" onClick={() => setDlg({ t: 'vacation', id: g.id })}>
                  <Avatar name={g.employee} size={34} />
                  <span className="vac-list-main">
                    <b>{g.employee}</b>
                    <small>
                      {g.shift} · {g.team}
                    </small>
                  </span>
                  <span className="vac-list-span">
                    <b>{spanLabel(g.from, g.to)}</b>
                    <small>{g.n === 1 ? '1 Tag' : `${g.n} Tage`}</small>
                  </span>
                  <Icon name="chev" />
                </button>
              </li>
            ))}
          </ul>
        </Modal>
      )}
      {dlg?.t === 'vacation' &&
        (() => {
          const a = data.entries.find((x) => x.id === dlg.id);
          return a ? <VacationDecideDialog entry={a} onClose={() => setDlg(null)} /> : null;
        })()}
      {dlg?.t === 'swapAsk' &&
        (() => {
          const a = data.entries.find((x) => x.id === dlg.a),
            b = data.entries.find((x) => x.id === dlg.b);
          if (!a || !b) return null;
          return (
            <SwapAskDialog
              a={a}
              b={b}
              vars={shiftVars}
              code={codeOf}
              onClose={() => setDlg(null)}
              onYes={async () => {
                const r = await run(swapEntries(a.id, b.id), { undo: `${a.employee} ⇄ ${b.employee} getauscht`, undoHint: true });
                if (r.ok) setDlg(null);
              }}
            />
          );
        })()}
      {dlg?.t === 'range' && <RangeDialog area={area} from={dlg.from} to={dlg.to} emp={dlg.emp} team={dlg.team} only={dlg.only} onClose={() => setDlg(null)} />}
      {dlg?.t === 'rotStandby' && <StandbyRotationDialog current={cur} preTeams={calTeams} onClose={() => setDlg(null)} />}
      {dlg?.t === 'rotDuty' && <DutyRotationDialog current={cur} preTeams={calTeams} onClose={() => setDlg(null)} />}
      {dlg?.t === 'order' && <MemberOrderDialog teamIds={shownTeams.map((t) => t.id)} onClose={() => setDlg(null)} />}
      {dlg?.t === 'templates' && <WeekTemplatesDialog area={area} current={cur} preTeams={calTeams} onClose={() => setDlg(null)} />}
      {notesOn && <NoteTip />}
      {dlg?.t === 'notes' && <NotesPopup k={dlg.k} onClose={() => setDlg(null)} onEdit={(nn) => setDlg({ t: 'note', note: nn })} onAdd={(emp, date) => setDlg({ t: 'note', date, forWho: emp })} />}
      {dlg?.t === 'note' && <NoteDialog note={dlg.note} date={dlg.date} forWho={dlg.forWho} onClose={() => setDlg(null)} />}
      {dlg?.t === 'teamNotes' && <TeamNotesPopup date={dlg.date} shown={tnShown} onClose={() => setDlg(null)} onEdit={(nn) => setDlg({ t: 'teamNote', note: nn })} onAdd={() => setDlg({ t: 'teamNote', date: dlg.date })} />}
      {dlg?.t === 'teamNote' && <TeamNoteDialog note={dlg.note} date={dlg.date} preferTeam={calTeams[0]} onClose={() => setDlg(null)} />}
      {dlg?.t === 'contact' && <StandbyContact id={dlg.id} onClose={() => setDlg(null)} />}
      {dlg?.t === 'day' && (
        <InfoDialog title={f.fmtWithWeekday(day(dlg.date))} sub={`${dayEntries(dlg.date).length} Einträge`} onClose={() => setDlg(null)} className="day-details-modal">
          <div className="day-assignment-list">
            {dayEntries(dlg.date).map((a) => (
              <div className="day-assignment-row" key={a.id}>
                {dayCard(a)}
              </div>
            ))}
          </div>
        </InfoDialog>
      )}
      {dlg?.t === 'actions' && (
        <div className={`modal-backdrop app-dialog dp-sheet-layer show${actPop ? ' dp-pop' : ''}`} onClick={(e) => e.target === e.currentTarget && setDlg(null)}>
          <div className="dp-sheet" role={actPop ? 'menu' : 'dialog'} aria-modal={actPop ? undefined : true} style={actPop ? { top: actPop.top, right: actPop.right } : undefined}>
            <div className="dp-sheet-grip" aria-hidden="true" />
            <div className="dp-sheet-head">
              <b>Aktionen</b>
              <button type="button" className="icon-btn" aria-label="Schließen" onClick={() => setDlg(null)}>
                ×
              </button>
            </div>
            <div className="dp-sheet-sec">Filter</div>
            {filterUI}
            <div className="dp-sheet-sec">Aktionen</div>
            <div className="dp-sheet-list">
              {actions.filter((a) => !actPop || !a.primary).map((a) => (
                <button
                  key={a.id}
                  type="button"
                  role={actPop ? 'menuitem' : undefined}
                  className={`dp-sheet-item ${a.primary ? 'primary' : ''}`}
                  onClick={() => {
                    setDlg(null);
                    setTimeout(a.run, 30);
                  }}
                >
                  <span className="dp-sheet-ic">
                    <Icon name={a.icon} className={a.icon === 'travel' ? 'ic-fill' : ''} />
                  </span>
                  <span className="dp-sheet-txt">
                    <b>{a.label}</b>
                    <small>{a.desc}</small>
                  </span>
                  <Icon name="chev" className="dp-sheet-chev" />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/* ======================= Aktionsmenü „⋯“ eines Eintrags ======================= */
interface MenuItem {
  label: string;
  icon?: string;
  danger?: boolean;
  run: () => void;
}
function EntryMenu({ items }: { items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  /* Menü hängt (wie bisher) direkt am <body>, damit es nicht von Kalenderzellen abgeschnitten wird */
  useLayoutEffect(() => {
    if (!open || !btn.current || !menu.current) return;
    const r = btn.current.getBoundingClientRect(),
      m = menu.current,
      h = m.offsetHeight,
      w = m.offsetWidth;
    m.style.top = Math.max(8, Math.min(window.innerHeight - h - 8, r.bottom + 4)) + 'px';
    m.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w)) + 'px';
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || menu.current?.contains(t)) return;
      close();
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && close();
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('keydown', key);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('keydown', key);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);
  /* Keine Aktion erlaubt → keine drei Punkte */
  if (!items.length) return null;
  return (
    <div className={`duty-actions ${open ? 'open' : ''}`} ref={ref} onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
      <button ref={btn} type="button" className="duty-actions-sum" aria-label="Dienstaktionen" title="Dienstaktionen" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        ⋯
      </button>
      {open &&
        createPortal(
          <div ref={menu} className="duty-actions-menu" role="menu" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
            {items.map((it) => (
              <button
                key={it.label}
                type="button"
                role="menuitem"
                className={it.danger ? 'danger-text' : ''}
                onClick={() => {
                  setOpen(false);
                  it.run();
                }}
              >
                {it.icon && <Icon name={it.icon} />}
                {it.label}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}

/* ======================= Team-Ansicht / Mein Team ======================= */
function TeamMatrix(props: {
  dates: string[];
  ws: Date;
  shownTeams: ReturnType<typeof useApp>['data']['teams'];
  isDuty: boolean;
  today: string;
  member: string;
  onlyConflicts: boolean;
  dayEntries: (d: string) => Item[];
  dayCard: (a: Item) => ReactNode;
  agendaCard: (a: Item) => ReactNode;
  notesStrip: (date: string, opt?: { emp?: string; team?: boolean; personal?: boolean; cls?: string }) => ReactNode;
  cellCtx: (e: React.MouseEvent, date: string, emp?: string, team?: string) => void;
  colorOf: (a: Entry) => string;
  holTag: (d: string, cls?: string) => ReactNode;
  holCls: (d: string) => string;
  dropProps: (date: string, emp?: string) => object;
  dropCls: (date: string, emp?: string) => string;
  rangeProps?: (date: string, emp?: string, team?: string) => object;
  inRange?: (date: string, emp?: string) => boolean;
  cellCls?: (date: string, emp?: string, team?: string) => string;
  mobileDate: string;
  onSelectDay: (d: string) => void;
  onQuickAdd: (team: string, emp: string, date: string) => void;
  conflicts: Set<string>;
  visible: Entry[];
  wpFor: (a: Entry) => Entry | null;
  sortable: boolean;
  monthMode?: boolean;
  /** Alle Teammitglieder zeigen, auch ohne Eintrag (Bereitschaft „Mein Team“) */
  allMembers?: boolean;
}) {
  const { ctx, data, user, prefs, setPrefs, f, teamColor } = useApp();
  const { dates, ws, shownTeams, isDuty, today, member, onlyConflicts, dayEntries, dayCard, agendaCard, notesStrip, holTag, holCls, dropProps, dropCls } = props;
  const editArea = isDuty ? 'Dienstplan' : 'Bereitschaft';
  const isWork = (a: Item) => (isDuty ? a.kind === 'Dienstplan' && !(a as Entry).isAbsence : a.kind === 'Bereitschaft');
  const sbOn = (team: string, date: string) => data.entries.find((a) => a.kind === 'Bereitschaft' && a.team === team && a.date === date);
  /* Tage, an denen für die Person schon eine Notiz steht (Monatsansicht Team: dann kein Notiz-Symbol beim Darüberfahren) */
  const noteAt = useMemo(() => new Set(data.entries.filter((a) => a.kind === 'Notiz').map((a) => a.employee + '|' + a.date)), [data.entries]);
  const W = f.weekdays;
  const [dragMember, setDragMember] = useState<{ team: string; id: string } | null>(null);
  /* Ziel beim Umsortieren: vor oder nach welcher Person die gezogene Person landet (wird als Linie angezeigt) */
  const [dropAt, setDropAt] = useState<{ id: string; after: boolean } | null>(null);
  const endMemberDrag = () => {
    setDragMember(null);
    setDropAt(null);
  };
  const reorder = (teamId: string, fromId: string, toId: string, after = false) => {
    const t = data.teams.find((x) => x.id === teamId);
    if (!t || fromId === toId) return;
    const ids = orderedMembers(t, data.staff, prefs.memberOrder[teamId]).map((p) => p.id);
    const i = ids.indexOf(fromId);
    if (i < 0) return;
    ids.splice(i, 1);
    const j = ids.indexOf(toId);
    if (j < 0) return;
    ids.splice(after ? j + 1 : j, 0, fromId);
    setPrefs({ memberOrder: { ...prefs.memberOrder, [teamId]: ids } });
  };
  const rows: ReactNode[] = [];
  shownTeams.forEach((t) => {
    const all = orderedMembers(t, data.staff, prefs.memberOrder[t.id]);
    let members = member === 'Alle Mitarbeiter' ? all : all.filter((p) => p.name === member);
    if (onlyConflicts) members = members.filter((p) => dates.some((d) => dayEntries(d).some((a) => a.employee === p.name)));
    /* Bereitschaft: nur Mitarbeiter, die im Zeitraum wirklich Bereitschaft haben – außer in „Mein Team“ */
    if (!isDuty && !props.allMembers) members = members.filter((p) => dates.some((d) => data.entries.some((a) => a.kind === 'Bereitschaft' && a.employee === p.name && a.team === t.name && a.date === d)));
    if (!members.length) return;
    const color = teamColor(t),
      manage = canManageTeam(ctx, t.name) && canEdit(ctx, editArea);
    if (shownTeams.length > 1 || (isDuty && hasMinStaff(t)))
      rows.push(
        <div className="tm-row tm-team" key={'t' + t.id}>
          <div className="tm-name">
            <Dot color={color} />
            <b>{t.name}</b>
            <small>{all.length} Mitarbeiter</small>
          </div>
          {dates.map((date) => {
            if (!isDuty) {
              return sbOn(t.name, date) ? (
                <div key={date} className={`tm-cov tm-cov-blank ${date === today ? 'today' : ''}`} />
              ) : (
                <div key={date} className={`tm-cov ${date === today ? 'today' : ''}`}>
                  {manage ? (
                    <button type="button" className="sb-gap" title="Unbesetzt – jetzt einteilen" onClick={() => props.onQuickAdd(t.name, '', date)}>
                      <Icon name="alert" />
                      Lücke
                    </button>
                  ) : (
                    <span className="sb-gap">
                      <Icon name="alert" />
                      Lücke
                    </span>
                  )}
                </div>
              );
            }
            const c = all.filter((p) => data.entries.some((a) => a.date === date && a.employee === p.name && a.kind === 'Dienstplan' && !a.isAbsence)).length;
            const pct = all.length ? Math.round((c / all.length) * 100) : 0;
            const need = minStaffOn(t, date);
            const under = !!need && !isHoliday(date) && staffedOn(data.entries, t, data.staff, date) < need;
            return (
              <div key={date} className={`tm-cov ${date === today ? 'today' : ''}${under ? ' under' : ''}${props.monthMode && day(date).getDay() === 1 ? ' wk-start' : ''}`} title={need ? `${under ? 'Unterbesetzt – ' : ''}${staffedOn(data.entries, t, data.staff, date)} im Dienst · Mindestbesetzung ${need}` : undefined}>
                {under ? <Icon name="alert" /> : (
                  <span className="cov-bar">
                    <i style={{ width: `${pct}%` }} className={pct >= 80 ? 'ok' : pct >= 50 ? 'mid' : 'low'} />
                  </span>
                )}
                {c}/{all.length}
                {need ? <small className="tm-min">mind. {need}</small> : null}
              </div>
            );
          })}
        </div>,
      );
    members.forEach((p) => {
      const ord = props.sortable && all.length > 1;
      rows.push(
        <div
          className={`tm-row${dragMember?.id === p.id ? ' tm-dragging' : ''}${dropAt?.id === p.id && dragMember && dragMember.id !== p.id ? (dropAt.after ? ' tm-drop-after' : ' tm-drop-before') : ''}`}
          key={t.id + p.id}
          onDragOver={(e) => {
            if (!ord || !dragMember || dragMember.team !== t.id) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            const r = e.currentTarget.getBoundingClientRect();
            const after = e.clientY > r.top + r.height / 2;
            if (dropAt?.id !== p.id || dropAt.after !== after) setDropAt({ id: p.id, after });
          }}
          onDrop={(e) => {
            const v = e.dataTransfer.getData('application/x-member');
            if (!v) return;
            e.preventDefault();
            const [tid, pid] = v.split('|');
            if (tid === t.id) reorder(t.id, pid, p.id, dropAt?.id === p.id ? dropAt.after : false);
            endMemberDrag();
          }}
        >
          <div
            className={`tm-name tm-person ${ord ? 'tm-draggable' : ''}`}
            draggable={ord}
            title={ord ? 'Ziehen, um die Reihenfolge zu ändern' : undefined}
            onDragStart={(e) => {
              if (!ord) return;
              setDragMember({ team: t.id, id: p.id });
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('application/x-member', t.id + '|' + p.id);
            }}
            onDragEnd={endMemberDrag}
          >
            {ord && (
              <span className="tm-grip" aria-hidden="true">
                ⋮⋮
              </span>
            )}
            <Avatar name={p.name} color={color} size={32} />
            <div>
              <b>{p.name}</b>
              {/* Rolle und Stunden pro Woche nicht mehr anzeigen – nur im Monat die Anzahl der Dienste */}
              {props.monthMode && <small>{`${dates.filter((dt) => dayEntries(dt).some((a) => a.employee === p.name && isWork(a))).length} ${isDuty ? 'Dienste im Monat' : 'Bereitschaften'}`}</small>}
            </div>
          </div>
          {dates.map((date) => {
            const items = dayEntries(date).filter((a) => a.employee === p.name);
            const work = items.find(isWork) as Entry | undefined;
            const wkEnd = [0, 6].includes(day(date).getDay());
            return (
              <div
                key={date}
                className={`tm-cell ${date === today ? 'today' : ''}${holCls(date)}${wkEnd ? ' is-weekend' : ''}${props.monthMode && day(date).getDay() === 1 ? ' wk-start' : ''}${work ? ' has-work' : ''}${dropCls(date, p.name)}${props.inRange?.(date, p.name) ? ' workplace-range-selected' : ''}${props.cellCls?.(date, p.name, t.name) || ''}${noteAt.has(p.name + '|' + date) ? ' has-note' : ''}`}
                style={work ? ({ '--cell-color': props.colorOf(work) } as CSSProperties) : undefined}
                data-calendar-day={date}
                data-emp={p.name}
                data-team={t.name}
                {...dropProps(date, p.name)}
                {...(props.rangeProps && (manage || (p.id === user.id && selfEditAllowed(ctx, t.name, editArea))) ? props.rangeProps(date, p.name, t.name) : {})}
                onContextMenu={(e) => props.cellCtx(e, date, p.name, t.name)}
              >
                {notesStrip(date, { emp: p.name, cls: 'dn-tm' })}
                {items.map((a) => dayCard(a))}
                {/* Team-Ansichten (Woche und Monat): kein „+“ – Eintragen über „Eintrag erstellen“ oder Rechtsklick */}
              </div>
            );
          })}
        </div>,
      );
    });
  });

  /* Handy: Wochenübersicht + Details zum gewählten Tag */
  const selDay = props.mobileDate && dates.includes(props.mobileDate) ? props.mobileDate : dates.includes(today) ? today : dates[0];
  /* Kompakte Wochenübersicht je Team (wie bisher): Abdeckung pro Tag, je Person ein Feld mit Dienstkürzel */
  const abbr = (a: Entry) => (a.isAbsence ? (String(a.shift || '').charAt(0).toUpperCase() || 'A') + (a.approval === 'pending' ? '?' : '') : a.kind === 'Dienstplan' && a.start && a.end && teamSettings(data.teams.find((t) => t.name === a.team)).dutyLabel === 'time' ? compactTime(a.start, a.end) : shiftCode(a.shift));
  const legendMap = new Map<string, string>();
  const tileFor = (items: Entry[]) => {
    const duty = items.find((a) => a.kind === 'Dienstplan' && !a.isAbsence),
      abs = items.find((a) => a.isAbsence),
      sb = items.find((a) => a.kind === 'Bereitschaft'),
      wp = items.find((a) => a.kind === 'Arbeitsort') || (duty && props.wpFor(duty)),
      nt = items.find((a) => a.kind === 'Notiz');
    const main = abs || duty;
    const out: ReactNode[] = [];
    if (main) {
      legendMap.set(abbr(main), main.shift);
      out.push(
        <span key="m" className={`mt-tile ${abs ? 'is-absence' : ''} ${props.conflicts.has(main.id) ? 'is-conflict' : ''}`} style={{ '--shift-color': props.colorOf(main), '--shift-fg': readableOn(props.colorOf(main)) } as CSSProperties}>
          {abbr(main)}
        </span>,
      );
    } else if (sb) {
      out.push(
        <span key="s" className="mt-tile is-standby" style={{ '--shift-color': props.colorOf(sb) } as CSSProperties}>
          ◷
        </span>,
      );
    } else out.push(<span key="e" className="mt-empty" />);
    if (sb) out.push(<i key="sb" className="mt-sb" style={{ '--c': props.colorOf(sb) } as CSSProperties} title="Bereitschaft" />);
    if (wp)
      out.push(
        <i key="wp" className={`mt-wp ${wp.shift === 'Homeoffice' ? 'is-home' : 'is-office'}`} title={wp.shift} aria-label={`Arbeitsort: ${wp.shift}`}>
          <Icon name={wp.shift === 'Homeoffice' ? 'home' : 'work'} />
        </i>,
      );
    if (nt)
      out.push(
        <i key="nt" className="mt-note" title="Notiz – antippen zeigt sie unten" aria-label="Notiz vorhanden">
          <Icon name="chat" />
        </i>,
      );
    return out;
  };
  const [focusEmp, setFocusEmp] = useState('');
  useEffect(() => {
    if (!focusEmp) return;
    const card = [...document.querySelectorAll<HTMLElement>('[data-emp-card]')].find((c) => c.dataset.empCard === focusEmp);
    card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [focusEmp, selDay]);
  const mWeek = shownTeams.map((t) => {
    const all = orderedMembers(t, data.staff, prefs.memberOrder[t.id]);
    const members = member === 'Alle Mitarbeiter' ? all : all.filter((p) => p.name === member);
    if (!members.length) return null;
    const color = teamColor(t);
    const cov = (date: string) => (!isDuty ? (sbOn(t.name, date) ? 1 : 0) : all.filter((p) => data.entries.some((a) => a.date === date && a.employee === p.name && a.kind === 'Dienstplan' && !a.isAbsence)).length);
    return (
      <div className="mt-team" key={t.id}>
        <div className="mt-team-name">
          <Dot color={color} />
          {t.name}
        </div>
        <div className="mt-grid cal-cols" style={{ '--cols': dates.length } as CSSProperties}>
          <span className="mt-corner" />
          {dates.map((date) => {
            const c = cov(date),
              pct = all.length ? c / all.length : 0;
            return (
              <button key={date} type="button" className={`mt-cov ${date === selDay ? 'sel' : ''} ${isDuty ? (pct >= 0.8 ? 'ok' : pct >= 0.5 ? 'mid' : 'low') : c ? 'ok' : 'low'}`} onClick={() => { setFocusEmp(''); props.onSelectDay(date); }}>
                {isDuty ? `${c}/${all.length}` : c ? '✓' : '!'}
              </button>
            );
          })}
          {members.map((p) => {
            const short = p.name.split(' ');
            return (
              <Fragment key={p.id}>
                <span className="mt-name">
                  {short[0]} {(short[1] || '').charAt(0)}.
                </span>
                {dates.map((date) => (
                  <button
                    key={date}
                    type="button"
                    className={`mt-cell ${date === selDay ? 'sel' : ''} ${date === today ? 'is-today' : ''}`}
                    aria-label={`${p.name} ${date}`}
                    onClick={() => {
                      setFocusEmp(p.name);
                      props.onSelectDay(date);
                    }}
                  >
                    {tileFor(props.visible.filter((a) => a.date === date && a.employee === p.name))}
                  </button>
                ))}
              </Fragment>
            );
          })}
        </div>
      </div>
    );
  });
  const legend = [...legendMap.entries()].slice(0, 8);
  return (
    <>
      <div className="team-matrix-scroll">
        <div className="team-matrix" style={{ '--cols': dates.length } as CSSProperties}>
          <div className="tm-row tm-head">
            <div className="tm-name">Mitarbeiter</div>
            {dates.map((date, i) => (
              <div key={date} className={`${date === today ? 'today' : ''}${[0, 6].includes(day(date).getDay()) ? ' is-weekend' : ''}${holCls(date)}${props.monthMode && day(date).getDay() === 1 ? ' wk-start' : ''}`} data-calendar-day={date} onContextMenu={(e) => props.cellCtx(e, date)} title={props.monthMode ? `${W[(day(date).getDay() + 6) % 7]} ${f.fmtShort(day(date))} · KW ${isoWeek(day(date))}` : undefined}>
                {props.monthMode ? (
                  <>
                    {W[(day(date).getDay() + 6) % 7]}
                    <b>{day(date).getDate()}</b>
                  </>
                ) : (
                  /* Tag und Datum in einer Zeile, z. B. „Mi, 16.12.“ */
                  <b className="tm-dl">
                    {W[i]}, {f.fmtShort(day(date))}
                  </b>
                )}
                {holTag(date, 'hol-tm')}
              </div>
            ))}
          </div>
          {/* Eigene Zeile für Teamnotizen (auch wenn leer – „+ Notiz“ beim Darüberfahren) */}
          {isDuty && !onlyConflicts && (
            <div className="tm-row tm-tn-row">
              <div className="tm-name tm-tn-label">Teamnotiz</div>
              {dates.map((date) => (
                <div key={'tn' + date} className={`tm-tn${date === today ? ' today' : ''}${[0, 6].includes(day(date).getDay()) ? ' is-weekend' : ''}${holCls(date)}`} data-calendar-day={date} onContextMenu={(e) => props.cellCtx(e, date)}>
                  {notesStrip(date, { team: true, personal: false, cls: 'dn-tm-head' })}
                </div>
              ))}
            </div>
          )}
          {rows.length ? rows : <div className="empty-note">{onlyConflicts ? 'Keine Konflikte in dieser Woche. 🎉' : 'Keine Mitarbeiter für diesen Filter.'}</div>}
        </div>
      </div>
      <div className="mobile-team-view">
        <div className="mt-head">
          <b>Wochenübersicht</b>
          <small>Tippe auf einen Tag oder ein Feld, um Details zu sehen.</small>
        </div>
        <div className="mt-days cal-cols" style={{ '--cols': dates.length } as CSSProperties}>
          <span className="mt-corner" />
          {dates.map((date, i) => (
            <button key={date} type="button" className={`mt-day ${date === selDay ? 'sel' : ''} ${date === today ? 'is-today' : ''}${holCls(date)}`} onClick={() => props.onSelectDay(date)}>
              <small>{W[i]}</small>
              <b>{day(date).getDate()}</b>
            </button>
          ))}
        </div>
        {mWeek.some(Boolean) ? mWeek : <div className="empty-note">Keine Mitarbeiter für diesen Filter.</div>}
        <div className="mt-legend">
          {legend.map(([k, v]) => (
            <span key={k}>
              <b>{k}</b> {v}
            </span>
          ))}
          <span>
            <i className="mt-sb" style={{ '--c': '#159da8' } as CSSProperties} /> Bereitschaft
          </span>
          <span>
            <Icon name="home" className="mt-lg-ic" /> Homeoffice
          </span>
          <span>
            <Icon name="work" className="mt-lg-ic" /> Büro
          </span>
          <span>
            <i className="mt-lg-note" /> Notiz
          </span>
          <span>
            <span className="mt-tile is-absence mini">U</span> Abwesenheit
          </span>
        </div>
        <div className="md-heading">
          <b>{f.fmtWithWeekday(day(selDay))}</b>
        </div>
        {holTag(selDay, 'hol-mobile')}
        {notesStrip(selDay, { team: true, personal: false, cls: 'dn-mobile' })}
        {shownTeams.map((t) => {
          const all = orderedMembers(t, data.staff, prefs.memberOrder[t.id]);
          const members = member === 'Alle Mitarbeiter' ? all : all.filter((p) => p.name === member);
          if (!members.length) return null;
          const color = teamColor(t);
          const manage = canManageTeam(ctx, t.name) && canEdit(ctx, editArea);
          const c = isDuty ? all.filter((p) => data.entries.some((a) => a.date === selDay && a.employee === p.name && a.kind === 'Dienstplan' && !a.isAbsence)).length : 0;
          const need = isDuty && !isHoliday(selDay) ? minStaffOn(t, selDay) : 0;
          const under = !!need && staffedOn(data.entries, t, data.staff, selDay) < need;
          const selSb = !isDuty && sbOn(t.name, selDay);
          return (
            <div className="md-team" key={t.id}>
              <div className="md-team-head">
                <span>
                  <Dot color={color} />
                  <b>{t.name}</b>
                </span>
                {isDuty ? (
                  <span className={`md-cov ${under ? 'low' : c / all.length >= 0.8 ? 'ok' : c / all.length >= 0.5 ? 'mid' : 'low'}`} title={need ? `Mindestbesetzung ${need}` : undefined}>
                    {under && <Icon name="alert" />}
                    {c}/{all.length}
                    {need ? ` · mind. ${need}` : ''}
                  </span>
                ) : selSb ? (
                  <span className="md-cov ok">{selSb.employee}</span>
                ) : (
                  <span className="md-cov low">Lücke</span>
                )}
              </div>
              {members.map((p) => {
                const items = dayEntries(selDay).filter((a) => a.employee === p.name);
                const has = items.some(isWork) || (!isDuty && !!selSb);
                return (
                  <div className={`md-person${focusEmp === p.name ? ' focus' : ''}`} key={p.id} data-emp-card={p.name}>
                    <div className="md-person-head">
                      <Avatar name={p.name} color={color} size={32} />
                      <div>
                        <b>{p.name}</b>
                        <small>{t.leaderId === p.id ? 'Teamleiter' : t.deputyId === p.id ? 'Stellvertretung' : 'Mitarbeiter'}</small>
                      </div>
                      {(manage || (p.id === user.id && selfEditAllowed(ctx, t.name, editArea))) && !has && (
                        <button type="button" className="btn small" onClick={() => props.onQuickAdd(t.name, p.name, selDay)}>
                          {isDuty ? '＋ Dienst' : '＋ Bereitschaft'}
                        </button>
                      )}
                    </div>
                    {items.length ? (
                      <div className="md-entries">
                        {items.map((a) => agendaCard(a))}
                      </div>
                    ) : (
                      <div className="md-free">Kein Eintrag</div>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </>
  );
}

/* ======================= Bereitschaft: Kontakt-Popup ======================= */
function StandbyContact({ id, onClose }: { id: string; onClose: () => void }) {
  const { data, f, teamColor } = useApp();
  const a = data.entries.find((x) => x.id === id);
  if (!a) return null;
  const p = data.staff.find((x) => x.name === a.employee);
  const num = p?.phone || '',
    mail = p?.email || '',
    c = teamColor(a.team);
  const now = new Date(),
    hm = now.toTimeString().slice(0, 5);
  const svc = standbyTimeByName(data.standbyTimes, data.teams, a.shift, a.team)?.service;
  const active = a.date === isoDate(now) && (!a.start || !a.end || (a.end > a.start ? hm >= a.start && hm < a.end : hm >= a.start || hm < a.end));
  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal wp-modal sbc-modal" role="dialog" aria-modal="true">
        <div className="wp-head">
          <span className="wp-head-icon">
            <Icon name="moon" />
          </span>
          <div>
            <h2>Bereitschaft kontaktieren</h2>
            <p className="small muted">
              {a.shift || 'Bereitschaft'} · {f.fmtWithWeekday(day(a.date))}
            </p>
          </div>
          <button type="button" className="icon-btn" aria-label="Schließen" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="wp-form">
          <div className="wp-field">
            <span className="wp-label">Person</span>
            <div className="sbc-person">
              <Avatar name={a.employee} color={c} size={40} />
              <span>
                <b>{a.employee}</b>
                <small>
                  <Dot color={c} />
                  {a.team}
                </small>
              </span>
              {active && <span className="pill sbc-live">● Jetzt in Bereitschaft</span>}
            </div>
          </div>
          {svc && (
            <div className="wp-field">
              <span className="wp-label">Service</span>
              <div className="sbc-value">
                <Icon name="build" />
                <b>{svc}</b>
              </div>
            </div>
          )}
          <div className="wp-field">
            <span className="wp-label">Zeit</span>
            <div className="sbc-value">
              <Icon name="clock" />
              <b>{a.start && a.end ? tRange(a) + ' Uhr' : isVariableStandby(a) ? 'variabel' : 'ganztägig'}</b>
            </div>
          </div>
          <div className="wp-field">
            <span className="wp-label">Bereitschaftsnummer</span>
            <div className="sbc-value">
              <Icon name="phone" />
              <b className={num ? '' : 'muted'}>{num || 'nicht hinterlegt'}</b>
              {num && (
                <a className="sbc-num-teams" href={`https://teams.microsoft.com/l/call/0/0?users=4:${encodeURIComponent(num.replace(/[^\d+]/g, ''))}`} target="_blank" rel="noopener noreferrer" title={`Bereitschaftsnummer ${num} über Microsoft Teams anrufen`}>
                  über Teams wählen
                </a>
              )}
            </div>
          </div>
          {(!num || !mail) && (
            <small className="wp-note">
              {!num ? 'Keine Bereitschaftsnummer hinterlegt. ' : ''}
              {!mail ? 'Keine E-Mail für Teams hinterlegt.' : ''}
            </small>
          )}
          <div className="btn-row modal-actions wp-actions">
            <span className="wp-actions-right">
              {/* Person direkt in Microsoft Teams anrufen */}
              {mail ? (
                <a className="btn sbc-teams" href={`https://teams.microsoft.com/l/call/0/0?users=${encodeURIComponent(mail)}`} target="_blank" rel="noopener noreferrer">
                  <Icon name="chat" />
                  In Teams anrufen
                </a>
              ) : (
                <span className="btn sbc-teams is-off" aria-disabled="true" title="Keine E-Mail für Teams hinterlegt">
                  <Icon name="chat" />
                  In Teams anrufen
                </span>
              )}
              {/* Bereitschaftsnummer anrufen (Telefon) */}
              {num ? (
                <a className="btn primary sbc-call" href={`tel:${num.replace(/[^\d+]/g, '')}`}>
                  <Icon name="phone" />
                  Bereitschaftsnummer anrufen
                </a>
              ) : (
                <span className="btn primary sbc-call is-off" aria-disabled="true" title="Keine Bereitschaftsnummer hinterlegt">
                  <Icon name="phone" />
                  Bereitschaftsnummer anrufen
                </span>
              )}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}


/* Sofort erscheinende Beschriftung für Elemente mit data-tip (fixiert, wird nicht von Zellen abgeschnitten).
   Einträge liefern zusätzlich data-tip-card (JSON) → aufgeräumte Karte mit Kopf und Zeilen. */
type TipCard = { t: string; s: string; c: string; r: [string, string, string][]; f: [string, string][] };
function HoverTip() {
  const [tip, setTip] = useState<{ text: string; card: TipCard | null; x: number; top: number; bottom: number } | null>(null);
  useEffect(() => {
    const over = (e: MouseEvent) => {
      const tg = e.target as HTMLElement | null;
      // Notiz-Symbol (eigene Vorschau) und ⋯-Menü ohne Beschriftung der Karte
      if (tg?.closest?.('[data-notes-open],.duty-actions')) return setTip(null);
      const el = tg?.closest?.('[data-tip],[data-tip-card]') as HTMLElement | null;
      if (!el) return setTip(null);
      /* Ein eigenes data-tip (z. B. Bereitschafts-Kürzel) innerhalb der Karte hat Vorrang */
      const own = tg?.closest?.('[data-tip]') as HTMLElement | null;
      let card: TipCard | null = null;
      if (el.dataset.tipCard && (!own || own === el)) {
        try {
          card = JSON.parse(el.dataset.tipCard);
        } catch {
          card = null;
        }
      }
      const src = card ? el : own || el;
      const r = src.getBoundingClientRect();
      setTip((prev) => (prev && prev.text === (src.dataset.tip || '') && prev.top === r.top && prev.x === r.left + r.width / 2 ? prev : { text: src.dataset.tip || '', card, x: r.left + r.width / 2, top: r.top, bottom: r.bottom }));
    };
    const hide = () => setTip(null);
    document.addEventListener('mouseover', over);
    window.addEventListener('scroll', hide, true);
    document.addEventListener('pointerdown', hide);
    return () => {
      document.removeEventListener('mouseover', over);
      window.removeEventListener('scroll', hide, true);
      document.removeEventListener('pointerdown', hide);
    };
  }, []);
  /* Nach dem Messen: über dem Element, sonst darunter; seitlich immer ganz im Fenster */
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; below: boolean } | null>(null);
  useLayoutEffect(() => {
    if (!tip || !ref.current) return setPos(null);
    const w = ref.current.offsetWidth,
      h = ref.current.offsetHeight,
      pad = 8,
      gap = 8;
    const below = tip.top - h - gap < pad;
    const top = below ? Math.min(tip.bottom + gap, window.innerHeight - h - pad) : tip.top - h - gap;
    setPos({ left: Math.min(Math.max(tip.x - w / 2, pad), window.innerWidth - w - pad), top, below });
  }, [tip]);
  if (!tip || (!tip.text && !tip.card)) return null;
  const style = { left: pos?.left ?? -9999, top: pos?.top ?? -9999, transform: 'none' } as CSSProperties;
  if (tip.card) {
    const k = tip.card;
    return (
      <div ref={ref} className={`dp-hover-card${pos?.below ? ' below' : ''}`} role="tooltip" style={{ ...style, ['--tc' as string]: k.c }}>
        <div className="hc-head">
          <i className="hc-bar" />
          <span className="hc-av">{k.t.split(/\s+/).map((x) => x[0]).join('').slice(0, 2).toUpperCase()}</span>
          <span className="hc-title">
            <b>{k.t}</b>
            <small>{k.s}</small>
          </span>
        </div>
        {k.r.length > 0 && (
          <div className="hc-rows">
            {k.r.map(([ic, label, val]) => (
              <div className={`hc-row${label === 'Service' ? ' is-svc' : ''}`} key={label + val}>
                <Icon name={ic} />
                <span className="hc-l">{label}</span>
                <span className="hc-v">{val}</span>
              </div>
            ))}
          </div>
        )}
        {k.f.length > 0 && (
          <div className="hc-flags">
            {k.f.map(([kind, t]) => (
              <span key={t} className={`hc-flag ${kind}`}>
                {t}
              </span>
            ))}
          </div>
        )}
      </div>
    );
  }
  return (
    <div ref={ref} className="dp-hover-tip" role="tooltip" style={style}>
      {tip.text}
    </div>
  );
}

/* ======================= Rechtsklick-Menü ======================= */
function CtxMenu({ x, y, title, items, onClose }: { x: number; y: number; title: string; items: CtxItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    const w = m.offsetWidth,
      h = m.offsetHeight;
    setPos({ left: Math.max(8, Math.min(x, window.innerWidth - w - 8)), top: Math.max(8, Math.min(y, window.innerHeight - h - 8)) });
    m.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }, [x, y]);
  useEffect(() => {
    const down = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const btns = [...(ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') || [])];
        const i = btns.indexOf(document.activeElement as HTMLButtonElement);
        btns[(i + (e.key === 'ArrowDown' ? 1 : -1) + btns.length) % btns.length]?.focus();
      }
    };
    const ctx = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('keydown', key, true);
    document.addEventListener('contextmenu', ctx, true);
    window.addEventListener('scroll', onClose, true);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('keydown', key, true);
      document.removeEventListener('contextmenu', ctx, true);
      window.removeEventListener('scroll', onClose, true);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose]);
  return createPortal(
    <div ref={ref} className="ctx-menu" role="menu" aria-label={title} style={pos ? { left: pos.left, top: pos.top } : { left: x, top: y, visibility: 'hidden' }} onContextMenu={(e) => e.preventDefault()}>
      <div className="ctx-title">{title}</div>
      {items.map((it, i) => (
        <Fragment key={i}>
          {it.sep && i > 0 && <div className="ctx-sep" role="separator" />}
          <button
            type="button"
            role="menuitem"
            className={`ctx-item${it.danger ? ' danger' : ''}${it.primary ? ' primary' : ''}`}
            disabled={it.disabled || !it.run}
            onClick={() => {
              onClose();
              it.run?.();
            }}
          >
            <span className="ctx-ic">{it.icon && <Icon name={it.icon} />}</span>
            <span className="ctx-label">{it.label}</span>
            {it.hint && <kbd>{it.hint}</kbd>}
          </button>
        </Fragment>
      ))}
    </div>,
    document.body,
  );
}

/* Popup nach dem Ziehen über mehrere Tage: Arbeitsort (Büro/Homeoffice) – wer den Dienstplan bearbeiten darf, kann oben auf „Dienst“ wechseln */
/** Urlaub freigeben oder ablehnen (Teamleitung/Stellvertretung) */
function VacationDecideDialog({ entry, onClose }: { entry: Entry; onClose: () => void }) {
  const { data, f, run } = useApp();
  const team = data.teams.find((t) => t.name === entry.team);
  const [msg, setMsg] = useState(teamSettings(team).vacationApprovedMsg);
  const [removeDuties, setRemoveDuties] = useState(true);
  /* zusammenhängender Zeitraum des Antrags */
  const all = data.entries.filter((x) => x.approval === 'pending' && x.employee === entry.employee && x.shift === entry.shift).sort((x, y) => x.date.localeCompare(y.date));
  const i0 = all.findIndex((x) => x.id === entry.id);
  let lo = i0,
    hi = i0;
  const gap = (x: string, y: string) => Math.round((day(y).getTime() - day(x).getTime()) / 864e5);
  while (lo > 0 && gap(all[lo - 1].date, all[lo].date) <= 3) lo--;
  while (hi < all.length - 1 && gap(all[hi].date, all[hi + 1].date) <= 3) hi++;
  const runDays = all.slice(lo, hi + 1);
  const dates = new Set(runDays.map((x) => x.date));
  const duties = data.entries.filter((x) => x.employee === entry.employee && x.kind === 'Dienstplan' && !x.isAbsence && dates.has(x.date)).sort((x, y) => x.date.localeCompare(y.date));
  const span = `${f.fmtShortWd(day(runDays[0].date))}${runDays.length > 1 ? ' – ' + f.fmtShortWd(day(runDays[runDays.length - 1].date)) : ''}`;
  const decide = async (approve: boolean) => {
    const r = await run(decideVacation({ id: entry.id, approve, message: msg, removeDuties }));
    if (r.ok) onClose();
  };
  return (
    <Modal
      title={`${entry.shift} freigeben?`}
      sub={`${entry.employee} · ${span} (${runDays.length} ${runDays.length === 1 ? 'Tag' : 'Tage'})${entry.note ? ' · ' + entry.note : ''}`}
      icon="travel"
      className="vac-modal"
      onClose={onClose}
      onSubmit={() => decide(true)}
      footer={
        <>
          <button type="button" className="btn ghost danger-text" onClick={() => decide(false)}>
            Ablehnen
          </button>
          <span className="wp-actions-right">
            <button type="button" className="btn" onClick={onClose}>
              Später
            </button>
            <button type="submit" className="btn primary">
              <Icon name="check" />
              Freigeben
            </button>
          </span>
        </>
      }
    >
      {duties.length > 0 && (
        <div className="vac-duties">
          <b>In diesem Zeitraum eingetragene Dienste</b>
          <ul>
            {groupRuns(duties).map((g) => (
              <li key={g.from}>
                <span>{g.from === g.to ? f.fmtShortWd(day(g.from)) : `${f.fmtShortWd(day(g.from))} – ${f.fmtShortWd(day(g.to))}`}</span>
                <b>{g.label}</b>
              </li>
            ))}
          </ul>
          <div className={`vac-remove${removeDuties ? ' on' : ''}`} onClick={() => setRemoveDuties((v) => !v)}>
            <span className="vac-remove-txt">
              <b>Dienste beim Freigeben entfernen</b>
              <small>{removeDuties ? 'Die Dienste in diesem Zeitraum werden gelöscht.' : 'Die Dienste bleiben neben dem Urlaub stehen.'}</small>
            </span>
            <span onClick={(e) => e.stopPropagation()}>
              <Toggle on={removeDuties} label="Dienste beim Freigeben entfernen" onChange={setRemoveDuties} />
            </span>
          </div>
        </div>
      )}
      <label className="vac-msg">
        <span>Nachricht (erscheint beim Urlaub im Dienstplan)</span>
        <input type="text" value={msg} maxLength={200} onChange={(e) => setMsg(e.target.value)} />
      </label>
    </Modal>
  );
}

/** Rückfrage beim Ziehen auf einen belegten Tag: zwei Dienste tauschen? */
function SwapAskDialog({ a, b, vars, code, onClose, onYes }: { a: Entry; b: Entry; vars: (e: Entry) => CSSProperties; code: (e: Entry) => string; onClose: () => void; onYes: () => void }) {
  const { f } = useApp();
  const sb = a.kind === 'Bereitschaft';
  const card = (e: Entry, newDate: string) => (
    <div className="sx-card">
      <Avatar name={e.employee} size={40} />
      <b className="sx-name">{e.employee}</b>
      <span className="sx-shift" style={vars(e)}>
        <span className="sx-code">{code(e)}</span>
        {/* Dienstname, der selbst eine Uhrzeit ist, nicht doppelt zeigen */}
        {!/\d{1,2}:\d{2}/.test(e.shift) && <span className="sx-label">{e.shift}</span>}
      </span>
      <small className="sx-meta">
        {f.fmtShortWd(day(e.date))}
        {e.start && e.end ? ` · ${tRange(e)}` : ''}
      </small>
      {newDate !== e.date && <small className="sx-move">→ {f.fmtShortWd(day(newDate))}</small>}
    </div>
  );
  return (
    <Modal
      title={sb ? 'Bereitschaften tauschen?' : 'Dienste tauschen?'}
      sub={`${b.employee} ${sb ? 'hat an diesem Tag schon eine Bereitschaft' : 'hat an diesem Tag schon einen Dienst'}. Sollen die beiden ${sb ? 'Bereitschaften' : 'Dienste'} getauscht werden?`}
      icon="refresh"
      className="swap-ask-modal"
      onClose={onClose}
      onSubmit={onYes}
      footer={
        <>
          <span />
          <span className="wp-actions-right">
            <button type="button" className="btn" onClick={onClose}>
              Nein
            </button>
            <button type="submit" className="btn primary">
              <Icon name="refresh" />
              Ja, tauschen
            </button>
          </span>
        </>
      }
    >
      <div className="sx-pair">
        {card(a, b.date)}
        <span className="sx-arrows" aria-hidden="true">
          <Icon name="refresh" />
        </span>
        {card(b, a.date)}
      </div>
      <p className="sx-result">
        Danach: <b>{a.employee}</b> hat <b>{b.shift}</b>
        {a.date !== b.date ? ` am ${f.fmtShortWd(day(a.date))}` : ''}, <b>{b.employee}</b> hat <b>{a.shift}</b>
        {a.date !== b.date ? ` am ${f.fmtShortWd(day(b.date))}` : ''}.
      </p>
    </Modal>
  );
}

function RangeDialog({ area, from, to, emp, team, only, onClose }: { area: 'Dienstplan' | 'Bereitschaft'; from: string; to: string; emp?: string; team?: string; only?: string[]; onClose: () => void }) {
  const { ctx } = useApp();
  const canDuty = entryTeams(ctx, 'Dienstplan').length > 0;
  const [tab, setTab] = useState<'wp' | 'duty'>('wp');
  const head = canDuty ? (
    <div className="dlg-tabs" role="tablist" aria-label="Was eintragen?">
      <Segmented<'wp' | 'duty'> value={tab} options={[['wp', 'Büro / Homeoffice'], ['duty', 'Dienst']]} onChange={setTab} />
    </div>
  ) : undefined;
  return tab === 'duty' && canDuty ? (
    <DutyDialog area={area} head={head} modalClass={canDuty ? 'range-modal' : ''} preset={{ date: from, dateTo: to, only, ...(emp ? { employee: emp, team } : {}) }} onClose={onClose} />
  ) : (
    <WorkplaceDialog head={head} modalClass={canDuty ? 'range-modal' : ''} preset={{ from, to, type: 'Homeoffice', only, ...(emp ? { employee: emp } : {}) }} onClose={onClose} />
  );
}

/* Persönliche Reihenfolge der Teammitglieder – gilt für die Dienste in Tag, Woche, Monat und für die Team-Ansicht (nur für mich) */
function MemberOrderDialog({ teamIds, onClose }: { teamIds: string[]; onClose: () => void }) {
  const { data, prefs, setPrefs, toast, teamColor } = useApp();
  const teams = (teamIds.length ? data.teams.filter((t) => teamIds.includes(t.id)) : data.teams).filter((t) => t.memberIds.length > 1);
  const [teamId, setTeamId] = useState(teams[0]?.id || '');
  const [orders, setOrders] = useState<Record<string, string[]>>(() => Object.fromEntries(teams.map((t) => [t.id, orderedMembers(t, data.staff, prefs.memberOrder[t.id]).map((p) => p.id)])));
  /* Ziehen per Maus oder Finger: gezogene Person folgt dem Zeiger, eine Linie zeigt, wo sie eingefügt wird */
  const [drag, setDrag] = useState<{ id: string; y0: number; dy: number; min: number; max: number } | null>(null);
  const [dropIdx, setDropIdx] = useState<number | null>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const t = teams.find((x) => x.id === teamId);
  const ids = orders[teamId] || [];
  const nameOf = (id: string) => data.staff.find((p) => p.id === id)?.name || '';
  const setIds = (next: string[]) => setOrders({ ...orders, [teamId]: next });
  const others = (dragId: string) => [...(listRef.current?.querySelectorAll<HTMLElement>('.order-item') || [])].filter((el) => el.dataset.id !== dragId);
  const indexAt = (dragId: string, y: number) => {
    const els = others(dragId);
    const i = els.findIndex((el) => {
      const r = el.getBoundingClientRect();
      return y < r.top + r.height / 2;
    });
    return i < 0 ? els.length : i;
  };
  const lineTop = (() => {
    if (!drag || dropIdx === null || !listRef.current) return null;
    const els = others(drag.id);
    const top = listRef.current.getBoundingClientRect().top - listRef.current.scrollTop;
    if (!els.length) return 0;
    if (dropIdx < els.length) return els[dropIdx].getBoundingClientRect().top - top - 5;
    return els[els.length - 1].getBoundingClientRect().bottom - top + 3;
  })();
  const finish = () => {
    if (drag && dropIdx !== null) {
      const next = ids.filter((x) => x !== drag.id);
      next.splice(dropIdx, 0, drag.id);
      setIds(next);
    }
    setDrag(null);
    setDropIdx(null);
  };
  const moveKey = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    const next = [...ids];
    const [x] = next.splice(i, 1);
    next.splice(j, 0, x);
    setIds(next);
  };
  return (
    <Modal
      title="Reihenfolge der Mitarbeiter"
      sub="Nur für dich – so werden Dienste und Bereitschaften sowie die Zeilen in Team-Ansicht und „Mein Team“ sortiert."
      icon="users"
      className="order-modal"
      onClose={onClose}
      onSubmit={() => {
        setPrefs({ memberOrder: { ...prefs.memberOrder, ...orders } });
        toast('Reihenfolge gespeichert.');
        onClose();
      }}
      footer={<ModalActions onCancel={onClose} okLabel="Speichern" />}
    >
      {!teams.length ? (
        <p className="muted">In den angezeigten Teams gibt es nichts zu sortieren.</p>
      ) : (
        <>
          {teams.length > 1 && (
            <div className="order-teams">
              {teams.map((x) => (
                <button key={x.id} type="button" className={`chip${x.id === teamId ? ' active' : ''}`} style={{ '--team': teamColor(x) } as CSSProperties} onClick={() => setTeamId(x.id)}>
                  <Dot color={teamColor(x)} />
                  {x.name}
                </button>
              ))}
            </div>
          )}
          <div className="order-tools">
            <span className="muted">Zum Verschieben eine Person anfassen und ziehen</span>
            <button type="button" className="btn small ghost" onClick={() => setIds([...ids].sort((a, b) => nameOf(a).localeCompare(nameOf(b), 'de')))}>
              A–Z
            </button>
            <button type="button" className="btn small ghost" onClick={() => t && setIds(orderedMembers(t, data.staff, []).map((p) => p.id))}>
              Zurücksetzen
            </button>
          </div>
          <ol className={`order-list${drag ? ' is-dragging' : ''}`} ref={listRef}>
            {ids.map((id, i) => (
              <li
                key={id}
                data-id={id}
                tabIndex={0}
                aria-label={`${i + 1}. ${nameOf(id)} – mit Alt + Pfeiltasten verschieben`}
                className={`order-item${drag?.id === id ? ' dragging' : ''}`}
                style={drag?.id === id ? { transform: `translateY(${drag.dy}px)` } : undefined}
                onKeyDown={(e) => {
                  if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
                  e.preventDefault();
                  moveKey(i, e.key === 'ArrowUp' ? -1 : 1);
                }}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  /* Am Handy nur über den Griff, damit die Liste scrollbar bleibt */
                  if (e.pointerType === 'touch' && !(e.target as HTMLElement).closest('.order-grip')) return;
                  e.preventDefault();
                  try {
                    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                  } catch {
                    /* ohne Zeiger-Erfassung funktioniert das Ziehen trotzdem */
                  }
                  /* Nur innerhalb der Liste ziehen: nicht über die erste bzw. letzte Person hinaus */
                  const items = [...(listRef.current?.querySelectorAll<HTMLElement>('.order-item') || [])];
                  const me = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  const firstR = items[0]?.getBoundingClientRect(),
                    lastR = items[items.length - 1]?.getBoundingClientRect();
                  setDrag({ id, y0: e.clientY, dy: 0, min: firstR ? firstR.top - me.top : 0, max: lastR ? lastR.bottom - me.bottom : 0 });
                  setDropIdx(i);
                }}
                onPointerMove={(e) => {
                  if (drag?.id !== id) return;
                  setDrag({ ...drag, dy: Math.max(drag.min, Math.min(drag.max, e.clientY - drag.y0)) });
                  setDropIdx(indexAt(id, e.clientY));
                }}
                onPointerUp={() => drag?.id === id && finish()}
                onPointerCancel={() => {
                  setDrag(null);
                  setDropIdx(null);
                }}
              >
                <span className="order-grip" aria-hidden="true">⋮</span>
                <span className="order-n">{i + 1}</span>
                <Avatar name={nameOf(id)} color={t ? teamColor(t) : undefined} size={26} />
                <b>{nameOf(id)}</b>
              </li>
            ))}
            {lineTop !== null && <li className="order-drop-line" aria-hidden="true" style={{ top: lineTop }} />}
          </ol>
        </>
      )}
    </Modal>
  );
}

/* ======================= Endlos wischen (Handy) =======================
   Drei Seiten nebeneinander (vorher | jetzt | nachher). Die Leiste folgt dem Finger 1:1; beim Loslassen rastet sie auf
   der Nachbarseite ein (ab ¼ Breite oder schnellem Wisch) – danach wird neu aufgebaut, und es geht endlos weiter.
   Senkrechtes Scrollen bleibt unberührt (touch-action: pan-y). */
function SwipePager({ className = '', onPage, children }: { className?: string; onPage: (dir: 1 | -1) => void; children: (offset: -1 | 0 | 1) => ReactNode }) {
  const wrap = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const g = useRef<{ x: number; y: number; t: number; on: boolean; dead: boolean; dx: number } | null>(null);
  const busy = useRef(false);
  const moveTo = (px: number, anim: boolean) => {
    const t = track.current;
    if (!t) return;
    t.style.transition = anim ? 'transform .3s cubic-bezier(.22,.8,.26,1)' : 'none';
    t.style.transform = `translate3d(calc(-100% / 3 + ${px}px),0,0)`;
  };
  /* nach jedem Seitenwechsel ohne Animation wieder auf die Mitte */
  useLayoutEffect(() => {
    moveTo(0, false);
    busy.current = false;
    /* Höhe = aktuelle Seite (Nachbarseiten werden abgeschnitten, damit darunter keine Lücke entsteht) */
    const mid = track.current?.children[1] as HTMLElement | undefined;
    if (wrap.current && mid) wrap.current.style.height = mid.offsetHeight + 'px';
  });
  const reduce = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  return (
    <div
      ref={wrap}
      className={`swipe-pager ${className}`}
      onTouchStart={(e) => {
        if (busy.current) return;
        const t = e.touches[0];
        g.current = { x: t.clientX, y: t.clientY, t: Date.now(), on: false, dead: false, dx: 0 };
      }}
      onTouchMove={(e) => {
        const s = g.current;
        if (!s || s.dead) return;
        const dx = e.touches[0].clientX - s.x,
          dy = e.touches[0].clientY - s.y;
        if (!s.on) {
          if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) s.on = true;
          else if (Math.abs(dy) > 8) s.dead = true;
        }
        if (s.on) {
          s.dx = dx;
          moveTo(dx, false);
        }
      }}
      onTouchEnd={() => {
        const s = g.current;
        g.current = null;
        if (!s?.on) return;
        const w = wrap.current?.offsetWidth || 1;
        const speed = Math.abs(s.dx) / Math.max(1, Date.now() - s.t);
        if (Math.abs(s.dx) > w / 4 || (speed > 0.45 && Math.abs(s.dx) > 30)) {
          const dir: 1 | -1 = s.dx < 0 ? 1 : -1;
          busy.current = true;
          if (reduce()) return onPage(dir);
          moveTo(dir === 1 ? -w : w, true);
          window.setTimeout(() => onPage(dir), 300);
        } else moveTo(0, true);
      }}
      onTouchCancel={() => {
        g.current = null;
        moveTo(0, true);
      }}
    >
      <div ref={track} className="swipe-track">
        {([-1, 0, 1] as const).map((o) => (
          <div key={o} className="swipe-page" aria-hidden={o !== 0} inert={o !== 0}>
            {children(o)}
          </div>
        ))}
      </div>
    </div>
  );
}
