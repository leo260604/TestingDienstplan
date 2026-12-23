/* Geplanter Auftrag (montags früh): Bereitschaften der Woche in den Teams-Kanal posten */
import { jobAllowed } from '@/server/jobAuth';
import { sendWeeklyDigest } from '@/server/digest';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (!jobAllowed(req)) return new Response('Nicht erlaubt', { status: 403 });
  const r = await sendWeeklyDigest({ scheduled: true });
  return Response.json(r, { status: r.ok ? 200 : 502 });
}
