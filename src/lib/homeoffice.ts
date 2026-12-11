/* Homeoffice-Modelle (groß / klein) und Monatskontingent je Person.
   Groß:  max. 16 Homeoffice-Tage, mindestens 5 Bürotage je Monat.
   Klein: umgekehrt – höchstens so viele Homeoffice-Tage wie beim großen Modell Bürotage verlangt sind.
   Grundwert = Arbeitstage (Mo–Fr ohne Feiertage) − 16, mindestens 5 (also 5, 6 oder 7).
   Urlaub/Gleittag im Monat: 1 Tag → einer weniger, ab 2 Tagen → 2 weniger (nie unter 5). */
import { isHoliday } from './holidays';
import type { Entry } from './types';

export type HoModel = 'gross' | 'klein';
export const HO_MODEL_LABEL: Record<HoModel, string> = { gross: 'Großes Modell', klein: 'Kleines Modell' };
export const HO_MAX_BIG = 16;
export const HO_MIN = 5;
const VACATION = ['Urlaub', 'Gleittag'];

const pad = (n: number) => String(n).padStart(2, '0');

/** Arbeitstage (Mo–Fr ohne Feiertage) eines Monats; month = 0–11 */
export function monthWorkdays(year: number, month: number): string[] {
  const out: string[] = [];
  const last = new Date(year, month + 1, 0).getDate();
  for (let d = 1; d <= last; d++) {
    const wd = new Date(year, month, d).getDay();
    const iso = `${year}-${pad(month + 1)}-${pad(d)}`;
    if (wd !== 0 && wd !== 6 && !isHoliday(iso)) out.push(iso);
  }
  return out;
}

export interface HoQuota {
  model: HoModel;
  workdays: number;
  /** Urlaubs- und Gleittage an Arbeitstagen */
  vacation: number;
  /** Bürotage (groß) bzw. Homeoffice-Tage (klein) nach der Urlaubs-Regel */
  limit: number;
  /** Höchstzahl Homeoffice-Tage */
  hoMax: number;
  /** Mindestzahl Bürotage (nur großes Modell) */
  officeMin: number;
  ho: number;
  office: number;
  /** Arbeitstage ohne Arbeitsort und ohne ganztägige Abwesenheit */
  open: number;
  hoOver: number;
  /** Bürotage, die noch fehlen */
  officeMissing: number;
  /** Mindest-Bürotage sind mit den offenen Tagen nicht mehr erreichbar */
  officeUnreachable: boolean;
}

/** Kontingent einer Person für einen Monat. overrides: geplante Arbeitsorte (Datum → Art), die vorhandene ersetzen. */
export function hoQuota(entries: Entry[], name: string, year: number, month: number, model: HoModel, overrides?: Record<string, 'Homeoffice' | 'Büro'>): HoQuota {
  const days = monthWorkdays(year, month);
  const set = new Set(days);
  const mine = entries.filter((a) => a.employee === name && set.has(a.date));
  const vacation = new Set(mine.filter((a) => a.isAbsence && VACATION.includes(a.shift)).map((a) => a.date)).size;
  const absent = new Set(mine.filter((a) => a.isAbsence && !a.start && a.shift !== 'Urlaub 1/2 Tag').map((a) => a.date));
  const place = new Map<string, string>();
  mine.filter((a) => a.kind === 'Arbeitsort').forEach((a) => place.set(a.date, a.shift));
  Object.entries(overrides || {}).forEach(([d, t]) => set.has(d) && place.set(d, t));
  let ho = 0,
    office = 0,
    open = 0;
  days.forEach((d) => {
    const p = place.get(d);
    if (p === 'Homeoffice') ho++;
    else if (p === 'Büro') office++;
    else if (!absent.has(d)) open++;
  });
  const base = Math.max(HO_MIN, days.length - HO_MAX_BIG);
  const limit = Math.max(HO_MIN, base - Math.min(vacation, 2));
  const hoMax = model === 'gross' ? HO_MAX_BIG : limit;
  const officeMin = model === 'gross' ? limit : 0;
  return {
    model,
    workdays: days.length,
    vacation,
    limit,
    hoMax,
    officeMin,
    ho,
    office,
    open,
    hoOver: Math.max(0, ho - hoMax),
    officeMissing: Math.max(0, officeMin - office),
    officeUnreachable: office + open < officeMin,
  };
}

/** Kurztext für Hinweise, z. B. „Homeoffice 9 von max. 16 · Büro 3 von mind. 6“ */
export function hoQuotaText(q: HoQuota): string {
  return q.model === 'gross' ? `Homeoffice ${q.ho} von max. ${q.hoMax} · Büro ${q.office} von mind. ${q.officeMin}` : `Homeoffice ${q.ho} von max. ${q.hoMax} · Büro ${q.office}`;
}

export const hoProblem = (q: HoQuota) => q.hoOver > 0 || q.officeUnreachable;
