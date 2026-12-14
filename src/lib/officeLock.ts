/* Bürotag-Sperre: Ein geplanter Bürotag kann ab 24 Stunden vor Dienstbeginn von der Person selbst
   nicht mehr geändert werden (auch nicht von Admins für sich selbst). Ausnahmen (Krankheit u. a.)
   muss der Teamleiter bzw. die Stellvertretung bestätigen. Gilt in Server und Oberfläche gleich. */
import type { Entry, Person, Team, WorkplaceRequest } from './types';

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

/** Ist dieser Eintrag ein Bürotag innerhalb der 24-Stunden-Sperre? */
export function isLockedOffice(entries: Entry[], e: Pick<Entry, 'kind' | 'shift' | 'employee' | 'date'>, now = Date.now()): boolean {
  return e.kind === 'Arbeitsort' && e.shift === 'Büro' && now >= officeLockAt(entries, e.employee, e.date);
}

/** Gesperrte Bürotage einer Person unter den angegebenen Tagen */
export function lockedOfficeDays(entries: Entry[], employee: string, dates: string[], now = Date.now()): string[] {
  return dates.filter((d) => entries.some((a) => a.kind === 'Arbeitsort' && a.employee === employee && a.date === d && isLockedOffice(entries, a, now)));
}

/** Wer darf die Änderung bestätigen? Teamleiter und Stellvertretung der Teams der Person (nie die Person selbst);
    gibt es niemanden, die Admins. */
export function workplaceApprovers(staff: Person[], teams: Team[], personId: string): string[] {
  const ids = new Set<string>();
  teams.filter((t) => t.memberIds.includes(personId)).forEach((t) => [t.leaderId, t.deputyId].filter(Boolean).forEach((id) => ids.add(id)));
  ids.delete(personId);
  const active = [...ids].filter((id) => staff.some((p) => p.id === id));
  if (active.length) return active;
  return staff.filter((p) => p.role === 'Admin' && p.id !== personId).map((p) => p.id);
}

export const canDecideWorkplaceRequest = (staff: Person[], teams: Team[], userId: string, r: WorkplaceRequest) =>
  r.status === 'offen' && userId !== r.employeeId && workplaceApprovers(staff, teams, r.employeeId).includes(userId);

export const WP_TARGET_TEXT: Record<WorkplaceRequest['target'], string> = { Homeoffice: 'auf Homeoffice ändern', Entfernen: 'Bürotag entfernen' };

export const OFFICE_LOCK_MSG = 'Bürotage können ab 24 Stunden vor Dienstbeginn nicht mehr selbst geändert werden. Bitte im Arbeitsort-Dialog eine Bestätigung beim Teamleiter anfragen.';
