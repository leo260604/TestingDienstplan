/* Wochenplan in einen Teams-Kanal: jeden Montag früh die Bereitschaften der Woche als Karte posten.
   Versand über einen Teams-Workflow („Beim Empfang einer Webhookanforderung im Kanal posten“) –
   der Admin hinterlegt dessen Adresse in den Einstellungen. */
import { prisma } from './db';

export interface DigestSettings {
  enabled: boolean;
  url: string;
  /** leer = alle Teams */
  teamIds: string[];
  last?: string;
  lastStatus?: string;
}

const KEY = 'teamsDigest';
const WD = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

export function normalizeDigest(v: unknown): DigestSettings {
  const o = (v && typeof v === 'object' ? v : {}) as Partial<DigestSettings>;
  return {
    enabled: !!o.enabled,
    url: typeof o.url === 'string' ? o.url : '',
    teamIds: Array.isArray(o.teamIds) ? o.teamIds.filter((x): x is string => typeof x === 'string') : [],
    last: typeof o.last === 'string' ? o.last : undefined,
    lastStatus: typeof o.lastStatus === 'string' ? o.lastStatus : undefined,
  };
}

export async function loadDigest(): Promise<DigestSettings> {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } });
  return normalizeDigest(row?.value);
}

export async function storeDigest(d: DigestSettings) {
  await prisma.appSetting.upsert({ where: { key: KEY }, create: { key: KEY, value: d as never }, update: { value: d as never } });
}

/** Nur Adressen von Microsoft-Workflows / Teams-Webhooks zulassen (kein Versand an beliebige Server) */
export function validWebhook(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    return ['.logic.azure.com', '.powerplatform.com', '.powerautomate.com', '.webhook.office.com', '.environment.api.powerplatform.com'].some((d) => h.endsWith(d));
  } catch {
    return false;
  }
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const fmt = (s: string) => `${s.slice(8, 10)}.${s.slice(5, 7)}.`;
function isoWeek(d: Date): number {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const n = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - n);
  const y = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t.getTime() - y.getTime()) / 864e5 + 1) / 7);
}

/** Adaptive Card mit den Bereitschaften der Woche (Mo–So) */
export async function buildDigestCard(teamIds: string[], ref = new Date()) {
  /* Montag dieser Woche (Wiener Zeit reicht für das Datum) */
  const local = new Date(ref.toLocaleString('en-US', { timeZone: 'Europe/Vienna' }));
  const mon = new Date(Date.UTC(local.getFullYear(), local.getMonth(), local.getDate()));
  mon.setUTCDate(mon.getUTCDate() - ((mon.getUTCDay() + 6) % 7));
  const sun = new Date(mon);
  sun.setUTCDate(sun.getUTCDate() + 6);
  const [teams, entries, times] = await Promise.all([
    prisma.team.findMany({ where: teamIds.length ? { id: { in: teamIds } } : undefined, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true } }),
    prisma.entry.findMany({
      where: { kind: 'BEREITSCHAFT', isAbsence: false, date: { gte: mon, lte: sun }, ...(teamIds.length ? { teamId: { in: teamIds } } : {}) },
      include: { employee: { select: { name: true } } },
      orderBy: [{ date: 'asc' }, { start: 'asc' }],
    }),
    prisma.standbyTime.findMany({ select: { name: true, service: true } }),
  ]);
  const svc = new Map(times.filter((t) => t.service).map((t) => [t.name, t.service as string]));
  const body: unknown[] = [
    { type: 'TextBlock', text: `Bereitschaften KW ${isoWeek(mon)}`, weight: 'Bolder', size: 'Large', wrap: true },
    { type: 'TextBlock', text: `${fmt(iso(mon))} – ${fmt(iso(sun))}${sun.getUTCFullYear()} · aus DienstPlan Pro`, isSubtle: true, spacing: 'None', wrap: true },
  ];
  let total = 0;
  teams.forEach((t) => {
    const list = entries.filter((e) => e.teamId === t.id);
    if (!list.length) return;
    total += list.length;
    body.push({ type: 'TextBlock', text: t.name, weight: 'Bolder', size: 'Medium', spacing: 'Large', separator: true, wrap: true });
    body.push({
      type: 'FactSet',
      facts: list.map((e) => {
        const d = iso(e.date);
        const wd = WD[(e.date.getUTCDay() + 6) % 7];
        const time = e.start && e.end ? `${e.start}–${e.end}` : 'ganztägig';
        const s = svc.get(e.shift);
        return { title: `${wd} ${fmt(d)}`, value: `${e.employee.name} · ${time}${s ? ` · ${s}` : ` · ${e.shift}`}` };
      }),
    });
  });
  if (!total) body.push({ type: 'TextBlock', text: 'Für diese Woche sind keine Bereitschaften eingetragen.', wrap: true, spacing: 'Medium' });
  const { appOrigin } = await import('./graph');
  const origin = (await appOrigin().catch(() => '')).replace(/\/$/, '');
  const card = {
    type: 'AdaptiveCard',
    $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
    version: '1.4',
    body,
    ...(origin ? { actions: [{ type: 'Action.OpenUrl', title: 'Im DienstPlan öffnen', url: `${origin}/bereitschaft` }] } : {}),
  };
  return { card, total, week: isoWeek(mon) };
}

/** Karte an den hinterlegten Workflow senden */
export async function sendWeeklyDigest(opts: { scheduled?: boolean; test?: boolean } = {}): Promise<{ ok: boolean; message: string; sent?: number }> {
  const d = await loadDigest();
  if (opts.scheduled && !d.enabled) return { ok: true, message: 'Wochenplan ist ausgeschaltet.' };
  if (!validWebhook(d.url)) return { ok: false, message: 'Keine gültige Workflow-Adresse hinterlegt.' };
  const { card, total, week } = await buildDigestCard(d.teamIds);
  let status = '';
  let ok = false;
  try {
    const res = await fetch(d.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'message', attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', contentUrl: null, content: card }] }),
      signal: AbortSignal.timeout(15000),
    });
    ok = res.ok;
    status = res.ok ? `Gesendet (KW ${week}, ${total} Einträge)` : `Fehler ${res.status}`;
  } catch (e) {
    status = 'Nicht erreichbar: ' + (e instanceof Error ? e.message : String(e)).slice(0, 80);
  }
  await storeDigest({ ...d, last: new Date().toISOString(), lastStatus: (opts.test ? 'Test: ' : '') + status });
  return { ok, message: ok ? (opts.test ? 'Testnachricht gesendet – schau in den Teams-Kanal.' : status) : `Senden fehlgeschlagen (${status}). Bitte die Workflow-Adresse prüfen.`, sent: ok ? total : 0 };
}
