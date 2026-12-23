'use server';
/* Wunsch-frei / Verfügbarkeit: eigene Tage markieren, an denen man nicht eingeteilt werden möchte.
   Admins dürfen das auch für andere eintragen (z. B. auf Zuruf). Die Planung bekommt dazu eine Warnung. */
import { prisma } from '../db';
import { audit, fail, ok, withCtx, type ActionResult } from '../context';
import { isoToDate } from '../mappers';

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Wunsch-frei für einen oder mehrere Tage setzen (on = true) oder entfernen (on = false) */
export async function setUnavailable(input: { dates: string[]; on: boolean; note?: string; employee?: string }): Promise<ActionResult> {
  return withCtx(async (c) => {
    const dates = [...new Set((input.dates || []).filter((d) => ISO.test(d)))].slice(0, 120);
    if (!dates.length) return fail('Bitte ein gültiges Datum wählen.');
    const target = input.employee && input.employee !== c.user.name ? c.data.staff.find((p) => p.name === input.employee) : c.data.staff.find((p) => p.id === c.user.id);
    if (!target) return fail('Person nicht gefunden.');
    if (target.id !== c.user.id && c.user.role !== 'Admin') return fail('Wunsch-frei kann nur jede Person für sich selbst eintragen.');
    const today = new Date().toISOString().slice(0, 10);
    if (input.on && dates.some((d) => d < today)) return fail('Wunsch-frei geht nur für heute und künftige Tage.');
    const note = (input.note || '').trim().slice(0, 120) || null;
    if (input.on) {
      for (const d of dates) {
        await prisma.unavailability.upsert({
          where: { employeeId_date: { employeeId: target.id, date: isoToDate(d) } },
          create: { employeeId: target.id, date: isoToDate(d), note },
          update: { note },
        });
      }
    } else {
      await prisma.unavailability.deleteMany({ where: { employeeId: target.id, date: { in: dates.map(isoToDate) } } });
    }
    const label = dates.length === 1 ? dates[0].split('-').reverse().join('.') : `${dates.length} Tage`;
    await audit(c, input.on ? 'Erstellt' : 'Gelöscht', 'Dienstplan', `Wunsch-frei ${input.on ? 'eingetragen' : 'entfernt'}: ${target.name} · ${label}`, {
      title: input.on ? 'Wunsch-frei eingetragen' : 'Wunsch-frei entfernt',
      object: target.name,
      after: input.on ? label + (note ? ` · ${note}` : '') : undefined,
      before: input.on ? undefined : label,
    });
    return ok(input.on ? (dates.length === 1 ? 'Wunsch-frei eingetragen.' : `${dates.length} Tage als Wunsch-frei eingetragen.`) : 'Wunsch-frei entfernt.');
  });
}
