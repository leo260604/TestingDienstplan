/* Fachlogik rund um Einträge: Farben, Zeiten, Stunden, Konflikte, Bereitschaftstage */
import { addDays, day, durationHours, hoursOf, isoDate, timeSpan, weekStart, WD_SHORT } from './dates';
import { isHoliday } from './holidays';
import type { Entry, ShiftType, StandbyTime, Team } from './types';

/** fixe Mittagspause, wird bei jedem Dienst abgezogen */
export const LUNCH_MIN = 30;

export const ABSENCE_KINDS: [string, string, string][] = [
  ['Urlaub', 'travel', 'Ganzer Tag'],
  ['Urlaub 1/2 Tag', 'travel', 'Halber Tag'],
  ['Gleittag', 'cal', 'Zeitausgleich'],
  ['Sonderurlaub', 'spark', 'z. B. Hochzeit, Umzug'],
  ['Berufsschule', 'file', 'Schultag'],
  ['Abwesend', 'alert', 'Ganzer Tag'],
  ['Abwesend untertägig', 'clock', 'Mit Uhrzeit'],
  ['Arztbesuch', 'plus', 'Mit Uhrzeit'],
];
export const TIMED_ABSENCES = ['Abwesend untertägig', 'Arztbesuch'];
export const ABSENCE_FULLDAY = ['Urlaub', 'Gleittag', 'Sonderurlaub', 'Berufsschule', 'Abwesend'];
export const ABSENCE_COLOR = '#d69b38';

export const SHIFT_SWATCHES = [
  '#3974c6', '#24966b', '#e09a2d', '#9b69c8', '#dc6475', '#159da8', '#596579', '#d95f20', '#7b8f32', '#263d75', '#e2b5ca', '#20242d',
  // weitere, gut unterscheidbare Farben
  '#0891b2', '#16a34a', '#ca8a04', '#db2777', '#4f46e5', '#b45309', '#0f766e', '#be123c', '#7c3aed', '#65a30d',
];

/** Kräftige, gut unterscheidbare Farben – werden automatisch vergeben, wenn mehrere Dienste eines Teams dieselbe Farbe haben */
export const SHIFT_PALETTE = ['#2f6fd0', '#0d9aa3', '#2e9d5b', '#e0861b', '#d64560', '#8a5bd6', '#c2410c', '#4f46e5', '#65a30d', '#db2777', '#0e7490', '#a16207', '#7c3aed', '#be123c', '#0f766e', '#475569'];
export const STANDBY_COLORS = ['#3974c6', '#0068a8', '#263d75', '#159da8', '#24966b', '#7b8f32', '#e09a2d', '#d95f20', '#c2412d', '#dc6475', '#d0508a', '#b5487d', '#9b69c8', '#596579'];

export const isHex = (v?: string) => /^#[0-9a-f]{6}$/i.test(v || '');

export function shiftHexColor(value?: string, accent: 'turquoise' | 'navy' = 'turquoise'): string {
  const map: Record<string, string> = {
    blue: '#3974c6',
    green: '#24966b',
    amber: '#e09a2d',
    red: '#dc6475',
    purple: '#9b69c8',
    teal: accent === 'navy' ? '#004d7d' : '#159da8',
  };
  return map[value || ''] || (isHex(value) ? (value as string) : '#3974c6');
}

export function teamColor(t: Team | undefined, shiftTypes: ShiftType[] = []): string {
  if (!t) return '#14A1A9';
  if (isHex(t.standbyColor)) return t.standbyColor;
  const st = shiftTypes.find((s) => s.team === t.name);
  return st ? shiftHexColor(st.color) : '#14A1A9';
}

export function assignmentColor(a: Entry, teams: Team[], shiftTypes: ShiftType[] = []): string {
  if (a.isAbsence) return ABSENCE_COLOR;
  if (a.kind === 'Bereitschaft') {
    const t = teams.find((x) => x.name === a.team);
    return t ? teamColor(t, shiftTypes) : a.color || '#159da8';
  }
  return shiftHexColor(a.color || 'blue');
}

export function colorWithAlpha(hex: string, alpha: number, dark = false): string {
  if (dark && alpha <= 0.15) alpha = 0.34;
  const c = shiftHexColor(hex);
  const r = parseInt(c.slice(1, 3), 16),
    g = parseInt(c.slice(3, 5), 16),
    b = parseInt(c.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

/** Standard: Dienst darf mehrfach am Tag besetzt werden */
export const shiftMulti = (s?: Pick<ShiftType, 'multi'> | null) => !s || s.multi !== false;

/** Variable Bereitschaft: ohne feste Uhrzeit → „variabel“ */
export function isVariableStandby(x?: Partial<Entry & StandbyTime> | null): boolean {
  if (!x) return false;
  if (x.start && x.end) return false;
  return x.kind === 'Bereitschaft' || x.type === 'variabel' || (!('kind' in x) && !!x.groupId);
}

export const tRange = (x: { start?: string; end?: string; kind?: string; type?: string; groupId?: string }, sep = '–') =>
  isVariableStandby(x as Partial<Entry & StandbyTime>) ? 'variabel' : `${x?.start}${sep}${x?.end}`;

export function netHours(a: Pick<Entry, 'start' | 'end' | 'kind' | 'isAbsence'>): number {
  return Math.max(0, durationHours(a.start, a.end) - (a.kind === 'Dienstplan' && !a.isAbsence ? LUNCH_MIN / 60 : 0));
}

export const kindLabel = (a: Entry) => (a.isAbsence ? 'Abwesenheit' : a.kind === 'Dienstplan' ? 'Dienst' : a.kind);

export function weekHoursOf(entries: Entry[], name: string, ws: Date): number {
  const a = isoDate(ws),
    b = isoDate(addDays(ws, 6));
  return entries
    .filter((x) => x.employee === name && x.kind === 'Dienstplan' && !x.isAbsence && x.date >= a && x.date <= b)
    .reduce((s, x) => s + netHours(x), 0);
}

export function fullDayAbsent(entries: Entry[], name: string, date: string): boolean {
  return entries.some((a) => a.isAbsence && a.employee === name && a.date === date && !a.start && a.shift !== 'Urlaub 1/2 Tag');
}

/** Konflikte: Dienst/Bereitschaft an einem Abwesenheitstag sowie Dienste,
    die über Mitternacht in den nächsten Dienst hineinreichen. */
export function computeConflicts(list: Entry[]): Set<string> {
  const by: Record<string, Entry[]> = {};
  list.forEach((a) => {
    if (a.kind === 'Dienstplan' || a.kind === 'Bereitschaft') (by[a.employee + '|' + a.date] ||= []).push(a);
  });
  const ids = new Set<string>();
  Object.values(by).forEach((items) => {
    const work = items.filter((a) => !a.isAbsence),
      abs = items.filter((a) => a.isAbsence);
    if (!work.length || !abs.length) return;
    abs.forEach((x) => {
      if (x.shift === 'Urlaub 1/2 Tag') return;
      const partial = !!(x.start && x.end);
      work.forEach((w) => {
        let overlap = !partial;
        if (partial) {
          const [xs, xe] = timeSpan(x),
            [ws, we] = timeSpan(w);
          overlap = xs < we && ws < xe;
        }
        if (overlap) {
          ids.add(w.id);
          ids.add(x.id);
        }
      });
    });
  });
  list.forEach((a) => {
    if (a.kind !== 'Dienstplan' || a.isAbsence || !a.start || !a.end) return;
    const [, e] = timeSpan(a);
    if (e <= 1440) return;
    const next = isoDate(addDays(day(a.date), 1));
    (by[a.employee + '|' + next] || []).forEach((n) => {
      if (n.kind !== 'Dienstplan' || n.isAbsence || !n.start) return;
      if (timeSpan(n)[0] < e - 1440) {
        ids.add(a.id);
        ids.add(n.id);
      }
    });
  });
  return ids;
}

/** Ruhezeit (AZG § 12: mind. 11 Stunden zwischen zwei Diensten). Liefert je betroffenem Dienst einen Hinweis. */
export const REST_MIN_HOURS = 11;
export function computeRestIssues(list: Entry[], minHours = REST_MIN_HOURS): Map<string, string> {
  const out = new Map<string, string>();
  const by: Record<string, { a: Entry; s: number; e: number }[]> = {};
  list.forEach((a) => {
    if (a.kind !== 'Dienstplan' || a.isAbsence || !a.start || !a.end) return;
    const d = Date.UTC(+a.date.slice(0, 4), +a.date.slice(5, 7) - 1, +a.date.slice(8, 10)) / 60000;
    const [s, e] = timeSpan(a);
    (by[a.employee] ||= []).push({ a, s: d + s, e: d + e });
  });
  const h = (min: number) => {
    const v = Math.max(0, min) / 60;
    return (Math.round(v * 10) / 10).toLocaleString('de-AT');
  };
  const dm = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.`;
  const add = (id: string, msg: string) => out.set(id, out.has(id) ? `${out.get(id)} · ${msg}` : msg);
  Object.values(by).forEach((items) => {
    items.sort((x, y) => x.s - y.s);
    for (let i = 1; i < items.length; i++) {
      const prev = items[i - 1],
        cur = items[i];
      const gap = cur.s - prev.e;
      if (gap >= minHours * 60) continue;
      if (gap < 0 && cur.a.date === prev.a.date) continue; // gleiche Tages-Überschneidung zeigt der Konflikt
      /* Klar benennen, zwischen welchen beiden Diensten die Ruhezeit zu kurz ist */
      if (gap < 0) {
        add(prev.a.id, `Überschneidung mit ${cur.a.shift} am ${dm(cur.a.date)} (ab ${cur.a.start})`);
        add(cur.a.id, `Überschneidung mit ${prev.a.shift} am ${dm(prev.a.date)} (bis ${prev.a.end})`);
      } else {
        add(prev.a.id, `Nur ${h(gap)} h Ruhezeit bis ${cur.a.shift} am ${dm(cur.a.date)} um ${cur.a.start} (mind. ${minHours} h)`);
        add(cur.a.id, `Nur ${h(gap)} h Ruhezeit nach ${prev.a.shift} am ${dm(prev.a.date)} bis ${prev.a.end} (mind. ${minHours} h)`);
      }
    }
  });
  return out;
}

/* ---------- Bereitschaftszeiten ---------- */

export const standbyTimeAllTeams = (t?: StandbyTime) => !Array.isArray(t?.teamIds);
export const standbyTimeTeams = (t: StandbyTime, teams: Team[]) =>
  standbyTimeAllTeams(t) ? teams : teams.filter((x) => t.teamIds!.includes(x.id));
export function standbyTimeForTeam(t: StandbyTime | undefined, teamName: string, teams: Team[]): boolean {
  if (!t) return false;
  if (standbyTimeAllTeams(t)) return true;
  const x = teams.find((tt) => tt.name === teamName);
  return !!x && t.teamIds!.includes(x.id);
}

export const standbyDays = (x?: Partial<StandbyTime>) => (Array.isArray(x?.days) ? x!.days!.filter((d) => d >= 0 && d <= 6) : [0, 1, 2, 3, 4, 5, 6]);
export const standbyHol = (x?: Partial<StandbyTime>) => x?.hol !== false;
export const standbyRestricted = (x?: Partial<StandbyTime>) => standbyDays(x).length < 7 || !standbyHol(x);

/** Feiertag Mo–Fr: nur Bereitschaften mit „Feiertage“; Feiertag am Wochenende zählt als normaler Sa/So */
export function standbyDayOk(x: Partial<StandbyTime>, iso: string): boolean {
  const wd = (day(iso).getDay() + 6) % 7;
  if (isHoliday(iso) && wd < 5) return standbyHol(x);
  return standbyDays(x).includes(wd);
}

/** Bereitschaftszeiten, die zusammengehören (gleiche Gruppe bzw. gleicher Name vor „ - “, z. B. „Support Center - Samstag“) */
export function standbySiblings<T extends Partial<StandbyTime> & { name: string }>(list: T[], s: T): T[] {
  const base = (n: string) => n.split(/\s+[-–]\s+/)[0].trim().toLowerCase();
  const dash = (n: string) => /\s[-–]\s/.test(n);
  /* 1. gleicher Name vor „ - “ (z. B. „Support Center - …“) */
  if (dash(s.name)) {
    const byName = list.filter((x) => dash(x.name) && base(x.name) === base(s.name));
    if (byName.length > 1) return byName;
  }
  /* 2. gleiche Gruppe – aber nur Zeiten mit festen Wochentagen (tägliche Bereitschaften würden sonst jeden Tag „passen“) */
  if (s.groupId) {
    const byGroup = list.filter((x) => x.groupId === s.groupId && (x === s || standbyRestricted(x)));
    if (byGroup.length > 1) return byGroup;
  }
  return [s];
}
const sbOk = (x: Partial<StandbyTime>, iso: string) => !standbyRestricted(x) || standbyDayOk(x, iso);
/** Passende Bereitschaftszeit für einen Tag: die gewählte, sonst die zusammengehörige, die laut Wochentag/Feiertag passt */
export function standbyForDay<T extends Partial<StandbyTime> & { name: string }>(siblings: T[], s: T, iso: string): T | undefined {
  if (sbOk(s, iso)) return s;
  return siblings.find((x) => x !== s && sbOk(x, iso));
}

export function standbyWdLabel(days: number[]): string {
  const d = days.slice().sort((a, b) => a - b);
  if (d.length === 7) return 'Mo–So';
  const runs: [number, number][] = [];
  d.forEach((v) => {
    const r = runs[runs.length - 1];
    if (r && v === r[1] + 1) r[1] = v;
    else runs.push([v, v]);
  });
  return runs
    .map(([a, b]) => (a === b ? WD_SHORT[a] : b === a + 1 ? WD_SHORT[a] + ', ' + WD_SHORT[b] : WD_SHORT[a] + '–' + WD_SHORT[b]))
    .join(', ');
}

export function standbyDaysLabel(x: Partial<StandbyTime>): string {
  const d = standbyDays(x),
    h = standbyHol(x);
  if (d.length === 7 && h) return 'Täglich';
  if (!d.length) return h ? 'Nur Feiertage' : '—';
  const w = standbyWdLabel(d);
  if (h) return w + ', Feiertage';
  return d.some((v) => v < 5) ? w + ' (außer Feiertage)' : w;
}

export function standbyTimeByName(times: StandbyTime[], teams: Team[], name: string, team?: string) {
  return times.find((x) => x.name === name && (!team || standbyTimeForTeam(x, team, teams))) || times.find((x) => x.name === name);
}

/** Abdeckung der fixen Bereitschaftszeiten über 24 Stunden (in Stunden) */
export function standbyCoverage(times: StandbyTime[]): number {
  const m = new Uint8Array(1440);
  times.forEach((t) => {
    if (isVariableStandby(t)) return;
    const s = Math.round(hoursOf(t.start) * 60),
      e = Math.round(hoursOf(t.end) * 60);
    if (s === e) return;
    if (e > s) m.fill(1, s, e);
    else {
      m.fill(1, s, 1440);
      m.fill(1, 0, e);
    }
  });
  let n = 0;
  for (const v of m) n += v;
  return n / 60;
}

/** Zeitleisten-Segmente (in Stunden 0–24) einer Uhrzeitspanne */
export function scaleSegments(start: string, end: string): [number, number][] {
  const s = hoursOf(start),
    e = hoursOf(end);
  return e > s ? [[s, e]] : [[s, 24], [0, e]];
}

/* ---------- Arbeitsort-Hinweise ---------- */
export function buildWpIndex(entries: Entry[]) {
  const wp = new Map<string, Entry>(),
    duty = new Set<string>();
  entries.forEach((a) => {
    const k = a.date + '|' + a.employee;
    if (a.kind === 'Arbeitsort') wp.set(k, a);
    else if (a.kind === 'Dienstplan' && !a.isAbsence) duty.add(k);
  });
  return {
    wpFor: (a: Entry) => (a.kind === 'Dienstplan' && !a.isAbsence ? wp.get(a.date + '|' + a.employee) || null : null),
    /** Arbeitsort steht bereits als Hinweis beim Dienst */
    merged: (a: Entry) => a.kind === 'Arbeitsort' && duty.has(a.date + '|' + a.employee),
  };
}

/** Lücken ohne Bereitschaft für ein Team in einer Datumsliste */
export function standbyGapRanges(entries: Entry[], teamName: string, dates: string[]) {
  const out: { from: string; to: string }[] = [];
  let cur: { from: string; to: string } | null = null;
  dates.forEach((date) => {
    const has = entries.some((a) => a.kind === 'Bereitschaft' && a.team === teamName && a.date === date);
    if (!has) {
      if (cur && cur.to === isoDate(addDays(day(date), -1))) cur.to = date;
      else {
        cur = { from: date, to: date };
        out.push(cur);
      }
    }
  });
  return out;
}

export { weekStart };

/** Gleicher Dienst bzw. gleiche Bereitschaft derselben Person (für Zeiträume beim Bearbeiten/Löschen) */
export const sameSeries = (e: Pick<Entry, 'employee' | 'kind' | 'team' | 'shift'>) => (a: Entry) =>
  a.employee === e.employee && a.kind === e.kind && !a.isAbsence && a.team === e.team && a.shift === e.shift;

/** Zusammenhängender Zeitraum, in dem die Person genau diesen Dienst bzw. diese Bereitschaft hat.
    Freie Tage (z. B. Wochenende, Feiertag) dazwischen unterbrechen den Zeitraum nicht. */
export function entrySeries(entries: Entry[], e: Entry, skippable: (iso: string) => boolean): { from: string; to: string; count: number } {
  const byDate = new Set(entries.filter(sameSeries(e)).map((a) => a.date));
  let from = e.date,
    to = e.date;
  for (const dir of [-1, 1]) {
    let gap = 0;
    for (let d = addDays(day(e.date), dir), g = 0; g < 400; g++, d = addDays(d, dir)) {
      const iso = isoDate(d);
      if (byDate.has(iso)) {
        if (dir < 0) from = iso;
        else to = iso;
        gap = 0;
        continue;
      }
      if (skippable(iso) && ++gap <= 7) continue;
      break;
    }
  }
  return { from, to, count: [...byDate].filter((d) => d >= from && d <= to).length };
}


/* ---------- Farben & Kürzel für Diensttypen ---------- */
const hexRgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
/** Farbabstand (0 … ~440) – unter ~60 wirken zwei Farben gleich */
const colorDist = (a: string, b: string) => {
  const [r1, g1, b1] = hexRgb(a),
    [r2, g2, b2] = hexRgb(b);
  return Math.sqrt((r1 - r2) ** 2 + (g1 - g2) ** 2 + (b1 - b2) ** 2);
};

/** Pro Team eindeutige Farbe je Diensttyp: Schlüssel „Team|Dienstname“. Gleiche oder sehr ähnliche Farben
    innerhalb eines Teams werden automatisch durch die nächste freie Palettenfarbe ersetzt. */
export function distinctShiftColors(shiftTypes: ShiftType[]): Map<string, string> {
  const out = new Map<string, string>();
  const byTeam = new Map<string, ShiftType[]>();
  shiftTypes.forEach((s) => byTeam.set(s.team, [...(byTeam.get(s.team) || []), s]));
  byTeam.forEach((list, team) => {
    const used: string[] = [];
    [...list]
      .sort((a, b) => (a.start || '').localeCompare(b.start || '') || a.name.localeCompare(b.name, 'de'))
      .forEach((s) => {
        let c = shiftHexColor(s.color);
        if (used.some((u) => colorDist(u, c) < 60)) c = SHIFT_PALETTE.find((p) => !used.some((u) => colorDist(u, p) < 70)) || c;
        used.push(c);
        out.set(team + '|' + s.name, c);
      });
  });
  return out;
}

/** Farbe eines Eintrags – Dienste mit automatisch unterscheidbarer Farbe je Diensttyp */
export function entryColor(a: Entry, teams: Team[], shiftTypes: ShiftType[], distinct?: Map<string, string>): string {
  if (!a.isAbsence && a.kind === 'Dienstplan' && distinct) {
    const c = distinct.get(a.team + '|' + a.shift);
    if (c) return legibleBg(c);
  }
  return legibleBg(shiftHexColor(assignmentColor(a, teams, shiftTypes)));
}

function relLum(hex: string): number {
  const [r, g, b] = hexRgb(hex).map((v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Barrierefreiheit: Mittlere Farbtöne, auf denen weiße Schrift zu schwach wäre (< 4,5:1), behutsam abdunkeln – Farbton bleibt erhalten */
export function legibleBg(hex: string): string {
  const base = shiftHexColor(hex);
  if (!/^#[0-9a-f]{6}$/i.test(base)) return base;
  const lum = relLum(base);
  if (lum > 0.3 || 1.05 / (lum + 0.05) >= 4.5) return base;
  const rgb = hexRgb(base);
  for (let k = 0.04; k <= 0.5; k += 0.02) {
    const d = rgb.map((v) => Math.round(v * (1 - k)));
    const h = '#' + d.map((v) => v.toString(16).padStart(2, '0')).join('');
    if (1.05 / (relLum(h) + 0.05) >= 4.5) return h;
  }
  return base;
}

/** Lesbare Schriftfarbe auf einer Hintergrundfarbe (weiß oder fast schwarz) */
export function readableOn(hex: string): string {
  const [r, g, b] = hexRgb(shiftHexColor(hex)).map((v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  /* Ab mittlerer Helligkeit ist dunkle Schrift deutlich besser lesbar (WCAG ≥ 4,5:1) */
  return lum > 0.3 ? '#14181f' : '#ffffff';
}

/** Kurzes Kürzel für einen Dienst, z. B. Frühdienst → FD, Spätdienst 2 → SD2, Rufbereitschaft Wochenende → RW */
/** Uhrzeit als Kürzel, immer mit Minuten: „06:00–14:00“, „06:30–14:30“ */
export function compactTime(start: string, end: string): string {
  const one = (t: string) => {
    const [h, m] = (t || '').split(':');
    return `${String(Number(h)).padStart(2, '0')}:${(m || '00').padStart(2, '0')}`;
  };
  return start && end ? `${one(start)}–${one(end)}` : '';
}

export function shiftCode(name: string): string {
  const n = (name || '').trim();
  if (!n) return '•';
  /* Dienst heißt wie eine Uhrzeit (z. B. „06:00 - 14:00“): kurze Uhrzeit statt „::06“ */
  const tm = n.match(/(\d{1,2}:\d{2})\s*[-–]\s*(\d{1,2}:\d{2})/);
  if (tm) return compactTime(tm[1], tm[2]);
  if (/^\d{1,2}:\d{2}$/.test(n)) return compactTime(n, n).split('–')[0];
  if (n === 'Homeoffice') return 'HO';
  if (n === 'Büro') return 'BÜ';
  const digits = (n.match(/\d+/g) || []).join('').slice(0, 2);
  const words = n.replace(/\d+/g, ' ').split(/[\s\-/]+/).filter(Boolean);
  let code = '';
  if (words.length === 1) {
    const w = words[0];
    const m = w.match(/^(.+?)(dienst|schicht|bereitschaft)$/i);
    code = m ? m[1].charAt(0).toUpperCase() + m[2].charAt(0).toUpperCase() : w.slice(0, 2).toUpperCase();
  } else code = words.slice(0, 2).map((w) => w.charAt(0).toUpperCase()).join('');
  return (code + digits).slice(0, 4);
}

/** Aufeinanderfolgende Tage mit gleichem Dienst zusammenfassen (Lücken bis 3 Tage, z. B. Wochenende, zählen mit) */
export function groupRuns(list: Pick<Entry, 'date' | 'shift' | 'start' | 'end'>[]): { from: string; to: string; label: string; n: number }[] {
  const out: { from: string; to: string; label: string; n: number }[] = [];
  for (const a of [...list].sort((x, y) => x.date.localeCompare(y.date))) {
    const label = `${a.shift}${a.start && a.end ? ` · ${a.start}–${a.end}` : ''}`;
    const last = out[out.length - 1];
    if (last && last.label === label && Math.round((day(a.date).getTime() - day(last.to).getTime()) / 864e5) <= 3) {
      last.to = a.date;
      last.n++;
    } else out.push({ from: a.date, to: a.date, label, n: 1 });
  }
  return out;
}

/** Darf dieser Dienst an diesem Tag eingetragen werden? (Wochentage aus „Dienstzeiten“; ohne Angabe = jeder Tag) */
export function shiftDayOk(st: { days?: number[] } | undefined | null, iso: string): boolean {
  if (!st || !st.days || !st.days.length) return true;
  return st.days.includes((day(iso).getDay() + 6) % 7);
}
