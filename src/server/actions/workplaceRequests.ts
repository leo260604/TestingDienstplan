'use server';
/* Bürotag-Sperre: Anfragen bestätigen/ablehnen (Teamleiter/Stellvertretung) oder zurückziehen (Person selbst) */
import { prisma } from '../db';
import { audit, fail, notifyPerson, ok, withCtx, type ActionResult } from '../context';
import { canDecideWorkplaceRequest, WP_TARGET_TEXT } from '@/lib/officeLock';
import { F } from '@/lib/dates';
import type { WorkplaceRequest } from '@/lib/types';

const whenText = (r: WorkplaceRequest) => (r.dates.length === 1 ? F.fmtIsoDate(r.dates[0]) : `${r.dates.length} Bürotage (${F.fmtIsoDate(r.dates[0])} – ${F.fmtIsoDate(r.dates[r.dates.length - 1])})`);

export async function decideWorkplaceRequest(id: string, accept: boolean): Promise<ActionResult> {
  return withCtx(async (c) => {
    const r = c.data.workplaceRequests.find((x) => x.id === id);
    if (!r || r.status !== 'offen') return fail('Die Anfrage ist nicht mehr offen.');
    if (!canDecideWorkplaceRequest(c.data, c.user.id, r)) return fail('Diese Anfrage kann nur der Teamleiter, die Abteilungsleitung oder – bei Abwesenheit des Teamleiters – die Stellvertretung bestätigen.');
    /* Entschieden: Anfrage bei allen anderen entfernen (keine doppelte Bestätigung), eigene als gelesen markieren */
    await prisma.notification.deleteMany({ where: { requestId: id, title: 'Anfrage: Bürotag ändern', recipientId: { not: c.user.id } } });
    await prisma.notification.updateMany({ where: { requestId: id, recipientId: c.user.id }, data: { read: true } });
    const person = c.data.staff.find((p) => p.id === r.employeeId);
    const when = whenText(r);
    if (!accept) {
      await prisma.workplaceRequest.update({ where: { id }, data: { status: 'ABGELEHNT', decidedById: c.user.id, decidedAt: new Date() } });
      await notifyPerson(c, person, 'Bürotag-Änderung abgelehnt', `${c.user.name} hat deine Anfrage (${when} ${WP_TARGET_TEXT[r.target]}) abgelehnt. Der Bürotag bleibt bestehen.`, { requestId: id, targetDate: r.dates[0] });
      await audit(c, 'Geändert', 'Arbeitsort', `Anfrage von ${r.employee} abgelehnt · ${when}`, { title: 'Bürotag-Änderung abgelehnt', object: r.employee });
      return ok('Anfrage abgelehnt.');
    }
    const office = c.data.entries.filter((a) => a.kind === 'Arbeitsort' && a.shift === 'Büro' && a.employee === r.employee && r.dates.includes(a.date));
    await prisma.$transaction([
      ...(office.length
        ? [r.target === 'Entfernen' ? prisma.entry.deleteMany({ where: { id: { in: office.map((a) => a.id) } } }) : prisma.entry.updateMany({ where: { id: { in: office.map((a) => a.id) } }, data: { shift: 'Homeoffice', color: '#159da8' } })]
        : []),
      prisma.workplaceRequest.update({ where: { id }, data: { status: 'ANGENOMMEN', decidedById: c.user.id, decidedAt: new Date() } }),
    ]);
    await notifyPerson(c, person, 'Bürotag-Änderung bestätigt', `${c.user.name} hat bestätigt: ${when} ${WP_TARGET_TEXT[r.target]}.`, { requestId: id, targetDate: r.dates[0] });
    await audit(c, 'Geändert', 'Arbeitsort', `Anfrage von ${r.employee} bestätigt · ${when} ${WP_TARGET_TEXT[r.target]}`, { title: 'Bürotag-Änderung bestätigt', object: r.employee, before: 'Büro', after: r.target === 'Entfernen' ? 'entfernt' : 'Homeoffice' });
    return ok(`Bestätigt – ${r.employee} wurde benachrichtigt.`);
  });
}

export async function withdrawWorkplaceRequest(id: string): Promise<ActionResult> {
  return withCtx(async (c) => {
    const r = c.data.workplaceRequests.find((x) => x.id === id);
    if (!r || r.status !== 'offen' || r.employeeId !== c.user.id) return fail('Die Anfrage kann nicht zurückgezogen werden.');
    await prisma.workplaceRequest.update({ where: { id }, data: { status: 'ZURUECKGEZOGEN', decidedAt: new Date() } });
    await prisma.notification.deleteMany({ where: { requestId: id, read: false, title: 'Anfrage: Bürotag ändern' } });
    await audit(c, 'Geändert', 'Arbeitsort', `Anfrage zurückgezogen · ${whenText(r)}`, { title: 'Bürotag-Anfrage zurückgezogen', object: r.employee });
    return ok('Anfrage zurückgezogen.');
  });
}
