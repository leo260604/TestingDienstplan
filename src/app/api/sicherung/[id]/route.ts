/* Sicherung herunterladen (nur Admins) */
import { gunzipSync } from 'node:zlib';
import { prisma } from '@/server/db';
import { requireUser } from '@/server/session';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (user.role !== 'Admin') return new Response('Nicht erlaubt', { status: 403 });
  const { id } = await params;
  const row = await prisma.backup.findUnique({ where: { id } });
  if (!row) return new Response('Nicht gefunden', { status: 404 });
  const json = gunzipSync(Buffer.from(row.data));
  const stamp = row.createdAt.toISOString().slice(0, 16).replace(/[:T]/g, '-');
  await prisma.auditLog.create({ data: { userName: user.name, role: user.role, action: 'Geändert', area: 'Einstellungen', detail: `Sicherung heruntergeladen (${stamp})`, title: 'Sicherung heruntergeladen', object: 'Datensicherung' } });
  return new Response(new Uint8Array(json), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="dienstplan-sicherung-${stamp}.json"`,
      'Cache-Control': 'no-store',
    },
  });
}
