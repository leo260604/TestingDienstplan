/* Startseite des persönlichen Teams-Tabs: öffnet DienstPlan im Browser (Anmeldung in eingebetteten Teams-Fenstern ist unzuverlässig). */
export const dynamic = 'force-dynamic';

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

export async function GET(req: Request) {
  const u = new URL(req.url);
  const h = req.headers;
  const host = (h.get('x-forwarded-host') || h.get('host') || u.host).split(',')[0].trim();
  const proto = (h.get('x-forwarded-proto') || u.protocol.replace(':', '')).split(',')[0].trim();
  const origin = `${proto}://${host}`;
  const raw = u.searchParams.get('page') || '';
  let target = origin + '/dienstplan';
  try {
    const t = new URL(raw, origin);
    if (t.origin === origin) target = t.href;
  } catch {
    /* Standard */
  }
  const dark = /dark|contrast/.test(u.searchParams.get('theme') || '');
  const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DienstPlan Pro</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:'Segoe UI',system-ui,sans-serif;background:${dark ? '#1f1f1f' : '#f5f5f5'};color:${dark ? '#fff' : '#242424'}}
.c{text-align:center;padding:32px;max-width:420px}.i{width:64px;height:64px;border-radius:16px;background:#14A1A9;display:grid;place-items:center;margin:0 auto 16px;color:#fff;font-size:30px}
h1{font-size:20px;margin:0 0 8px}p{margin:0 0 22px;opacity:.75;line-height:1.5}a{display:inline-block;background:#14A1A9;color:#fff;text-decoration:none;font-weight:600;padding:11px 20px;border-radius:8px}</style></head>
<body><div class="c"><div class="i">📅</div><h1>DienstPlan Pro</h1><p>Dienstplan, Bereitschaft und Tauschanfragen – öffnet im Browser, damit die Anmeldung mit deinem Microsoft-Konto sicher funktioniert.</p>
<a href="${esc(target)}" target="_blank" rel="noopener">DienstPlan öffnen</a></div></body></html>`;
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "frame-ancestors 'self' https://teams.microsoft.com https://*.teams.microsoft.com https://teams.cloud.microsoft https://*.cloud.microsoft https://*.office.com https://*.microsoft365.com" } });
}
