'use server';
import { featureOn } from '@/lib/features';
/* Dienste, Bereitschaften, Abwesenheiten, Arbeitsorte, Notizen und Rotation */
import { dispatchExternal } from '../notify';
import { prisma } from '../db';
import { audit, fail, notifyAssignments, notifyPerson, ok, withCtx, type ActionResult } from '../context';
import { isoToDate, KIND_TO_DB } from '../mappers';
import { addDays, day, DATE_RANGE_MSG, daysBetween, F, isoDate, validDateInput } from '@/lib/dates';
import { holidayName, isHoliday } from '@/lib/holidays';
import {
  absenceTeamFor,
  areaOf,
  canCreateAbsenceFor,
  canEditEntry,
  canManageTeam,
  canNoteFor,
  manageableTeams,
  managesTeam,
  rotationMembers,
  selfEditAllowed,
  canChangeTeamNote,
  teamNoteTeams,
  currentUserTeamNames, standbyRotationMembers, teamSettings, isVacationKind, vacationDirect, canDecideVacation, canSetWorkplaceFor } from '@/lib/access';
import { isVariableStandby, sameSeries, shiftHexColor, shiftDayOk, standbyDayOk, standbyDaysLabel, standbyForDay, standbyRestricted, standbySiblings, standbyTimeByName, standbyTimeForTeam, TIMED_ABSENCES } from '@/lib/entries';
import { planDutyRotation, planStandbyRotation } from '@/lib/rotation';
import { isLockedOffice, OFFICE_LOCK_MSG, officeLockEnabled, vacationApprovers, workplaceApprovers, WP_TARGET_TEXT } from '@/lib/officeLock';
import type { Ctx, Entry } from '@/lib/types';

const T = /^\d\d:\d\d$/;
const eachDayIso = (from: string, to: string) => {
  const out: string[] = [];
  if (!validDateInput(from) || !validDateInput(to)) return out;
  for (let cur = day(from); isoDate(cur) <= to && out.length < 400; cur = addDays(cur, 1)) out.push(isoDate(cur));
  return out;
};

function entryData(c: Ctx, e: Entry, authorId?: string) {
  const emp = c.data.staff.find((p) => p.name === e.employee);
  const team = c.data.teams.find((t) => t.name === e.team);
  if (!emp) throw new Error('Mitarbeiter nicht gefunden: ' + e.employee);
  return {
    kind: KIND_TO_DB[e.kind],
    isAbsence: !!e.isAbsence,
    date: isoToDate(e.date),
    employeeId: emp.id,
    teamId: team?.id ?? null,
    shift: e.shift,
    start: e.start || null,
    end: e.end || null,
    color: e.color || null,
    note: e.note || null,
    groupId: e.groupId || null,
    groupName: e.groupName || null,
    approval: e.approval || null,
    approvalNote: e.approvalNote || null,
    authorId: authorId ?? null,
  };
}

async function insertEntries(c: Ctx, list: Entry[]): Promise<Entry[]> {
  const created: Entry[] = [];
  for (const e of list) {
    const row = await prisma.entry.create({ data: entryData(c, e) });
    created.push({ ...e, id: row.id });
  }
  return created;
}

/* ---------------- Dienst / Bereitschaft einteilen oder bearbeiten ---------------- */
/** Bereitschaft: Zeit je Tag automatisch nach Wochentag wählen */
const AUTO_STANDBY = '__auto';

export interface SaveDutyInput {
  area: 'Dienstplan' | 'Bereitschaft';
  team: string;
  employee: string;
  serviceId: string;
  from: string;
  to: string;
  start: string;
  end: string;
  editId?: string | null;
  dutyDays: number;
  /** nur diese Tage (mit Strg einzeln ausgewählt) – auch Wochenenden, wenn ausdrücklich gewählt */
  only?: string[];
}

export async function saveDuty(inp: SaveDutyInput): Promise<ActionResult<{ count: number; skipped: number }>> {
  return withCtx(async (c) => {
    const sb = inp.area === 'Bereitschaft';
    const team = c.data.teams.find((t) => t.name === inp.team);
    const person = c.data.staff.find((p) => p.name === inp.employee);
    if (!person || !team?.memberIds.includes(person.id)) return fail('Bitte einen Mitarbeiter auswählen, der diesem Team zugeordnet ist.');
    if (!canEditEntry(c, team.name, person.name, inp.area))
      return fail(selfEditAllowed(c, team.name, inp.area) ? 'Du darfst nur deine eigenen Einträge anlegen und bearbeiten.' : 'Du darfst nur Teams bearbeiten, für die du als Teamleiter oder Deputy zugeordnet bist.');
    const orig = inp.editId ? c.data.entries.find((a) => a.id === inp.editId) : null;
    if (inp.editId && !orig) return fail('Der Eintrag wurde nicht gefunden.');
    if (orig && !canEditEntry(c, orig.team, orig.employee, areaOf(orig))) return fail('Du darfst diesen Eintrag nicht bearbeiten.');
    /* „Automatisch nach Wochentag“: je Tag die Bereitschaftszeit, deren Wochentage/Feiertage passen */
    const autoSb = sb && !orig && inp.serviceId === AUTO_STANDBY;
    const autoList = autoSb ? c.data.standbyTimes.filter((x) => standbyTimeForTeam(x, team.name, c.data.teams) && standbyRestricted(x) && !isVariableStandby(x as never)) : [];
    if (autoSb && !autoList.length) return fail('Für dieses Team gibt es keine Bereitschaftszeiten mit festen Wochentagen – bitte eine Bereitschaftszeit auswählen.');
    const service = autoSb ? autoList[0] : sb ? c.data.standbyTimes.find((x) => x.id === inp.serviceId) : c.data.shiftTypes.find((x) => x.id === inp.serviceId);
    if (!service) return fail(sb ? 'Für dieses Team ist noch keine Bereitschaftszeit angelegt.' : 'Bitte zuerst unter „Dienstzeiten“ eine Dienstzeit für dieses Team anlegen.');
    if (!validDateInput(inp.from) || !validDateInput(inp.to)) return fail(DATE_RANGE_MSG);
    if (inp.to < inp.from) return fail('Das Enddatum darf nicht vor dem Startdatum liegen.');
    if (daysBetween(inp.from, inp.to) + 1 > 366) return fail('Bitte einen Zeitraum von höchstens 366 Tagen auswählen.');
    const multiDay = inp.to !== inp.from;
    let dates: string[] = [];
    let skipped = 0;
    const only = Array.isArray(inp.only) && inp.only.length ? new Set(inp.only.filter(validDateInput)) : null;
    /* Teamregel „Dienste am Wochenende“: aus = Sa/So nie, an = Sa/So wie Werktage */
    const weekendOk = teamSettings(team).weekendDuty;
    for (let cur = day(inp.from); isoDate(cur) <= inp.to; cur = addDays(cur, 1)) {
      const isWe = (cur.getDay() + 6) % 7 >= 5;
      /* bestehenden Wochenend-Dienst bearbeiten bleibt möglich */
      if (!sb && isWe && !weekendOk && !(orig && orig.date === isoDate(cur))) {
        if (!multiDay && !only) return fail(`Im Team ${team.name} sind am Wochenende keine Dienste vorgesehen (Teamregel „Dienste am Wochenende“).`);
        if (!only || only.has(isoDate(cur))) skipped++;
        continue;
      }
      if (only && !only.has(isoDate(cur))) continue;
      /* Dienst nur an seinen Wochentagen (Dienstzeiten → „Mögliche Tage“) */
      if (!sb && !shiftDayOk(service as { days?: number[] }, isoDate(cur)) && !(orig && orig.date === isoDate(cur))) {
        if (!multiDay && !only) return fail(`„${service.name}“ ist für ${F.fmtWithWeekday(cur)} nicht vorgesehen (Dienstzeiten → Mögliche Tage).`);
        skipped++;
        continue;
      }
      dates.push(isoDate(cur));
    }
    /* Bereitschaft: je Tag automatisch die passende Bereitschaftszeit (z. B. Wochentage / Samstag / Feiertag) */
    const perDay = new Map<string, typeof service>();
    if (autoSb) {
      const bad: string[] = [];
      for (const d of dates) {
        const m = autoList.find((x) => standbyDayOk(x, d));
        if (m) perDay.set(d, m);
        else bad.push(d);
      }
      if (bad.length && dates.length === 1) return fail(`Für ${F.fmtWithWeekday(day(bad[0]))} ist keine passende Bereitschaftszeit angelegt.`);
      dates = dates.filter((d) => !bad.includes(d));
      skipped += bad.length;
    } else if (sb && !orig && 'days' in service) {
      const sibs = standbySiblings(c.data.standbyTimes.filter((x) => standbyTimeForTeam(x, team.name, c.data.teams)), service);
      if (sibs.length > 1) {
        const bad: string[] = [];
        for (const d of dates) {
          const m = standbyForDay(sibs, service, d);
          if (m) perDay.set(d, m);
          else bad.push(d);
        }
        if (bad.length && dates.length === 1) return fail(`Für ${F.fmtWithWeekday(day(bad[0]))} ist keine passende Bereitschaftszeit angelegt.`);
        dates = dates.filter((d) => !bad.includes(d));
        skipped += bad.length;
      }
    }
    if (sb && 'days' in service && standbyRestricted(service) && !perDay.size) {
      const bad = dates.filter((d) => !standbyDayOk(service, d));
      if (bad.length && dates.length === 1) return fail(`„${service.name}“ ist nur an diesen Tagen möglich: ${standbyDaysLabel(service)}.`);
      dates = dates.filter((d) => !bad.includes(d));
      skipped += bad.length;
    }
    if (!sb) {
      const hol = dates.filter(isHoliday);
      if (hol.length && dates.length === 1 && !only) return fail(`Am ${F.fmtWithWeekday(day(hol[0]))} ist Feiertag (${holidayName(hol[0])}) – an Feiertagen können keine Dienste eingetragen werden, nur Bereitschaften.`);
      dates = dates.filter((d) => !hol.includes(d));
      skipped += hol.length;
    }
    if (!dates.length) return fail('Im gewählten Zeitraum liegen keine Arbeitstage.');
    const variable = sb && isVariableStandby(service as never);
    const start = inp.start || (variable ? '' : service.start);
    const end = inp.end || (variable ? '' : service.end);
    if (!T.test(start) || !T.test(end)) return fail(variable ? `${service.name} ist eine variable Bereitschaft – bitte Beginn und Ende eingeben.` : 'Bitte Beginn und Ende festlegen.');
    if (start === end) return fail('Beginn und Ende dürfen nicht gleich sein.');
    if (sb && !standbyTimeForTeam(service as never, team.name, c.data.teams)) return fail(`„${service.name}“ ist für ${team.name} nicht freigegeben.`);
    /* Bearbeiten: alle Einträge desselben Dienstes dieser Person im gewählten Zeitraum werden geändert */
    const replace = orig ? c.data.entries.filter((a) => a.id === orig.id || (sameSeries(orig)(a) && a.date >= inp.from && a.date <= inp.to)) : [];
    if (replace.some((a) => !mayChangeEntry(c, a))) return fail('Du darfst nicht alle Einträge in diesem Zeitraum bearbeiten.');
    const replaceIds = new Set(replace.map((a) => a.id));
    for (const date of dates) {
      const dup = c.data.entries.some((a) => a.employee === person.name && a.date === date && !replaceIds.has(a.id) && a.kind === inp.area && !a.isAbsence);
      if (dup) return fail(`${person.name} hat am ${F.fmtIsoDate(date)} bereits ${sb ? 'eine Bereitschaft' : 'einen Dienst'}.`);
    }
    const group = sb ? c.data.standbyGroups.find((g) => g.id === (service as { groupId?: string }).groupId) : null;
    const color = sb ? team.standbyColor || '#159da8' : shiftHexColor(service.color || 'teal');
    const items: Entry[] = dates.map((date) => {
      const svc = perDay.get(date) || service;
      if (svc === service) return { id: '', kind: inp.area, team: team.name, employee: person.name, shift: service.name, groupId: group?.id || '', groupName: group?.name || '', start, end, color, date };
      const g = c.data.standbyGroups.find((x) => x.id === (svc as { groupId?: string }).groupId);
      const v = isVariableStandby(svc as never);
      return { id: '', kind: inp.area, team: team.name, employee: person.name, shift: svc.name, groupId: g?.id || '', groupName: g?.name || '', start: v ? start : svc.start, end: v ? end : svc.end, color, date };
    });
    const detail = `${person.name} · ${service.name} ${start}–${end} · ${F.fmtIsoDate(dates[0])}${dates.length > 1 ? ' – ' + F.fmtIsoDate(dates[dates.length - 1]) + ' (' + dates.length + ' Tage)' : ''}`;
    if (orig) {
      // bestehende Einträge im Zeitraum ändern (IDs bleiben erhalten), fehlende Tage ergänzen, übrige entfernen
      const pool = [...replace].sort((a, b) => (a.id === orig.id ? -1 : b.id === orig.id ? 1 : 0));
      const used = new Set<string>();
      const fresh: Entry[] = [];
      for (const it of items) {
        const hit = pool.find((a) => !used.has(a.id) && a.date === it.date) || (dates.length === 1 ? pool.find((a) => !used.has(a.id)) : undefined);
        if (hit) {
          used.add(hit.id);
          await prisma.entry.update({ where: { id: hit.id }, data: entryData(c, { ...it, id: hit.id }) });
        } else fresh.push(it);
      }
      if (fresh.length) await insertEntries(c, fresh);
      const drop = pool.filter((a) => !used.has(a.id)).map((a) => a.id);
      if (drop.length) await prisma.entry.deleteMany({ where: { id: { in: drop } } });
      await audit(c, 'Geändert', inp.area, detail);
      return ok(items.length === 1 ? 'Eintrag wurde aktualisiert.' : `${items.length} Einträge wurden aktualisiert${skipped ? ` (${skipped} ${skipped === 1 ? 'freier Tag' : 'freie Tage'} ausgelassen)` : ''}.`, { count: items.length, skipped });
    }
    const created = await insertEntries(c, items);
    await audit(c, 'Erstellt', inp.area, detail);
    await notifyAssignments(c, created);
    return ok(
      dates.length === 1 && !skipped
        ? 'Eintrag wurde erfolgreich angelegt.'
        : `${dates.length} ${dates.length === 1 ? 'Eintrag wurde' : 'Einträge wurden'} angelegt${skipped ? ` (${skipped} ${skipped === 1 ? 'freier Tag' : 'freie Tage'} ausgelassen)` : ''}.`,
      { count: dates.length, skipped },
    );
  });
}

/** Eigener Bürotag innerhalb der 24-Stunden-Sperre? Gilt für alle Rollen, auch für Admins bei sich selbst. */
const selfLockedOffice = (c: Ctx, item: Entry) => item.employee === c.user.name && isLockedOffice(c.data.entries, item) && officeLockEnabled(c.data, item.employee);

/** Darf die angemeldete Person diesen Eintrag ändern bzw. löschen? */
function mayChangeEntry(c: Ctx, item: Entry, opts: { ignoreLock?: boolean } = {}): boolean {
  if (!opts.ignoreLock && selfLockedOffice(c, item)) return false;
  const own = item.kind === 'Arbeitsort' && item.employee === c.user.name;
  const absenceOk = !!item.isAbsence && canCreateAbsenceFor(c, c.data.staff.find((p) => p.name === item.employee));
  const noteOk = item.kind === 'Notiz' && canNoteFor(c, item.employee);
  if (item.kind === 'Arbeitsort') return own || canSetWorkplaceFor(c, item.employee);
  return canManageTeam(c, item.team) || own || absenceOk || noteOk || (!item.isAbsence && canEditEntry(c, item.team, item.employee, areaOf(item)));
}

/* ---------------- Löschen ---------------- */
/** Mehrere Einträge auf einmal löschen (Markierung + Entf) */
export async function deleteEntries(ids: string[]): Promise<ActionResult<{ count: number }>> {
  return withCtx(async (c) => {
    const list = c.data.entries.filter((a) => (ids || []).slice(0, 500).includes(a.id));
    const ok_ = list.filter((a) => mayChangeEntry(c, a) && !selfLockedOffice(c, a));
    if (!ok_.length) return fail(list.length ? 'Du darfst diese Einträge nicht löschen.' : 'Die Einträge wurden nicht gefunden.');
    await prisma.entry.deleteMany({ where: { id: { in: ok_.map((a) => a.id) } } });
    const dates = [...new Set(ok_.map((a) => a.date))].sort();
    const area = ok_[0].kind === 'Bereitschaft' ? 'Bereitschaft' : 'Dienstplan';
    await audit(c, 'Gelöscht', area, `${ok_.length} ${ok_.length === 1 ? 'Eintrag' : 'Einträge'} · ${F.fmtIsoDate(dates[0])}${dates.length > 1 ? ' – ' + F.fmtIsoDate(dates[dates.length - 1]) : ''}`, {
      title: 'Einträge gelöscht',
      object: [...new Set(ok_.map((a) => a.employee))].slice(0, 6).join(', '),
    });
    const skipped = list.length - ok_.length;
    return ok(`${ok_.length} ${ok_.length === 1 ? 'Eintrag' : 'Einträge'} gelöscht${skipped ? ` (${skipped} ohne Berechtigung ausgelassen)` : ''}.`, { count: ok_.length });
  });
}

export async function deleteEntry(id: string): Promise<ActionResult> {
  return withCtx(async (c) => {
    const item = c.data.entries.find((a) => a.id === id);
    if (!item) return fail('Der Eintrag wurde nicht gefunden.');
    if (selfLockedOffice(c, item)) return fail(OFFICE_LOCK_MSG);
    if (!mayChangeEntry(c, item)) return fail('Du darfst Einträge dieses Teams nicht löschen.');
    await prisma.entry.delete({ where: { id } });
    const owner = c.data.staff.find((p) => p.name === item.employee);
    if (owner && owner.id !== c.user.id && (item.kind === 'Dienstplan' || item.kind === 'Bereitschaft') && !item.isAbsence)
      await dispatchExternal([{ recipientId: owner.id, event: 'changedEntry', title: item.kind === 'Bereitschaft' ? 'Bereitschaft gelöscht' : 'Dienst gelöscht', message: `${item.shift}${item.start ? ' · ' + item.start + '–' + item.end + ' Uhr' : ''} · ${F.fmtIsoDate(item.date)} · gelöscht von ${c.user.name}`, link: `/${item.kind === 'Bereitschaft' ? 'bereitschaft' : 'dienstplan'}?date=${item.date}` }]);
    await audit(c, 'Gelöscht', item.kind === 'Bereitschaft' ? 'Bereitschaft' : 'Dienstplan', `${item.employee} · ${item.shift}${item.start ? ' ' + item.start + '–' + item.end : ''} · ${F.fmtIsoDate(item.date)}`, item.kind === 'Notiz' ? { title: 'Notiz gelöscht', object: item.employee, before: item.note } : {});
    return ok(item.kind === 'Arbeitsort' ? 'Arbeitsort wurde entfernt.' : item.kind === 'Notiz' ? 'Notiz gelöscht.' : 'Eintrag wurde gelöscht.');
  });
}

/* ---------------- Zwei Dienste tauschen (Ziehen auf einen belegten Tag) ---------------- */
export async function swapEntries(idA: string, idB: string): Promise<ActionResult> {
  return withCtx(async (c) => {
    const a = c.data.entries.find((x) => x.id === idA);
    const b = c.data.entries.find((x) => x.id === idB);
    if (!a || !b || a.id === b.id) return fail('Der Eintrag wurde nicht gefunden.');
    if (a.kind !== b.kind || a.isAbsence || b.isAbsence || (a.kind !== 'Dienstplan' && a.kind !== 'Bereitschaft')) return fail('Nur Dienste bzw. Bereitschaften lassen sich tauschen.');
    if (a.team !== b.team) return fail('Getauscht werden kann nur innerhalb desselben Teams.');
    const area = areaOf(a);
    if (!managesTeam(c, a.team, area) || !canEditEntry(c, a.team, a.employee, area) || !canEditEntry(c, b.team, b.employee, area)) return fail('Du darfst Einträge dieses Teams nicht bearbeiten.');
    const pa = c.data.staff.find((p) => p.name === a.employee);
    const pb = c.data.staff.find((p) => p.name === b.employee);
    if (!pa || !pb) return fail('Der Mitarbeiter konnte nicht zugeordnet werden.');
    if (a.kind === 'Dienstplan' && (isHoliday(a.date) || isHoliday(b.date)) && a.date !== b.date) return fail('An Feiertagen können keine Dienste eingetragen werden.');
    await prisma.$transaction([
      prisma.entry.update({ where: { id: a.id }, data: { date: isoToDate(b.date), employeeId: pb.id } }),
      prisma.entry.update({ where: { id: b.id }, data: { date: isoToDate(a.date), employeeId: pa.id } }),
    ]);
    await audit(c, 'Geändert', a.kind === 'Bereitschaft' ? 'Bereitschaft' : 'Dienstplan', `${a.employee} ⇄ ${b.employee} getauscht`, {
      title: (a.kind === 'Bereitschaft' ? 'Bereitschaften' : 'Dienste') + ' getauscht',
      object: `${a.shift} ⇄ ${b.shift}`,
      before: `${a.employee}: ${a.shift} (${F.fmtIsoDate(a.date)}) · ${b.employee}: ${b.shift} (${F.fmtIsoDate(b.date)})`,
      after: `${b.employee}: ${a.shift} (${F.fmtIsoDate(b.date)}) · ${a.employee}: ${b.shift} (${F.fmtIsoDate(a.date)})`,
    });
    await notifyAssignments(c, [{ ...a, employee: b.employee, date: b.date }, { ...b, employee: a.employee, date: a.date }], { changed: true });
    return ok(`${a.employee} und ${b.employee} haben getauscht.`);
  });
}

/* ---------------- Verschieben (Drag & Drop) ---------------- */
export async function moveEntry(id: string, date: string, employee?: string): Promise<ActionResult> {
  return withCtx(async (c) => {
    const item = c.data.entries.find((a) => a.id === id);
    if (!item || !validDateInput(date)) return fail('Der Eintrag wurde nicht gefunden.');
    const target = employee || item.employee;
    if (item.date === date && target === item.employee) return ok();
    if (selfLockedOffice(c, item)) return fail(OFFICE_LOCK_MSG);
    if (item.kind === 'Arbeitsort' && isHoliday(date)) return fail(`Am ${F.fmtWithWeekday(day(date))} ist Feiertag (${holidayName(date)}) – an Feiertagen kann kein Arbeitsort eingetragen werden.`);
    if (item.kind === 'Dienstplan' && !item.isAbsence && isHoliday(date)) return fail(`Am ${F.fmtWithWeekday(day(date))} ist Feiertag (${holidayName(date)}) – an Feiertagen können keine Dienste eingetragen werden, nur Bereitschaften.`);
    if (item.kind === 'Bereitschaft') {
      const st = standbyTimeByName(c.data.standbyTimes, c.data.teams, item.shift, item.team);
      if (st && !standbyDayOk(st, date)) return fail(`„${st.name}“ ist nur an diesen Tagen möglich: ${standbyDaysLabel(st)}.`);
    }
    if (item.kind === 'Arbeitsort') {
      if (!canSetWorkplaceFor(c, item.employee) || !canSetWorkplaceFor(c, target)) return fail('Den Arbeitsort anderer Mitarbeiter können nur Admins und deren Teamleiter ändern.');
    } else if (!canEditEntry(c, item.team, item.employee, areaOf(item)) || (target !== item.employee && !managesTeam(c, item.team, areaOf(item))))
      return fail('Du darfst Einträge dieses Teams nicht bearbeiten.');
    const team = c.data.teams.find((t) => t.name === item.team);
    const person = c.data.staff.find((p) => p.name === target);
    if (!person || !team || !team.memberIds.includes(person.id)) return fail('Einträge können nur innerhalb des eigenen Teams verschoben werden.');
    if (item.kind !== 'Arbeitsort' && c.data.entries.some((a) => a !== item && a.employee === target && a.date === date && a.kind === item.kind && !a.isAbsence))
      return fail(`${target} hat am ${F.fmtIsoDate(date)} bereits ${item.kind === 'Bereitschaft' ? 'eine Bereitschaft' : 'einen Dienst'}.`);
    await prisma.entry.update({ where: { id }, data: { date: isoToDate(date), employeeId: person.id } });
    await audit(c, 'Geändert', item.kind === 'Bereitschaft' ? 'Bereitschaft' : 'Dienstplan', `${item.shift} verschoben`, {
      title: (item.kind === 'Bereitschaft' ? 'Bereitschaft' : item.kind === 'Arbeitsort' ? 'Arbeitsort' : 'Dienst') + ' verschoben',
      object: item.shift,
      before: `${item.employee} · ${F.fmtIsoDate(item.date)}`,
      after: `${target} · ${F.fmtIsoDate(date)}`,
    });
    if (item.kind !== 'Arbeitsort') await notifyAssignments(c, [{ ...item, employee: target, date }], { changed: true });
    return ok('Eintrag verschoben.');
  });
}

/* ---------------- Abwesenheit ---------------- */
export interface AbsenceInput {
  employee: string;
  kind: string;
  from: string;
  to: string;
  start: string;
  end: string;
  note: string;
  /** Konflikt mit Diensten: je Tag entscheiden – 'duty' = Dienst behalten (keine Abwesenheit), 'absence' = Dienst entfernen */
  conflicts?: Record<string, 'duty' | 'absence'>;
}
/** ganztägige Abwesenheiten schließen einen Dienst aus */
const fullDayAbsence = (kind: string) => !TIMED_ABSENCES.includes(kind) && kind !== 'Urlaub 1/2 Tag';
export async function createAbsence(inp: AbsenceInput): Promise<ActionResult> {
  return withCtx(async (c) => {
    const person = c.data.staff.find((p) => p.name === inp.employee);
    if (!person || !inp.kind || !inp.from) return fail('Bitte Mitarbeiter, Abwesenheitsart und Startdatum auswählen.');
    if (!canCreateAbsenceFor(c, person)) return fail('Du kannst Abwesenheiten nur für Mitarbeiter deines eigenen Teams eintragen.');
    const to = inp.to || inp.from;
    if (!validDateInput(inp.from) || !validDateInput(to)) return fail(DATE_RANGE_MSG);
    if (to < inp.from) return fail('Das Enddatum darf nicht vor dem Startdatum liegen.');
    const days = daysBetween(inp.from, to) + 1;
    if (days > 366) return fail('Der Zeitraum darf höchstens 366 Tage umfassen.');
    let start = '',
      end = '';
    if (TIMED_ABSENCES.includes(inp.kind)) {
      start = inp.start;
      end = inp.end;
      if (!T.test(start) || !T.test(end)) return fail('Bitte die Uhrzeit eintragen.');
      if (end <= start) return fail('Die Endzeit muss nach der Beginnzeit liegen.');
    }
    const team = absenceTeamFor(c, person)?.name || 'Ohne Team';
    const note = String(inp.note || '').trim().slice(0, 500);
    let items: Entry[] = Array.from({ length: days }, (_, i) => ({ id: '', kind: 'Dienstplan', team, employee: person.name, shift: inp.kind, start, end, date: isoDate(addDays(day(inp.from), i)), isAbsence: true, note, color: '#d69b38' }));
    /* Urlaub ohne Freigabe-Recht: zusätzlich zum Dienst als „Urlaub?“ eintragen und Teamleitung/Stellvertretung fragen */
    if (isVacationKind(inp.kind) && !vacationDirect(c, person)) {
      items = items.map((it) => ({ ...it, approval: 'pending' as const }));
      const created = await insertEntries(c, items);
      const span = `${F.fmtIsoDate(inp.from)}${days > 1 ? ' – ' + F.fmtIsoDate(to) : ''}`;
      await audit(c, 'Erstellt', 'Abwesenheit', `${person.name} · ${inp.kind} (wartet auf Freigabe) · ${span}`);
      const approvers = vacationApprovers(c.data, person.id).map((id) => c.data.staff.find((p) => p.id === id)).filter((p): p is NonNullable<typeof p> => !!p && p.id !== person.id);
      for (const p of approvers) await notifyPerson(c, p, 'Urlaub zur Freigabe', `${person.name} möchte ${inp.kind}: ${span}${note ? ' – ' + note : ''}. Bitte im Dienstplan bestätigen oder ablehnen.`, { targetDate: inp.from });
      void created;
      return ok(`${inp.kind} eingetragen – wartet auf Freigabe durch die Teamleitung.`);
    }
    /* Konflikt mit eingetragenen Diensten: nicht stillschweigend eintragen – je Tag muss entschieden sein */
    let removed = 0;
    if (fullDayAbsence(inp.kind)) {
      const duties = c.data.entries.filter((a) => a.employee === person.name && a.kind === 'Dienstplan' && !a.isAbsence && a.date >= inp.from && a.date <= to);
      if (duties.length) {
        const ch = inp.conflicts || {};
        const open = duties.filter((a) => !ch[a.date]);
        if (open.length) return fail(`${person.name} hat an ${open.length === 1 ? 'einem Tag' : open.length + ' Tagen'} schon einen Dienst – bitte je Tag entscheiden, ob der Dienst oder die Abwesenheit bleibt.`);
        const drop = duties.filter((a) => ch[a.date] === 'absence');
        if (drop.some((a) => !mayChangeEntry(c, a))) return fail('Du darfst die Dienste dieses Mitarbeiters nicht entfernen – bitte „Dienst behalten“ wählen.');
        const keep = new Set(duties.filter((a) => ch[a.date] === 'duty').map((a) => a.date));
        items = items.filter((it) => !keep.has(it.date));
        if (drop.length) {
          await prisma.entry.deleteMany({ where: { id: { in: drop.map((a) => a.id) } } });
          removed = drop.length;
          await audit(c, 'Gelöscht', 'Dienstplan', `${person.name} · ${drop.length} ${drop.length === 1 ? 'Dienst' : 'Dienste'} wegen ${inp.kind} entfernt`);
        }
        if (!items.length) return ok('Die Dienste bleiben – es wurde keine Abwesenheit eingetragen.');
      }
    }
    const created = await insertEntries(c, items);
    await audit(c, 'Erstellt', 'Abwesenheit', `${person.name} · ${inp.kind} · ${F.fmtIsoDate(inp.from)}${days > 1 ? ' – ' + F.fmtIsoDate(to) : ''}`);
    await notifyAssignments(c, created, { absence: true });
    const n = items.length;
    return ok((n === 1 ? 'Abwesenheit wurde eingetragen.' : `Abwesenheit für ${n} Tage wurde eingetragen.`) + (removed ? ` ${removed} ${removed === 1 ? 'Dienst wurde' : 'Dienste wurden'} entfernt.` : ''));
  });
}

/* ---------------- Urlaub freigeben / ablehnen ---------------- */
export async function decideVacation(inp: { id: string; approve: boolean; message?: string; removeDuties?: boolean }): Promise<ActionResult> {
  return withCtx(async (c) => {
    const a = c.data.entries.find((x) => x.id === inp.id);
    if (!a || a.approval !== 'pending') return fail('Dieser Urlaub wartet nicht (mehr) auf Freigabe.');
    if (!canDecideVacation(c, a.team, a.employee)) return fail('Nur Teamleitung oder Stellvertretung kann den Urlaub freigeben – den eigenen Antrag nicht.');
    /* zusammenhängender Zeitraum desselben Antrags (Lücken bis 3 Tage, z. B. Wochenende) */
    const all = c.data.entries.filter((x) => x.approval === 'pending' && x.employee === a.employee && x.shift === a.shift).sort((x, y) => x.date.localeCompare(y.date));
    const i0 = all.findIndex((x) => x.id === a.id);
    let lo = i0,
      hi = i0;
    while (lo > 0 && daysBetween(all[lo - 1].date, all[lo].date) <= 3) lo--;
    while (hi < all.length - 1 && daysBetween(all[hi].date, all[hi + 1].date) <= 3) hi++;
    const run = all.slice(lo, hi + 1);
    const span = `${F.fmtIsoDate(run[0].date)}${run.length > 1 ? ' – ' + F.fmtIsoDate(run[run.length - 1].date) : ''}`;
    const person = c.data.staff.find((p) => p.name === a.employee);
    const msg = String(inp.message || '').trim().slice(0, 200);
    if (!inp.approve) {
      await prisma.entry.deleteMany({ where: { id: { in: run.map((x) => x.id) } } });
      await audit(c, 'Gelöscht', 'Abwesenheit', `${a.employee} · ${a.shift} abgelehnt · ${span}`);
      await notifyPerson(c, person, `${a.shift} abgelehnt`, `Dein Antrag (${a.shift}, ${span}) wurde von ${c.user.name} abgelehnt.${msg ? ' ' + msg : ''}`, { targetDate: run[0].date });
      return ok(`${a.shift} von ${a.employee} abgelehnt.`);
    }
    const team = c.data.teams.find((t) => t.name === a.team);
    const note = msg || teamSettings(team).vacationApprovedMsg;
    await prisma.entry.updateMany({ where: { id: { in: run.map((x) => x.id) } }, data: { approval: 'approved', approvalNote: note } });
    let removed = 0;
    if (inp.removeDuties && fullDayAbsence(a.shift)) {
      const dates = new Set(run.map((x) => x.date));
      const duties = c.data.entries.filter((x) => x.employee === a.employee && x.kind === 'Dienstplan' && !x.isAbsence && dates.has(x.date) && mayChangeEntry(c, x));
      if (duties.length) {
        await prisma.entry.deleteMany({ where: { id: { in: duties.map((x) => x.id) } } });
        removed = duties.length;
      }
    }
    await audit(c, 'Geändert', 'Abwesenheit', `${a.employee} · ${a.shift} freigegeben · ${span}${removed ? ` · ${removed} Dienste entfernt` : ''}`);
    await notifyPerson(c, person, `${a.shift} bestätigt`, `${note} (${a.shift}, ${span}) – bestätigt von ${c.user.name}.`, { targetDate: run[0].date });
    return ok(`${a.shift} von ${a.employee} freigegeben${removed ? ` – ${removed} ${removed === 1 ? 'Dienst' : 'Dienste'} entfernt` : ''}.`);
  });
}

/* ---------------- Arbeitsort ---------------- */
function workdays(from: string, to: string): string[] | null {
  if (!validDateInput(from) || !validDateInput(to) || to < from) return null;
  const out: string[] = [];
  // Arbeitsort nur an Werktagen: Wochenenden und Feiertage werden übersprungen
  for (let c = day(from); isoDate(c) <= to && out.length < 400; c = addDays(c, 1)) if (c.getDay() !== 0 && c.getDay() !== 6 && !isHoliday(isoDate(c))) out.push(isoDate(c));
  return out;
}
/* Arbeitsort anderer Mitarbeiter: Admins für alle, Teamleiter für die Mitarbeiter ihrer Teams (siehe canSetWorkplaceFor) */

/** Für gesperrte eigene Bürotage eine Bestätigung bei Teamleiter/Stellvertretung anfragen */
async function requestOfficeChange(c: Ctx, person: { id: string; name: string }, dates: string[], target: 'Homeoffice' | 'Entfernen', reason: string): Promise<string | null> {
  const open = c.data.workplaceRequests.filter((r) => r.status === 'offen' && r.employeeId === person.id);
  const dup = dates.find((d) => open.some((r) => r.dates.includes(d)));
  if (dup) return `Für den ${F.fmtIsoDate(dup)} wartet bereits eine Anfrage auf Bestätigung.`;
  const approvers = workplaceApprovers(c.data, person.id).map((id) => c.data.staff.find((p) => p.id === id)).filter((p): p is NonNullable<typeof p> => !!p);
  if (!approvers.length) return 'Es ist kein Teamleiter, keine Stellvertretung und keine Abteilungsleitung hinterlegt, die die Änderung bestätigen könnte.';
  const req = await prisma.workplaceRequest.create({ data: { employeeId: person.id, dates: dates as never, target, reason, approverIds: approvers.map((p) => p.id) as never } });
  const when = dates.length === 1 ? F.fmtIsoDate(dates[0]) : `${dates.length} Bürotage (${F.fmtIsoDate(dates[0])} – ${F.fmtIsoDate(dates[dates.length - 1])})`;
  for (const p of approvers)
    await notifyPerson(c, p, 'Anfrage: Bürotag ändern', `${person.name} möchte ${when} ${WP_TARGET_TEXT[target]} (weniger als 24 Std. vor Dienstbeginn). Grund: ${reason}`, { requestId: req.id, targetDate: dates[0] });
  await audit(c, 'Erstellt', 'Arbeitsort', `Anfrage ${person.name} · ${WP_TARGET_TEXT[target]} · ${when}`, { title: 'Bürotag-Änderung angefragt', object: person.name, after: reason });
  return null;
}

export async function saveWorkplace(inp: { employee: string; type: 'Homeoffice' | 'Büro'; from: string; to: string; remove?: boolean; reason?: string; only?: string[] }): Promise<ActionResult> {
  return withCtx(async (c) => {
    const person = inp.employee && canSetWorkplaceFor(c, inp.employee) ? c.data.staff.find((p) => p.name === inp.employee) : c.data.staff.find((p) => p.id === c.user.id);
    if (!person) return fail('Der Mitarbeiter konnte nicht zugeordnet werden.');
    const d0 = workdays(inp.from, inp.to || inp.from);
    if (!d0) return fail('Bitte einen gültigen Zeitraum auswählen.');
    /* mit Strg einzeln ausgewählte Tage */
    const d = Array.isArray(inp.only) && inp.only.length ? d0.filter((x) => inp.only!.includes(x)) : d0;
    if (d.length > 366) return fail('Der Zeitraum darf höchstens 366 Tage umfassen.');
    if (!d.length) return fail('Am Wochenende und an Feiertagen kann kein Arbeitsort eingetragen werden.');
    let existing = c.data.entries.filter((a) => a.kind === 'Arbeitsort' && a.employee === person.name && d.includes(a.date));
    /* 24-Stunden-Sperre: eigene Bürotage nur mit Bestätigung von Teamleiter/Stellvertretung ändern */
    const lockedDays = person.id === c.user.id && officeLockEnabled(c.data, person.name) ? existing.filter((a) => (inp.remove || inp.type === 'Homeoffice') && isLockedOffice(c.data.entries, a)).map((a) => a.date) : [];
    let requested = '';
    if (lockedDays.length) {
      const reason = String(inp.reason || '').trim().slice(0, 300);
      if (!reason) return fail(OFFICE_LOCK_MSG);
      const err = await requestOfficeChange(c, person, lockedDays, inp.remove ? 'Entfernen' : 'Homeoffice', reason);
      if (err) return fail(err);
      requested = `Für ${lockedDays.length === 1 ? 'den gesperrten Bürotag' : `${lockedDays.length} gesperrte Bürotage`} wurde eine Bestätigung beim Teamleiter angefragt.`;
      existing = existing.filter((a) => !lockedDays.includes(a.date));
      d.splice(0, d.length, ...d.filter((x) => !lockedDays.includes(x)));
      if (!d.length || (inp.remove && !existing.length)) return ok(requested + ' Bis dahin bleibt der Bürotag bestehen.');
    }
    if (inp.remove) {
      if (!existing.length) return fail('Im Zeitraum ist kein Arbeitsort eingetragen.');
      await prisma.entry.deleteMany({ where: { id: { in: existing.map((e) => e.id) } } });
      await audit(c, 'Gelöscht', 'Arbeitsort', `${person.name} · ${existing.length} ${existing.length === 1 ? 'Tag' : 'Tage'}`);
      return ok((existing.length === 1 ? 'Arbeitsort entfernt.' : `Arbeitsort an ${existing.length} Tagen entfernt.`) + (requested ? ' ' + requested : ''));
    }
    const team = absenceTeamFor(c, person)?.name || 'Ohne Team';
    const color = inp.type === 'Homeoffice' ? '#159da8' : '#3979bd';
    const teamId = c.data.teams.find((t) => t.name === team)?.id ?? null;
    await prisma.$transaction(async (tx) => {
      for (const date of d) {
        const ex = existing.find((a) => a.date === date);
        if (ex) await tx.entry.update({ where: { id: ex.id }, data: { shift: inp.type, color, teamId } });
        else await tx.entry.create({ data: entryData(c, { id: '', kind: 'Arbeitsort', team, employee: person.name, shift: inp.type, date, color, start: '', end: '' }) });
      }
    });
    await audit(c, 'Erstellt', 'Arbeitsort', `${person.name} · ${inp.type} · ${F.fmtIsoDate(d[0])}${d.length > 1 ? ' – ' + F.fmtIsoDate(d[d.length - 1]) : ''}`);
    return ok((d.length === 1 ? 'Arbeitsort gespeichert.' : `Arbeitsort für ${d.length} Tage gespeichert.`) + (requested ? ' ' + requested : ''));
  });
}

/* ---------------- Notizen ---------------- */
export async function saveNote(inp: { id?: string; employee: string; date: string; text: string }): Promise<ActionResult> {
  return withCtx(async (c) => {
    if (!featureOn(c.data.settings, 'notes')) return fail('Notizen sind vom Admin ausgeschaltet.');
    const text = String(inp.text || '').trim().slice(0, 500);
    if (!text) return fail('Bitte einen Text eingeben.');
    if (!validDateInput(inp.date)) return fail('Bitte ein gültiges Datum wählen.');
    if (!canNoteFor(c, inp.employee)) return fail('Für diese Person darfst du keine Notiz anlegen.');
    const p = c.data.staff.find((x) => x.name === inp.employee)!;
    const mine = currentUserTeamNames(c);
    const ts = c.data.teams.filter((t) => t.memberIds.includes(p.id));
    const team = (ts.find((t) => mine.includes(t.name)) || ts[0])?.name || '';
    if (inp.id) {
      const ex = c.data.entries.find((a) => a.id === inp.id && a.kind === 'Notiz');
      if (!ex || !canNoteFor(c, ex.employee)) return fail('Diese Notiz darfst du nicht bearbeiten.');
      await prisma.entry.update({ where: { id: ex.id }, data: { ...entryData(c, { ...ex, employee: p.name, team, date: inp.date, note: text }), authorId: undefined } });
      await audit(c, 'Geändert', 'Dienstplan', `Notiz · ${p.name}`, { title: 'Notiz geändert', object: `${p.name} · ${F.fmtIsoDate(inp.date)}`, before: ex.note, after: text });
      return ok('Notiz gespeichert.');
    }
    await prisma.entry.create({ data: entryData(c, { id: '', kind: 'Notiz', team, employee: p.name, shift: 'Notiz', start: '', end: '', date: inp.date, note: text, color: '#e0a800' }, c.user.id) });
    await audit(c, 'Erstellt', 'Dienstplan', `Notiz · ${p.name}`, { title: 'Notiz hinzugefügt', object: `${p.name} · ${F.fmtIsoDate(inp.date)}`, after: text });
    return ok('Notiz gespeichert.');
  });
}

export async function saveTeamNote(inp: { id?: string; team: string; date: string; text: string }): Promise<ActionResult> {
  return withCtx(async (c) => {
    if (!featureOn(c.data.settings, 'notes')) return fail('Notizen sind vom Admin ausgeschaltet.');
    const text = String(inp.text || '').trim().slice(0, 300);
    if (!text) return fail('Bitte einen Text eingeben.');
    if (!validDateInput(inp.date)) return fail('Bitte ein gültiges Datum wählen.');
    if (!teamNoteTeams(c).includes(inp.team)) return fail('Für dieses Team darfst du keine Teamnotiz anlegen.');
    const team = c.data.teams.find((t) => t.name === inp.team)!;
    if (inp.id) {
      const ex = c.data.teamNotes.find((n) => n.id === inp.id);
      if (!ex || !canChangeTeamNote(c, ex)) return fail('Diese Teamnotiz darfst du nicht bearbeiten – nur die Teamleitung oder wer sie geschrieben hat.');
      await prisma.teamNote.update({ where: { id: ex.id }, data: { teamId: team.id, date: isoToDate(inp.date), text } });
      await audit(c, 'Geändert', 'Dienstplan', `Teamnotiz · ${team.name}`, { title: 'Teamnotiz geändert', object: `${team.name} · ${F.fmtIsoDate(inp.date)}`, before: ex.text, after: text });
      return ok('Teamnotiz gespeichert.');
    }
    await prisma.teamNote.create({ data: { teamId: team.id, date: isoToDate(inp.date), text, authorId: c.user.id } });
    await audit(c, 'Erstellt', 'Dienstplan', `Teamnotiz · ${team.name}`, { title: 'Teamnotiz hinzugefügt', object: `${team.name} · ${F.fmtIsoDate(inp.date)}`, after: text });
    return ok('Teamnotiz gespeichert.');
  });
}

export async function deleteTeamNote(id: string): Promise<ActionResult> {
  return withCtx(async (c) => {
    const n = c.data.teamNotes.find((x) => x.id === id);
    if (!n || !canChangeTeamNote(c, n)) return fail('Diese Teamnotiz darfst du nicht löschen – nur die Teamleitung oder wer sie geschrieben hat.');
    await prisma.teamNote.delete({ where: { id } });
    await audit(c, 'Gelöscht', 'Dienstplan', `Teamnotiz · ${n.team}`, { title: 'Teamnotiz gelöscht', object: `${n.team} · ${F.fmtIsoDate(n.date)}`, before: n.text });
    return ok('Teamnotiz gelöscht.');
  });
}

/* ---------------- Bereitschaft übergeben (Vertretung) ---------------- */
export async function handOverStandby(inp: { ids: string[]; employee: string; from: string; to: string }): Promise<ActionResult> {
  return withCtx(async (c) => {
    const items = inp.ids.map((id) => c.data.entries.find((a) => a.id === id)).filter((a): a is Entry => !!a && a.kind === 'Bereitschaft');
    if (!items.length) return fail('Keine Bereitschaft gefunden.');
    if (!managesTeam(c, items[0].team, 'Bereitschaft')) return fail('Du darfst Bereitschaften dieses Teams nicht bearbeiten.');
    const person = c.data.staff.find((p) => p.name === inp.employee);
    const team = c.data.teams.find((t) => t.name === items[0].team);
    if (!person || !team?.memberIds.includes(person.id)) return fail('Bitte eine Person aus dem Team wählen.');
    const affected = items.filter((a) => a.date >= inp.from && a.date <= inp.to);
    const clash = affected.find((a) => c.data.entries.some((x) => x.kind === 'Bereitschaft' && x.employee === person.name && x.date === a.date));
    if (clash) return fail(`${person.name} hat am ${F.fmtIsoDate(clash.date)} bereits eine Bereitschaft.`);
    await prisma.entry.updateMany({ where: { id: { in: affected.map((a) => a.id) } }, data: { employeeId: person.id } });
    await audit(c, 'Geändert', 'Bereitschaft', `${items[0].employee} → ${person.name}`, { title: 'Bereitschaft getauscht', object: team.name, before: items[0].employee, after: person.name });
    await notifyAssignments(c, affected.map((a) => ({ ...a, employee: person.name })));
    return ok(`${affected.length} ${affected.length === 1 ? 'Tag' : 'Tage'} an ${person.name} übergeben.`);
  });
}

/* ---------------- Rotation ---------------- */
export async function runStandbyRotation(inp: { teams: string[]; timeId: string; from: string; to: string; mode: 'week' | 'day'; keep: boolean; start?: string; end?: string }): Promise<ActionResult> {
  return withCtx(async (c) => {
    const avail = manageableTeams(c, 'Bereitschaft');
    const chosen = avail.filter((t) => inp.teams.includes(t.name));
    if (!chosen.length) return fail('Bitte mindestens ein Team wählen.');
    if (!validDateInput(inp.from) || !validDateInput(inp.to) || inp.to < inp.from) return fail('Das Enddatum darf nicht vor dem Startdatum liegen.');
    if (daysBetween(inp.from, inp.to) + 1 > 366) return fail('Bitte einen Zeitraum von höchstens 366 Tagen auswählen.');
    const st = c.data.standbyTimes.find((x) => x.id === inp.timeId);
    if (!st) return fail('Bereitschaftszeit nicht gefunden.');
    const bad = chosen.filter((t) => !standbyTimeForTeam(st, t.name, c.data.teams));
    if (bad.length) return fail(`„${st.name}“ ist für ${bad.map((t) => t.name).join(', ')} nicht freigegeben. Bitte diese Teams abwählen oder eine andere Bereitschaftszeit wählen.`);
    if (!eachDayIso(inp.from, inp.to).some((d) => standbyDayOk(st, d))) return fail(`„${st.name}“ ist nur an diesen Tagen möglich: ${standbyDaysLabel(st)} – im Zeitraum liegt kein passender Tag.`);
    const variable = isVariableStandby(st);
    if (variable && (!T.test(inp.start || '') || !T.test(inp.end || '') || inp.start === inp.end)) return fail(`${st.name} ist eine variable Bereitschaft – bitte Beginn und Ende eingeben.`);
    const res = planStandbyRotation({
      entries: c.data.entries,
      teams: chosen.map((t) => ({ name: t.name, standbyColor: t.standbyColor, members: standbyRotationMembers(t, c.data.staff).map((p) => p.name) })),
      time: st,
      group: c.data.standbyGroups.find((g) => g.id === st.groupId),
      from: inp.from,
      to: inp.to,
      mode: inp.mode,
      keep: inp.keep,
      start: variable ? inp.start : undefined,
      end: variable ? inp.end : undefined,
    });
    if (res.removed.length) await prisma.entry.deleteMany({ where: { id: { in: res.removed } } });
    const created = await insertEntries(c, res.created);
    await audit(c, 'Erstellt', 'Bereitschaft', `${created.length} Einträge · ${chosen.map((t) => t.name).join(', ')}`, { title: 'Rotation automatisch geplant', object: `${F.fmtIsoDate(inp.from)} – ${F.fmtIsoDate(inp.to)}`, after: `${created.length} Bereitschaften angelegt` });
    await notifyAssignments(c, created);
    return ok(created.length ? `${created.length} Bereitschaften wurden eingeteilt.` : 'Keine Lücken gefunden – nichts zu tun.');
  });
}

export async function runDutyRotation(inp: { teams: string[]; shifts: string[]; from: string; to: string; mode: 'week' | 'day'; keep: boolean }): Promise<ActionResult> {
  return withCtx(async (c) => {
    const avail = manageableTeams(c, 'Dienstplan').filter((t) => c.data.shiftTypes.some((s) => s.team === t.name));
    const chosen = avail.filter((t) => inp.teams.includes(t.name));
    if (!chosen.length) return fail('Bitte mindestens ein Team wählen.');
    if (!inp.shifts.length) return fail('Bitte mindestens einen Dienst wählen.');
    if (!validDateInput(inp.from) || !validDateInput(inp.to)) return fail(DATE_RANGE_MSG);
    if (inp.to < inp.from) return fail('Das Enddatum darf nicht vor dem Startdatum liegen.');
    if (daysBetween(inp.from, inp.to) + 1 > 366) return fail('Bitte einen Zeitraum von höchstens 366 Tagen auswählen.');
    const res = planDutyRotation({
      entries: c.data.entries,
      teams: chosen.map((t) => ({
        name: t.name,
        members: rotationMembers(t, c.data.staff).map((p) => p.name),
        shifts: inp.shifts.map((n) => c.data.shiftTypes.find((s) => s.team === t.name && s.name === n)).filter((s): s is NonNullable<typeof s> => !!s),
        favorites: Object.fromEntries(
          Object.entries(teamSettings(t).dutyFavorites)
            .map(([id, list]) => [c.data.staff.find((p) => p.id === id)?.name || '', list] as const)
            .filter(([name]) => !!name),
        ),
      })),
      from: inp.from,
      to: inp.to,
      mode: inp.mode,
      keep: inp.keep,
    });
    if (res.removed.length) await prisma.entry.deleteMany({ where: { id: { in: res.removed } } });
    const created = await insertEntries(c, res.created);
    const s = res.stats;
    await audit(c, 'Erstellt', 'Dienstplan', `${created.length} Einträge · ${chosen.map((t) => t.name).join(', ')} · ${inp.shifts.join(' / ')}`, {
      title: 'Dienst-Rotation automatisch geplant',
      object: `${F.fmtIsoDate(inp.from)} – ${F.fmtIsoDate(inp.to)}`,
      after: `${created.length} Dienste angelegt${s.moved ? `, ${s.moved} wegen Abwesenheit umverteilt` : ''}`,
    });
    await notifyAssignments(c, created);
    const extra = [s.absent ? `${s.absent}× abwesend` : '', s.dayFree ? `${s.dayFree}× dienstfrei (kein passender bzw. ausgewählter Dienst mehr frei)` : '', s.noShift.length ? `ohne passende Dienste: ${s.noShift.join(', ')}` : '']
      .filter(Boolean)
      .join(' · ');
    const uf = Object.entries(s.unfilledShifts);
    const wish = uf.length ? ` Unbesetzt (niemand verfügbar bzw. ausgewählt): ${uf.map(([n, c]) => `${n} ${c}×`).join(', ')}.` : '';
    return ok(
      created.length
        ? `${created.length} Dienste wurden eingeteilt.${wish}${extra ? ' Ausgelassen: ' + extra + '.' : ''}${s.moved ? ` ${s.moved} ${s.moved === 1 ? 'Dienst wurde' : 'Dienste wurden'} wegen Abwesenheit umverteilt.` : ''}${s.unfilled && !uf.length ? ` Achtung: ${s.unfilled}× blieb ein Dienst unbesetzt (zu wenige Personen).` : ''}${s.shortRest ? ` Hinweis: ${s.shortRest}× weniger als 11 Std. Ruhezeit zum Vortag.` : ''}`
        : `Keine freien Plätze gefunden – nichts zu tun.${extra ? ' Ausgelassen: ' + extra + '.' : ''}`,
    );
  });
}

/* ---------------- Archivieren (älter als 12 Monate) ---------------- */
export async function archiveOldEntries(): Promise<ActionResult<{ count: number }>> {
  return withCtx(async (c) => {
    if (c.user.role !== 'Admin') return fail('Nur Admins können archivieren.');
    const cut = new Date();
    cut.setFullYear(cut.getFullYear() - 1);
    const cutIso = isoDate(cut);
    const old = c.data.entries.filter((a) => a.date < cutIso);
    if (!old.length) return fail('Keine Einträge älter als 12 Monate.');
    await prisma.entry.deleteMany({ where: { date: { lt: isoToDate(cutIso) } } });
    await audit(c, 'Gelöscht', 'Dienstplan', `${old.length} Einträge vor dem ${F.fmt(cut)} archiviert`, { title: 'Alte Einträge archiviert' });
    return ok(`${old.length} Einträge archiviert.`, { count: old.length });
  });
}

/* ---------------- Rückgängig (Strg Z) ----------------
   Stellt den Zustand vor der letzten eigenen Änderung wieder her: neu angelegte Einträge werden
   entfernt, gelöschte bzw. geänderte Einträge mit ihrer ursprünglichen ID wiederhergestellt. */
export async function restoreEntries(inp: { label: string; remove: string[]; upsert: Entry[] }): Promise<ActionResult> {
  return withCtx(async (c) => {
    const label = String(inp?.label || 'Änderung').slice(0, 120);
    const remove = Array.isArray(inp?.remove) ? inp.remove.filter((x) => typeof x === 'string').slice(0, 2000) : [];
    const upsert = Array.isArray(inp?.upsert) ? inp.upsert.filter((e) => e && typeof e.id === 'string' && e.id && validDateInput(e.date)).slice(0, 2000) : [];
    if (!remove.length && !upsert.length) return fail('Nichts zum Rückgängigmachen.');
    const removeItems = remove.map((id) => c.data.entries.find((a) => a.id === id)).filter((a): a is Entry => !!a);
    for (const e of removeItems) if (!mayChangeEntry(c, e)) return fail('Du darfst diese Änderung nicht zurücknehmen.');
    if ([...removeItems, ...upsert.map((e) => c.data.entries.find((a) => a.id === e.id)).filter((a): a is Entry => !!a)].some((a) => selfLockedOffice(c, a))) return fail(OFFICE_LOCK_MSG);
    for (const e of upsert) {
      if (!mayChangeEntry(c, e, { ignoreLock: true })) return fail('Du darfst diese Änderung nicht zurücknehmen.');
      const now = c.data.entries.find((a) => a.id === e.id);
      if (now && !mayChangeEntry(c, now)) return fail('Du darfst diese Änderung nicht zurücknehmen.');
    }
    /* Verfasser nie vom Browser übernehmen: bestehende Einträge behalten ihren Verfasser aus der Datenbank,
       gelöschte bekommen ihn aus dem Löschprotokoll (EntryTombstone); sonst wer rückgängig macht */
    const missing = upsert.filter((e) => !c.data.entries.some((a) => a.id === e.id)).map((e) => e.id);
    const tombs = missing.length ? await prisma.entryTombstone.findMany({ where: { id: { in: missing } } }) : [];
    const authorOf = (e: Entry): string | undefined => {
      const now = c.data.entries.find((a) => a.id === e.id);
      if (now) return now.author ? c.data.staff.find((p) => p.name === now.author)?.id : undefined;
      const t = tombs.find((x) => x.id === e.id);
      return t ? t.authorId ?? undefined : c.user.id;
    };
    await prisma.$transaction([
      ...(removeItems.length ? [prisma.entry.deleteMany({ where: { id: { in: removeItems.map((e) => e.id) } } })] : []),
      ...upsert.map((e) => {
        const data = entryData(c, e, authorOf(e));
        return prisma.entry.upsert({ where: { id: e.id }, create: { id: e.id, ...data }, update: data });
      }),
    ]);
    const area = [...removeItems, ...upsert].some((e) => e.kind === 'Bereitschaft') ? 'Bereitschaft' : 'Dienstplan';
    await audit(c, 'Geändert', area, 'Rückgängig: ' + label, { title: 'Änderung rückgängig gemacht', object: label });
    return ok('Rückgängig: ' + label);
  });
}

/* ---------------- Rotation: Wunschdienste / Bereitschaftspersonen je Team ---------------- */
export async function saveRotationSettings(inp: { team: string; area: 'Dienstplan' | 'Bereitschaft'; dutyFavorites?: Record<string, string[]>; standbyIds?: string[] }): Promise<ActionResult> {
  return withCtx(async (c) => {
    const t = manageableTeams(c, inp.area).find((x) => x.name === inp.team);
    if (!t) return fail('Für dieses Team darfst du die Rotation nicht einstellen.');
    const st = teamSettings(t);
    const next = { ...st };
    const changes: string[] = [];
    const nameOf = (id: string) => c.data.staff.find((p) => p.id === id)?.name || id;
    if (inp.area === 'Dienstplan' && inp.dutyFavorites) {
      const shiftNames = new Set(c.data.shiftTypes.filter((s) => s.team === t.name).map((s) => s.name));
      const fav: Record<string, string[]> = {};
      Object.entries(inp.dutyFavorites).forEach(([id, list]) => {
        if (!t.memberIds.includes(id) || !Array.isArray(list)) return;
        const l = [...new Set(list.filter((n) => typeof n === 'string' && shiftNames.has(n)))].slice(0, 20);
        if (l.length) fav[id] = l;
      });
      next.dutyFavorites = fav;
      changes.push(Object.keys(fav).length ? `Wunschdienste: ${Object.entries(fav).map(([id, l]) => `${nameOf(id)} (${l.join(', ')})`).join('; ')}` : 'Wunschdienste entfernt');
    }
    if (inp.area === 'Bereitschaft' && inp.standbyIds) {
      const ids = [...new Set(inp.standbyIds.filter((id) => typeof id === 'string' && t.memberIds.includes(id)))];
      if (!ids.length) return fail('Bitte mindestens eine Person für die Bereitschaft auswählen.');
      next.standbyIds = ids;
      changes.push(`Bereitschaft machen: ${ids.map(nameOf).join(', ')}`);
    }
    if (!changes.length || JSON.stringify(next) === JSON.stringify(st)) return ok('');
    await prisma.team.update({ where: { id: t.id }, data: { settings: next as never } });
    await audit(c, 'Geändert', inp.area, `${t.name}: ${changes.join(' · ')}`, { title: inp.area === 'Bereitschaft' ? 'Bereitschaftspersonen festgelegt' : 'Wunschdienste festgelegt', object: t.name });
    return ok(inp.area === 'Bereitschaft' ? `Bereitschaftspersonen für ${t.name} gespeichert.` : `Wunschdienste für ${t.name} gespeichert.`);
  });
}

/* ---------------- Zeitraum löschen (Bearbeiten-Dialog) ---------------- */
export async function deleteEntryRange(inp: { id: string; from: string; to: string }): Promise<ActionResult<{ count: number }>> {
  return withCtx(async (c) => {
    const orig = c.data.entries.find((a) => a.id === inp.id);
    if (!orig) return fail('Der Eintrag wurde nicht gefunden.');
    if (!validDateInput(inp.from) || !validDateInput(inp.to) || inp.to < inp.from) return fail(DATE_RANGE_MSG);
    const items = c.data.entries.filter((a) => sameSeries(orig)(a) && a.date >= inp.from && a.date <= inp.to).sort((a, b) => a.date.localeCompare(b.date));
    if (!items.length) return fail('Im gewählten Zeitraum gibt es keine passenden Einträge.');
    if (items.some((a) => selfLockedOffice(c, a))) return fail(OFFICE_LOCK_MSG);
    if (items.some((a) => !mayChangeEntry(c, a))) return fail('Du darfst Einträge dieses Teams nicht löschen.');
    await prisma.entry.deleteMany({ where: { id: { in: items.map((a) => a.id) } } });
    const sb = orig.kind === 'Bereitschaft';
    const range = `${F.fmtIsoDate(items[0].date)}${items.length > 1 ? ' – ' + F.fmtIsoDate(items[items.length - 1].date) : ''}`;
    const owner = c.data.staff.find((p) => p.name === orig.employee);
    if (owner && owner.id !== c.user.id)
      await dispatchExternal([{ recipientId: owner.id, event: 'changedEntry', title: sb ? 'Bereitschaft gelöscht' : 'Dienst gelöscht', message: `${orig.shift} · ${range} (${items.length} ${items.length === 1 ? 'Tag' : 'Tage'}) · gelöscht von ${c.user.name}`, link: `/${sb ? 'bereitschaft' : 'dienstplan'}?date=${items[0].date}` }]);
    await audit(c, 'Gelöscht', sb ? 'Bereitschaft' : 'Dienstplan', `${orig.employee} · ${orig.shift} · ${range} · ${items.length} ${items.length === 1 ? 'Eintrag' : 'Einträge'}`, { title: sb ? 'Bereitschaften gelöscht' : 'Dienste gelöscht', object: orig.employee });
    return ok(`${items.length} ${sb ? (items.length === 1 ? 'Bereitschaft' : 'Bereitschaften') : items.length === 1 ? 'Dienst' : 'Dienste'} gelöscht.`, { count: items.length });
  });
}

/** Alle Dienste (bzw. Bereitschaften) einer Person in einem Zeitraum löschen – z. B. nach dem Ziehen über mehrere Tage */
export async function deleteEntriesFor(inp: { employee: string; kind: 'Dienstplan' | 'Bereitschaft'; from: string; to: string }): Promise<ActionResult<{ count: number }>> {
  return withCtx(async (c) => {
    if (!validDateInput(inp.from) || !validDateInput(inp.to) || inp.to < inp.from) return fail(DATE_RANGE_MSG);
    const items = c.data.entries.filter((a) => a.employee === inp.employee && a.kind === inp.kind && !a.isAbsence && a.date >= inp.from && a.date <= inp.to).sort((a, b) => a.date.localeCompare(b.date));
    if (!items.length) return fail('Im gewählten Zeitraum gibt es keine Einträge dieser Person.');
    if (items.some((a) => !mayChangeEntry(c, a))) return fail('Du darfst Einträge dieses Teams nicht löschen.');
    await prisma.entry.deleteMany({ where: { id: { in: items.map((a) => a.id) } } });
    const sb = inp.kind === 'Bereitschaft';
    const range = `${F.fmtIsoDate(items[0].date)}${items.length > 1 ? ' – ' + F.fmtIsoDate(items[items.length - 1].date) : ''}`;
    const owner = c.data.staff.find((p) => p.name === inp.employee);
    if (owner && owner.id !== c.user.id)
      await dispatchExternal([{ recipientId: owner.id, event: 'changedEntry', title: sb ? 'Bereitschaft gelöscht' : 'Dienst gelöscht', message: `${range} (${items.length} ${items.length === 1 ? 'Eintrag' : 'Einträge'}) · gelöscht von ${c.user.name}`, link: `/${sb ? 'bereitschaft' : 'dienstplan'}?date=${items[0].date}` }]);
    await audit(c, 'Gelöscht', sb ? 'Bereitschaft' : 'Dienstplan', `${inp.employee} · ${range} · ${items.length} ${items.length === 1 ? 'Eintrag' : 'Einträge'}`, { title: sb ? 'Bereitschaften gelöscht' : 'Dienste gelöscht', object: inp.employee });
    return ok(`${items.length} ${sb ? (items.length === 1 ? 'Bereitschaft' : 'Bereitschaften') : items.length === 1 ? 'Dienst' : 'Dienste'} von ${inp.employee} gelöscht.`, { count: items.length });
  });
}

/* ---------------- Kopieren & Einfügen ---------------- */
export interface PasteItem {
  kind: 'Dienstplan' | 'Bereitschaft';
  team: string;
  employee: string;
  date: string;
  shift: string;
  start: string;
  end: string;
  color?: string;
  groupId?: string;
  groupName?: string;
}

/** Kopierte Dienste/Bereitschaften einfügen. Mit „replace“ wird ein vorhandener Eintrag derselben Art am selben Tag ersetzt,
    sonst wird der Platz übersprungen. Feiertage (Dienste), ganztägige Abwesenheiten und nicht erlaubte Bereitschaftstage werden ausgelassen. */
export async function pasteEntries(inp: { items: PasteItem[]; replace?: boolean; label?: string; move?: string[] }): Promise<ActionResult<{ count: number; skipped: number }>> {
  return withCtx(async (c) => {
    const items = (inp.items || []).slice(0, 500);
    if (!items.length) return fail('Es gibt nichts zum Einfügen.');
    const skip = { taken: 0, absent: 0, holiday: 0, rights: 0, day: 0 };
    const removeIds: string[] = [];
    const toCreate: Entry[] = [];
    for (const it of items) {
      if (!validDateInput(it.date) || (it.kind !== 'Dienstplan' && it.kind !== 'Bereitschaft')) continue;
      const team = c.data.teams.find((t) => t.name === it.team);
      const person = c.data.staff.find((p) => p.name === it.employee);
      if (!team || !person || !team.memberIds.includes(person.id)) {
        skip.rights++;
        continue;
      }
      if (!canEditEntry(c, team.name, person.name, it.kind)) {
        skip.rights++;
        continue;
      }
      if (it.kind === 'Dienstplan' && isHoliday(it.date)) {
        skip.holiday++;
        continue;
      }
      if (it.kind === 'Bereitschaft') {
        const st = standbyTimeByName(c.data.standbyTimes, c.data.teams, it.shift, team.name);
        if (st && !standbyDayOk(st, it.date)) {
          skip.day++;
          continue;
        }
      } else {
        /* Dienst: Wochentage laut „Dienstzeiten“ und Teamregel „Dienste am Wochenende“ */
        const st = c.data.shiftTypes.find((x) => x.team === team.name && x.name === it.shift);
        const wd = (day(it.date).getDay() + 6) % 7;
        if (!shiftDayOk(st, it.date) || (wd >= 5 && !teamSettings(team).weekendDuty)) {
          skip.day++;
          continue;
        }
      }
      if (c.data.entries.some((a) => a.isAbsence && a.employee === person.name && a.date === it.date && !a.start && a.shift !== 'Urlaub 1/2 Tag')) {
        skip.absent++;
        continue;
      }
      if (toCreate.some((a) => a.employee === person.name && a.date === it.date && a.kind === it.kind)) {
        skip.taken++;
        continue;
      }
      const existing = c.data.entries.filter((a) => a.employee === person.name && a.date === it.date && a.kind === it.kind && !a.isAbsence);
      if (existing.length) {
        if (!inp.replace || existing.some((a) => !mayChangeEntry(c, a))) {
          skip.taken++;
          continue;
        }
        removeIds.push(...existing.map((a) => a.id));
      }
      toCreate.push({ id: '', kind: it.kind, team: team.name, employee: person.name, date: it.date, shift: it.shift, start: it.start || '', end: it.end || '', color: it.color || '', groupId: it.groupId || '', groupName: it.groupName || '' });
    }
    if (removeIds.length) await prisma.entry.deleteMany({ where: { id: { in: removeIds } } });
    const created = await insertEntries(c, toCreate.map((e) => ({ ...e, id: '' })));
    /* Ausschneiden (Strg X): Quell-Einträge nach erfolgreichem Einfügen entfernen */
    if (created.length && Array.isArray(inp.move) && inp.move.length) {
      const moveIds = c.data.entries.filter((a) => inp.move!.includes(a.id) && !removeIds.includes(a.id) && mayChangeEntry(c, a) && !selfLockedOffice(c, a)).map((a) => a.id);
      if (moveIds.length) await prisma.entry.deleteMany({ where: { id: { in: moveIds } } });
    }
    const skipped = skip.taken + skip.absent + skip.holiday + skip.rights + skip.day;
    if (created.length) {
      const area = created[0].kind === 'Bereitschaft' ? 'Bereitschaft' : 'Dienstplan';
      const dates = [...new Set(created.map((e) => e.date))].sort();
      await audit(c, 'Erstellt', area, `${inp.label || 'Eingefügt'}: ${created.length} ${created.length === 1 ? 'Eintrag' : 'Einträge'}${removeIds.length ? `, ${removeIds.length} ersetzt` : ''} · ${F.fmtIsoDate(dates[0])}${dates.length > 1 ? ' – ' + F.fmtIsoDate(dates[dates.length - 1]) : ''}`, {
        title: inp.label || 'Einträge eingefügt',
        object: [...new Set(created.map((e) => e.employee))].slice(0, 6).join(', '),
      });
      await notifyAssignments(c, created);
    }
    const why = [skip.taken ? `${skip.taken}× schon belegt` : '', skip.absent ? `${skip.absent}× abwesend` : '', skip.holiday ? `${skip.holiday}× Feiertag` : '', skip.day ? `${skip.day}× Tag nicht erlaubt` : '', skip.rights ? `${skip.rights}× keine Berechtigung` : '']
      .filter(Boolean)
      .join(', ');
    if (!created.length) return fail(`Nichts eingefügt${why ? ' – ' + why : ''}.`);
    return ok(`${created.length} ${created.length === 1 ? 'Eintrag' : 'Einträge'} eingefügt${removeIds.length ? ` (${removeIds.length} ersetzt)` : ''}${why ? ' · ausgelassen: ' + why : ''}.`, { count: created.length, skipped });
  });
}
