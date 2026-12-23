/* Geplanter Auftrag (täglich): automatische Sicherung, die letzten 14 bleiben erhalten */
import { jobAllowed } from '@/server/jobAuth';
import { createBackup } from '@/server/backup';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (!jobAllowed(req)) return new Response('Nicht erlaubt', { status: 403 });
  const r = await createBackup('auto');
  return Response.json({ ok: true, id: r.id, size: r.size, ...r.summary });
}
