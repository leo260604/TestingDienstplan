/* Bürotag-Sperre: Ein geplanter Bürotag kann ab 24 Stunden vor Dienstbeginn von der Person selbst
   nicht mehr geändert werden (auch nicht von Admins für sich selbst). Ausnahmen (Krankheit u. a.)
   bestätigt der Teamleiter; ist er abwesend, die Stellvertretung oder die Abteilungsleitung. Gilt in Server und Oberfläche gleich. */
import type { AppData, Entry, Team, WorkplaceRequest } from './types';
import { teamSettings } from './access';

export const OFFICE_LOCK_HOURS = 24;
const TZ = 'Europe/Vienna';

/** Abstand der Wiener Ortszeit zu UTC in Minuten zum Zeitpunkt ms */
function tzOffsetMin(ms: number): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(ms));
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value || 0);
  const asUtc = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour') % 24, g('minute'), g('second'));
  return Math.round((asUtc - ms) / 60000);
}

/** Zeitpunkt (ms) eines Datums + Uhrzeit in Wiener Ortszeit */
export function viennaMs(date: string, hhmm: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const [h, mi] = (hhmm || '00:00').split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, h || 0, mi || 0);
  let ms = guess - tzOffsetMin(guess) * 60000;
  ms = guess - tzOffsetMin(ms) * 60000;
  return ms;
}

/** Beginn des (frühesten) Dienstes der Person an diesem Tag – ohne Dienst gilt 00:00 Uhr */
export function dutyStartOf(entries: Entry[], employee: string, date: string): string {
  const starts = entries.filter((a) => a.kind === 'Dienstplan' && !a.isAbsence && a.employee === employee && a.date === date && a.start).map((a) => a.start);
  return starts.sort()[0] || '';
}

/** Ab diesem Zeitpunkt (ms) ist ein Bürotag gesperrt */
export function officeLockAt(entries: Entry[], employee: string, date: string): number {
  return viennaMs(date, dutyStartOf(entries, employee, date) || '00:00') - OFFICE_LOCK_HOURS * 3600000;
}

/** Ist die Bürotag-Sperre für diese Person eingeschaltet? (Administration → Team → Regeln; gilt, wenn eines ihrer Teams sie aktiviert hat) */
export function officeLockEnabled(d: Pick<AppData, 'staff' | 'teams'>, employee: string): boolean {
  const p = d.staff.find((x) => x.name === employee);
  return !!p && d.teams.some((t) => t.memberIds.includes(p.id) && teamSettings(t).officeLock);
}

/** Ist dieser Eintrag ein Bürotag innerhalb der 24-Stunden-Sperre? */
export function isLockedOffice(entries: Entry[], e: Pick<Entry, 'kind' | 'shift' | 'employee' | 'date'>, now = Date.now()): boolean {
  return e.kind === 'Arbeitsort' && e.shift === 'Büro' && now >= officeLockAt(entries, e.employee, e.date);
}

/** Gesperrte Bürotage einer Person unter den angegebenen Tagen */
export function lockedOfficeDays(entries: Entry[], employee: string, dates: string[], now = Date.now()): string[] {
  return dates.filter((d) => entries.some((a) => a.kind === 'Arbeitsort' && a.employee === employee && a.date === d && isLockedOffice(entries, a, now)));
}

/** Heutiges Datum in Wiener Ortszeit (YYYY-MM-DD) */
export function viennaToday(now = Date.now()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now));
}

type RouteData = Pick<AppData, 'staff' | 'teams' | 'departments' | 'entries'>;
const teamsOf = (d: RouteData, personId: string) => d.teams.filter((t) => t.memberIds.includes(personId));
/** Abteilungsleitung eines Teams (Leitung der Abteilung; ohne eingetragene Leitung alle mit Rolle „Abteilungsleiter“) */
function headsOf(d: RouteData, t: Team): string[] {
  const dep = d.departments.find((x) => x.id === t.departmentId || x.teamIds.includes(t.id));
  if (dep?.headId && d.staff.some((p) => p.id === dep.headId)) return [dep.headId];
  return d.staff.filter((p) => p.role === 'Abteilungsleiter').map((p) => p.id);
}
const absentToday = (d: RouteData, personId: string, today: string) => {
  const p = d.staff.find((x) => x.id === personId);
  return !!p && d.entries.some((a) => a.isAbsence && a.employee === p.name && a.date === today);
};

/** Wer bekommt die Anfrage? Der Teamleiter. Ist beim Teamleiter heute eine Abwesenheit eingetragen (oder gibt es keinen),
    gehen Anfragen an die Stellvertretung und die Abteilungsleitung. Die Stellvertretung bestätigt nie für sich selbst. */
export function workplaceApprovers(d: RouteData, personId: string, now = Date.now()): string[] {
  const today = viennaToday(now);
  const ids = new Set<string>();
  for (const t of teamsOf(d, personId)) {
    const leader = t.leaderId && d.staff.some((p) => p.id === t.leaderId) ? t.leaderId : '';
    if (leader && !absentToday(d, leader, today)) {
      ids.add(leader);
      continue;
    }
    if (t.deputyId && t.deputyId !== personId && d.staff.some((p) => p.id === t.deputyId)) ids.add(t.deputyId);
    headsOf(d, t).forEach((id) => ids.add(id));
  }
  if (!ids.size) d.staff.filter((p) => p.role === 'Admin' && p.id !== personId).forEach((p) => ids.add(p.id));
  return [...ids];
}

/** Teamleiter und Abteilungsleitung der Person dürfen immer bestätigen – auch für sich selbst */
export function isLeadOrHeadFor(d: RouteData, userId: string, personId: string): boolean {
  return teamsOf(d, personId).some((t) => t.leaderId === userId || headsOf(d, t).includes(userId));
}

/** Wer einen Urlaubsantrag bekommt: Teamleitung UND Stellvertretung aller Teams der Person (nie sie selbst);
    ohne beide die Abteilungsleitung, als letzter Rückfall die Admins. */
export function vacationApprovers(d: RouteData, personId: string): string[] {
  const ids = new Set<string>();
  const exists = (id?: string | null) => !!id && id !== personId && d.staff.some((p) => p.id === id);
  for (const t of teamsOf(d, personId)) {
    const before = ids.size;
    if (exists(t.leaderId)) ids.add(t.leaderId!);
    if (exists(t.deputyId)) ids.add(t.deputyId!);
    if (ids.size === before) headsOf(d, t).filter((id) => id !== personId).forEach((id) => ids.add(id));
  }
  if (!ids.size) d.staff.filter((p) => p.role === 'Admin' && p.id !== personId).forEach((p) => ids.add(p.id));
  return [...ids];
}

/** Darf diese Person die Anfrage entscheiden? Teamleiter/Abteilungsleitung immer; die Stellvertretung (bzw. Admins als
    Rückfall) nur, wenn die Anfrage an sie ging, und nie für sich selbst. */
export const canDecideWorkplaceRequest = (d: RouteData, userId: string, r: WorkplaceRequest) =>
  r.status === 'offen' && (isLeadOrHeadFor(d, userId, r.employeeId) || (userId !== r.employeeId && r.approverIds.includes(userId)));

export const WP_TARGET_TEXT: Record<WorkplaceRequest['target'], string> = { Homeoffice: 'auf Homeoffice ändern', Entfernen: 'Bürotag entfernen' };

export const OFFICE_LOCK_MSG = 'Bürotage können ab 24 Stunden vor Dienstbeginn nicht mehr selbst geändert werden. Bitte im Arbeitsort-Dialog eine Bestätigung beim Teamleiter anfragen.';
