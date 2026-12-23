/* Geplanter Auftrag (stündlich): Erinnerungen vor Bereitschaften verschicken.
   Nur mit dem Job-Schlüssel des Servers (Header „Ample-Job-Token“) aufrufbar. */
import { timingSafeEqual } from 'node:crypto';
import { sendStandbyReminders } from '@/server/reminders';

export const dynamic = 'force-dynamic';

function allowed(req: Request): boolean {
  const want = process.env.AMPLE_JOB_TOKEN || process.env.JOB_TOKEN || '';
  const got = req.headers.get('ample-job-token') || '';
  if (!want || !got || want.length !== got.length) return false;
  return timingSafeEqual(Buffer.from(want), Buffer.from(got));
}

export async function POST(req: Request) {
  if (!allowed(req)) return new Response('Nicht erlaubt', { status: 403 });
  const r = await sendStandbyReminders();
  return Response.json({ ok: true, ...r });
}
