import 'server-only';
/* Erinnerung vor der eigenen Bereitschaft (In-App-Glocke, Push sowie – je nach Einstellung – E-Mail/Teams).
   Läuft stündlich über einen geplanten Auftrag (/api/jobs/erinnerungen) und zusätzlich gedrosselt beim Laden der App.
   Jede Bereitschaft wird höchstens einmal erinnert (gemerkt in AppSetting „standbyReminded“). */
import { prisma } from './db';
import { sendPush } from './push';
import { dispatchExternal, type ExternalMessage } from './notify';

const TZ = 'Europe/Vienna';
/** Wien-Ortszeit → UTC-Zeitpunkt (ms) */
function viennaToUtc(date: string, time: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(guess));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const shown = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
  return guess - (shown - guess);
}
const fmtDate = (iso: string) => {
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
};
const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

let running = false;
export async function sendStandbyReminders(): Promise<{ sent: number }> {
  if (running) return { sent: 0 };
  /* Vom Admin ausgeschaltet? */
  const feat = await prisma.appSetting.findUnique({ where: { key: 'features' } });
  if ((feat?.value as Record<string, unknown> | null)?.standbyReminder === false) return { sent: 0 };
  running = true;
  try {
    const now = Date.now();
    const from = new Date(now - 864e5);
    const to = new Date(now + 2 * 864e5);
    const [entries, prefsRows, remRow, times] = await Promise.all([
      prisma.entry.findMany({ where: { kind: 'BEREITSCHAFT', isAbsence: false, date: { gte: from, lte: to } }, include: { team: { select: { name: true } }, employee: { select: { id: true, roleName: true, active: true } } } }),
      prisma.userPreference.findMany(),
      prisma.appSetting.findUnique({ where: { key: 'standbyReminded' } }),
      prisma.standbyTime.findMany({ select: { name: true, service: true } }),
    ]);
    const lead = new Map(prefsRows.map((r) => [r.employeeId, Number((r.data as { reminderHours?: number })?.reminderHours ?? 12)]));
    const svc = new Map(times.filter((t) => t.service).map((t) => [t.name, t.service as string]));
    const done: Record<string, number> = { ...((remRow?.value || {}) as Record<string, number>) };
    const notes: { recipientId: string; recipientRole: string; title: string; message: string; targetPage: string; targetDate: string; entryId: string }[] = [];
    const ext: ExternalMessage[] = [];
    for (const e of entries) {
      if (done[e.id] || !e.employee?.active) continue;
      const hours = lead.has(e.employeeId) ? lead.get(e.employeeId)! : 12;
      if (![1, 3, 12, 24].includes(hours)) continue;
      const date = e.date.toISOString().slice(0, 10);
      const startAt = viennaToUtc(date, e.start || '00:00');
      if (startAt <= now || startAt - now > hours * 3600e3) continue;
      const d = new Date(date + 'T12:00:00Z');
      const today = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ }).format(new Date(now));
      const tomorrow = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ }).format(new Date(now + 864e5));
      const when = date === today ? 'heute' : date === tomorrow ? 'morgen' : `am ${WD[d.getUTCDay()]}, ${fmtDate(date)}`;
      const time = e.start && e.end ? ` von ${e.start} bis ${e.end} Uhr` : '';
      const service = svc.get(e.shift);
      const title = `Erinnerung: ${when} Bereitschaft`;
      const message = `${e.shift}${service ? ' · Service: ' + service : ''}${time} · ${e.team?.name || ''}`.replace(/ · $/, '');
      notes.push({ recipientId: e.employeeId, recipientRole: e.employee.roleName || 'Mitarbeiter', title, message, targetPage: 'Bereitschaft', targetDate: date, entryId: e.id });
      ext.push({ recipientId: e.employeeId, event: 'standbyReminder', title, message, link: `/bereitschaft?date=${date}` });
      done[e.id] = now;
    }
    if (notes.length) {
      await prisma.notification.createMany({ data: notes });
      await sendPush(notes.map((n) => ({ recipientId: n.recipientId, title: n.title, body: n.message, url: `/bereitschaft?date=${n.targetDate}` })));
      await dispatchExternal(ext);
    }
    /* alte Einträge (älter als 3 Tage) vergessen */
    for (const k of Object.keys(done)) if (now - done[k] > 3 * 864e5) delete done[k];
    if (notes.length || Object.keys(done).length !== Object.keys((remRow?.value || {}) as object).length)
      await prisma.appSetting.upsert({ where: { key: 'standbyReminded' }, create: { key: 'standbyReminded', value: done }, update: { value: done } });
    return { sent: notes.length };
  } catch (err) {
    console.error('Bereitschafts-Erinnerungen fehlgeschlagen', err);
    return { sent: 0 };
  } finally {
    running = false;
  }
}
