/* Kalender-Abo (öffentlich erreichbar, geschützt durch einen geheimen, persönlichen Schlüssel im Link).
   Liefert die eigenen Dienste, Bereitschaften und Abwesenheiten als .ics für Outlook, iPhone, Google & Co. */
import { prisma } from '@/server/db';
import { buildIcal, type IcalItem } from '@/lib/ical';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token: raw } = await params;
  const token = String(raw || '').replace(/\.ics$/i, '');
  if (!/^[A-Za-z0-9_-]{24,80}$/.test(token)) return new Response('Nicht gefunden', { status: 404 });
  const cfg = await prisma.appSetting.findUnique({ where: { key: 'icalConfig' } });
  if ((cfg?.value as { enabled?: boolean } | null)?.enabled === false) return new Response('Das Kalender-Abo ist deaktiviert.', { status: 403 });
  const row = await prisma.appSetting.findUnique({ where: { key: 'icalTokens' } });
  const map = (row?.value || {}) as Record<string, string>;
  const employeeId = Object.keys(map).find((id) => map[id] === token);
  if (!employeeId) return new Response('Nicht gefunden', { status: 404 });
  const emp = await prisma.employee.findUnique({ where: { id: employeeId }, select: { id: true, name: true, active: true } });
  if (!emp || emp.active === false) return new Response('Nicht gefunden', { status: 404 });
  const from = new Date();
  from.setDate(from.getDate() - 60);
  const to = new Date();
  to.setDate(to.getDate() + 365);
  const [entries, standbyTimes] = await Promise.all([
    prisma.entry.findMany({
      where: { employeeId, date: { gte: from, lte: to }, kind: { in: ['DIENSTPLAN', 'BEREITSCHAFT'] } },
      include: { team: { select: { name: true } } },
      orderBy: { date: 'asc' },
    }),
    prisma.standbyTime.findMany({ select: { name: true, service: true } }),
  ]);
  const svc = new Map(standbyTimes.filter((t) => t.service).map((t) => [t.name, t.service as string]));
  const items: IcalItem[] = entries
    .filter((e) => !(e.isAbsence && e.approval === 'pending'))
    .map((e) => {
      const date = e.date.toISOString().slice(0, 10);
      const team = e.team?.name || '';
      const standby = e.kind === 'BEREITSCHAFT';
      const service = standby ? svc.get(e.shift) : undefined;
      const title = e.isAbsence ? e.shift : standby ? `Bereitschaft: ${e.shift}` : `Dienst: ${e.shift}`;
      const desc = [team && `Team: ${team}`, service && `Service: ${service}`, e.note && `Bemerkung: ${e.note}`, 'Aus DienstPlan Pro'].filter(Boolean).join('\n');
      return { id: e.id, date, start: e.isAbsence ? null : e.start, end: e.isAbsence ? null : e.end, title, description: desc, location: team || undefined, updated: e.updatedAt };
    });
  const body = buildIcal(`DienstPlan Pro – ${emp.name}`, items);
  return new Response(body, {
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="dienstplan.ics"',
      'Cache-Control': 'private, max-age=300',
    },
  });
}
