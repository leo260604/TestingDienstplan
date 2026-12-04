/* Teams-App-Paket (ZIP) zum Hochladen im Teams Admin Center – nur für Admins.
   Die App wird für Teams-Benachrichtigungen (Aktivitätsfeed) benötigt und bietet einen persönlichen Tab „Dienstplan“. */
import { getCurrentUser } from '@/server/session';
import { appOrigin, azureConfig, isGuid } from '@/server/graph';
import { makePng, makeZip } from '@/server/zip';

export const dynamic = 'force-dynamic';

/** Kalender-Symbol: weiß auf Türkis (192×192) bzw. weiß transparent (32×32) */
function icon(size: number, filled: boolean) {
  const s = size / 32;
  const inRect = (x: number, y: number, x0: number, y0: number, x1: number, y1: number) => x >= x0 * s && x < x1 * s && y >= y0 * s && y < y1 * s;
  return makePng(size, size, (x, y) => {
    const border = inRect(x, y, 6, 8, 26, 26) && !inRect(x, y, 8, 13, 24, 24);
    const rings = inRect(x, y, 10, 5, 12, 10) || inRect(x, y, 20, 5, 22, 10);
    const dots = [11, 15, 19].some((cx) => [16, 20].some((cy) => inRect(x, y, cx, cy, cx + 2, cy + 2)));
    const white = border || rings || dots;
    if (filled) return white ? [255, 255, 255, 255] : [20, 161, 169, 255];
    return white ? [255, 255, 255, 255] : [0, 0, 0, 0];
  });
}

export async function GET() {
  const user = await getCurrentUser();
  if (!user || user.role !== 'Admin') return new Response('Nur für Admins.', { status: 403 });
  const cfg = await azureConfig(true);
  if (!isGuid(cfg.clientId)) return new Response('Bitte zuerst die Anwendungs-ID (Client-ID) eintragen.', { status: 400 });
  const origin = await appOrigin();
  const host = new URL(origin).host;
  const manifest = {
    $schema: 'https://developer.microsoft.com/en-us/json-schemas/teams/v1.17/MicrosoftTeams.schema.json',
    manifestVersion: '1.17',
    version: '1.0.0',
    id: cfg.clientId,
    developer: { name: cfg.integ.orgName || 'DienstPlan Pro', websiteUrl: origin, privacyUrl: origin + '/login', termsOfUseUrl: origin + '/login' },
    name: { short: 'DienstPlan', full: 'DienstPlan Pro' },
    description: {
      short: 'Dienstplan, Bereitschaft und Tauschanfragen',
      full: 'DienstPlan Pro – Dienst- und Bereitschaftsplanung. Benachrichtigt dich in Teams über neue Dienste, Änderungen und Tauschanfragen.',
    },
    icons: { color: 'color.png', outline: 'outline.png' },
    accentColor: '#14A1A9',
    staticTabs: [{ entityId: 'dienstplan', name: 'Dienstplan', contentUrl: `${origin}/teams?page={subEntityId}&theme={theme}`, websiteUrl: `${origin}/dienstplan`, scopes: ['personal'] }],
    permissions: ['identity'],
    validDomains: [host],
    webApplicationInfo: { id: cfg.clientId, resource: `api://${host}/${cfg.clientId}` },
  };
  const zip = makeZip([
    { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') },
    { name: 'color.png', data: icon(192, true) },
    { name: 'outline.png', data: icon(32, false) },
  ]);
  return new Response(new Uint8Array(zip), { headers: { 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="dienstplan-teams-app.zip"', 'Cache-Control': 'no-store' } });
}
