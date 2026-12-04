import 'server-only';
/* Microsoft Graph – Anbindung an Microsoft 365 / Entra ID (Azure AD)
   Anmeldung der App per Client-Credentials (Anwendungsberechtigungen). Die Zugangsdaten kommen aus
   Einstellungen → Microsoft 365 (Client-Secret verschlüsselt in der Datenbank) oder aus Umgebungsvariablen:
     AZURE_TENANT_ID, AZURE_CLIENT_ID, AZURE_CLIENT_SECRET
   (alternativ die NextAuth-Namen AUTH_MICROSOFT_ENTRA_ID_ID / _SECRET / _ISSUER). */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { headers } from 'next/headers';
import { prisma } from './db';
import { normalizeIntegrations, type IntegrationSettings, type PresenceInfo } from '@/lib/notifications';

const GRAPH = 'https://graph.microsoft.com/v1.0';
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isGuid = (s?: string) => !!s && GUID.test(s.trim());

/* ---------- Einstellungen ---------- */
export async function loadIntegrations(): Promise<IntegrationSettings> {
  const row = await prisma.appSetting.findUnique({ where: { key: 'integrations' } });
  return normalizeIntegrations(row?.value as never);
}
export async function saveIntegrations(next: IntegrationSettings): Promise<void> {
  const value = JSON.parse(JSON.stringify(next));
  await prisma.appSetting.upsert({ where: { key: 'integrations' }, create: { key: 'integrations', value }, update: { value } });
  configCache = null;
}

/** Mandant aus AUTH_MICROSOFT_ENTRA_ID_ISSUER (https://login.microsoftonline.com/<tenant>/v2.0) */
const tenantFromIssuer = (iss?: string) => iss?.match(/login\.microsoftonline\.com\/([^/]+)/i)?.[1];
export const envAzure = () => ({
  tenantId: process.env.AZURE_TENANT_ID || tenantFromIssuer(process.env.AUTH_MICROSOFT_ENTRA_ID_ISSUER) || '',
  clientId: process.env.AZURE_CLIENT_ID || process.env.AUTH_MICROSOFT_ENTRA_ID_ID || '',
  secret: process.env.AZURE_CLIENT_SECRET || process.env.AUTH_MICROSOFT_ENTRA_ID_SECRET || '',
});

/* ---------- Client-Secret verschlüsselt speichern (AES-256-GCM, Schlüssel aus AUTH_SECRET) ---------- */
function secretKey(): Buffer {
  const base = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!base) throw new Error('AUTH_SECRET ist nicht gesetzt – das Client-Secret kann nicht sicher gespeichert werden.');
  return createHash('sha256').update('dienstplan-azure:' + base).digest();
}
export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', secretKey(), iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64')).join('.');
}
function decryptSecret(stored: string): string {
  const [iv, tag, enc] = stored.split('.').map((x) => Buffer.from(x, 'base64'));
  const d = createDecipheriv('aes-256-gcm', secretKey(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
}
export async function storeSecret(plain: string | null): Promise<void> {
  if (!plain) await prisma.appSetting.deleteMany({ where: { key: 'azureSecret' } });
  else {
    const value = { v: encryptSecret(plain) };
    await prisma.appSetting.upsert({ where: { key: 'azureSecret' }, create: { key: 'azureSecret', value }, update: { value } });
  }
  configCache = null;
  tokenCache = null;
}

export interface AzureConfig {
  tenantId: string;
  clientId: string;
  secret: string;
  integ: IntegrationSettings;
  /** Woher das Secret stammt */
  secretFrom: 'db' | 'env' | '';
}
let configCache: { at: number; cfg: AzureConfig } | null = null;

/** Zugangsdaten: Werte aus den Einstellungen haben Vorrang vor Umgebungsvariablen */
export async function azureConfig(fresh = false): Promise<AzureConfig> {
  if (!fresh && configCache && Date.now() - configCache.at < 30_000) return configCache.cfg;
  const [integ, row] = await Promise.all([loadIntegrations(), prisma.appSetting.findUnique({ where: { key: 'azureSecret' } })]);
  const env = envAzure();
  let dbSecret = '';
  const stored = (row?.value as { v?: string } | null)?.v;
  if (stored) {
    try {
      dbSecret = decryptSecret(stored);
    } catch {
      console.error('Azure Client-Secret konnte nicht entschlüsselt werden (AUTH_SECRET geändert?)');
    }
  }
  const cfg: AzureConfig = {
    tenantId: integ.tenantId || env.tenantId,
    clientId: integ.clientId || env.clientId,
    secret: dbSecret || env.secret,
    integ,
    secretFrom: dbSecret ? 'db' : env.secret ? 'env' : '',
  };
  configCache = { at: Date.now(), cfg };
  return cfg;
}
export const configComplete = (c: AzureConfig) => isGuid(c.tenantId) && isGuid(c.clientId) && !!c.secret;

/* ---------- Token (Client-Credentials) ---------- */
let tokenCache: { key: string; token: string; exp: number; roles: string[] } | null = null;

export class GraphError extends Error {
  constructor(
    message: string,
    public status = 0,
    public code = '',
  ) {
    super(message);
  }
}

function decodeRoles(jwt: string): string[] {
  try {
    const p = JSON.parse(Buffer.from(jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    return Array.isArray(p.roles) ? p.roles : [];
  } catch {
    return [];
  }
}

const AAD_HINTS: Record<string, string> = {
  AADSTS7000215: 'Das Client-Secret ist falsch. Bitte den Wert (nicht die Secret-ID) eintragen.',
  AADSTS7000222: 'Das Client-Secret ist abgelaufen. Bitte in Azure ein neues erstellen.',
  AADSTS700016: 'Die Anwendungs-ID (Client-ID) wurde in diesem Mandanten nicht gefunden.',
  AADSTS90002: 'Die Verzeichnis-ID (Tenant-ID) wurde nicht gefunden.',
  AADSTS900023: 'Die Verzeichnis-ID (Tenant-ID) ist ungültig.',
};

export async function getToken(cfg?: AzureConfig): Promise<{ token: string; roles: string[] }> {
  const c = cfg || (await azureConfig());
  if (!configComplete(c)) throw new GraphError('Die Azure-App ist noch nicht vollständig eingetragen (Tenant-ID, Client-ID, Client-Secret).');
  const key = `${c.tenantId}|${c.clientId}|${createHash('sha1').update(c.secret).digest('hex')}`;
  if (tokenCache && tokenCache.key === key && tokenCache.exp > Date.now() + 60_000) return tokenCache;
  const res = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(c.tenantId)}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: c.clientId, client_secret: c.secret, scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' }),
    cache: 'no-store',
  });
  const j = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error_description?: string; error_codes?: number[] };
  if (!res.ok || !j.access_token) {
    const code = j.error_codes?.[0] ? `AADSTS${j.error_codes[0]}` : '';
    throw new GraphError(AAD_HINTS[code] || `Anmeldung bei Microsoft fehlgeschlagen: ${(j.error_description || res.statusText).split('\r')[0]}`, res.status, code);
  }
  tokenCache = { key, token: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000, roles: decodeRoles(j.access_token) };
  return tokenCache;
}

/** Anfrage an Microsoft Graph (mit einfacher Wiederholung bei 429/503) */
export async function graph<T = unknown>(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string>; raw?: boolean } = {}, cfg?: AzureConfig): Promise<T> {
  const { token } = await getToken(cfg);
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(path.startsWith('http') ? path : GRAPH + path, {
      method: init.method || 'GET',
      headers: { Authorization: `Bearer ${token}`, ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(init.headers || {}) },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: 'no-store',
    });
    if ((res.status === 429 || res.status === 503) && attempt < 2) {
      const wait = Math.min(Number(res.headers.get('retry-after')) || 2, 10);
      await new Promise((r) => setTimeout(r, wait * 1000));
      continue;
    }
    if (!res.ok) {
      const j = (await res.json().catch(() => ({}))) as { error?: { code?: string; message?: string } };
      const code = j.error?.code || '';
      const msg =
        res.status === 403 || code === 'Authorization_RequestDenied'
          ? 'Microsoft verweigert den Zugriff – fehlt eine API-Berechtigung oder die Administratorzustimmung?'
          : j.error?.message || res.statusText;
      throw new GraphError(msg, res.status, code);
    }
    if (init.raw) return res as unknown as T;
    if (res.status === 202 || res.status === 204) return undefined as T;
    const txt = await res.text();
    return (txt ? JSON.parse(txt) : undefined) as T;
  }
}

/** Alle Seiten einer Liste laden (@odata.nextLink) */
async function graphAll<T>(path: string, hdr?: Record<string, string>, max = 5000): Promise<T[]> {
  const out: T[] = [];
  let next: string | undefined = path;
  while (next && out.length < max) {
    const page: { value?: T[]; '@odata.nextLink'?: string } = await graph<{ value?: T[]; '@odata.nextLink'?: string }>(next, { headers: hdr });
    out.push(...(page.value || []));
    next = page['@odata.nextLink'];
  }
  return out;
}

/* ---------- Verbindung testen ---------- */
export async function testConnection(cfg: AzureConfig): Promise<{ orgName: string; roles: string[] }> {
  tokenCache = null;
  const { roles } = await getToken(cfg);
  let orgName = '';
  try {
    const org = await graph<{ value?: { displayName?: string }[] }>('/organization?$select=displayName', {}, cfg);
    orgName = org.value?.[0]?.displayName || '';
  } catch {
    /* ohne Organization.Read.All / User.Read.All nicht lesbar – kein Fehler */
  }
  return { orgName, roles };
}

/* ---------- Benutzer & Gruppen ---------- */
export interface AzureUser {
  id: string;
  displayName: string;
  mail: string;
  upn: string;
  mobilePhone: string;
  businessPhone: string;
  jobTitle: string;
  department: string;
}
const USER_SELECT = 'id,displayName,mail,userPrincipalName,mobilePhone,businessPhones,jobTitle,department,accountEnabled,userType';
type RawUser = { id: string; displayName?: string; mail?: string; userPrincipalName?: string; mobilePhone?: string; businessPhones?: string[]; jobTitle?: string; department?: string; accountEnabled?: boolean; userType?: string; '@odata.type'?: string };

export async function listAzureUsers(groupId?: string): Promise<AzureUser[]> {
  const eventual = { ConsistencyLevel: 'eventual' };
  const raw = groupId
    ? await graphAll<RawUser>(`/groups/${encodeURIComponent(groupId)}/transitiveMembers/microsoft.graph.user?$select=${USER_SELECT}&$top=999&$count=true`, eventual)
    : await graphAll<RawUser>(`/users?$select=${USER_SELECT}&$top=999`);
  return raw
    .filter((u) => u.accountEnabled !== false && u.userType !== 'Guest' && (u.displayName || '').trim())
    .map((u) => ({
      id: u.id,
      displayName: (u.displayName || '').trim(),
      mail: (u.mail || '').toLowerCase(),
      upn: (u.userPrincipalName || '').toLowerCase(),
      mobilePhone: u.mobilePhone || '',
      businessPhone: u.businessPhones?.[0] || '',
      jobTitle: u.jobTitle || '',
      department: u.department || '',
    }));
}

export async function searchGroups(q: string): Promise<{ id: string; name: string; mail: string }[]> {
  const term = q.replace(/["\\]/g, '').trim();
  const path = isGuid(term)
    ? `/groups?$filter=id eq '${term}'&$select=id,displayName,mail`
    : term
      ? `/groups?$search="displayName:${term}"&$select=id,displayName,mail&$top=15&$orderby=displayName`
      : `/groups?$select=id,displayName,mail&$top=15`;
  const r = await graph<{ value?: { id: string; displayName?: string; mail?: string }[] }>(path, { headers: { ConsistencyLevel: 'eventual' } });
  return (r.value || []).map((g) => ({ id: g.id, name: g.displayName || g.id, mail: g.mail || '' }));
}

/** Profilbild als data:-URL (96×96), null wenn keines vorhanden */
export async function getAzurePhoto(id: string): Promise<string | null> {
  try {
    const res = await graph<Response>(`/users/${encodeURIComponent(id)}/photos/96x96/$value`, { raw: true });
    const type = res.headers.get('content-type') || 'image/jpeg';
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || buf.length > 140_000) return null;
    return `data:${type.split(';')[0]};base64,${buf.toString('base64')}`;
  } catch (e) {
    if (e instanceof GraphError && e.status === 404) return null;
    throw e;
  }
}

/* ---------- E-Mail ---------- */
export async function sendMail(opts: { from: string; to: string; subject: string; html: string }): Promise<void> {
  await graph(`/users/${encodeURIComponent(opts.from)}/sendMail`, {
    method: 'POST',
    body: {
      message: { subject: opts.subject, body: { contentType: 'HTML', content: opts.html }, toRecipients: [{ emailAddress: { address: opts.to } }] },
      saveToSentItems: false,
    },
  });
}

/* ---------- Teams: Aktivitätsfeed ---------- */
/** Benachrichtigung im Teams-Aktivitätsfeed. Voraussetzung: die DienstPlan-Teams-App ist für die Person installiert
    (wird – wenn erlaubt – automatisch nachinstalliert). */
export async function sendTeamsActivity(azureUserId: string, title: string, text: string, link: string): Promise<void> {
  const cfg = await azureConfig();
  const body = {
    topic: { source: 'text', value: 'DienstPlan Pro', webUrl: teamsDeepLink(cfg.clientId, link) },
    activityType: 'systemDefault',
    previewText: { content: title.slice(0, 150) },
    templateParameters: [{ name: 'systemDefaultText', value: text.slice(0, 150) }],
  };
  const send = () => graph(`/users/${encodeURIComponent(azureUserId)}/teamwork/sendActivityNotification`, { method: 'POST', body });
  try {
    await send();
  } catch (e) {
    // App noch nicht beim Benutzer installiert → einmalig installieren und erneut senden
    if (e instanceof GraphError && (e.status === 403 || e.status === 404 || e.status === 400) && (await installTeamsAppFor(azureUserId))) await send();
    else throw e;
  }
}

let catalogId: string | null | undefined;
async function installTeamsAppFor(azureUserId: string): Promise<boolean> {
  try {
    const cfg = await azureConfig();
    if (catalogId === undefined) {
      const r = await graph<{ value?: { id: string }[] }>(`/appCatalogs/teamsApps?$filter=externalId eq '${cfg.clientId}'`);
      catalogId = r.value?.[0]?.id || null;
    }
    if (!catalogId) return false;
    await graph(`/users/${encodeURIComponent(azureUserId)}/teamwork/installedApps`, { method: 'POST', body: { 'teamsApp@odata.bind': `${GRAPH}/appCatalogs/teamsApps/${catalogId}` } });
    return true;
  } catch {
    return false;
  }
}

/** Deep-Link in die DienstPlan-Teams-App (persönlicher Tab), der die angegebene Seite öffnet */
export function teamsDeepLink(appId: string, url: string): string {
  const ctx = encodeURIComponent(JSON.stringify({ subEntityId: url }));
  return `https://teams.microsoft.com/l/entity/${appId}/dienstplan?webUrl=${encodeURIComponent(url)}&context=${ctx}`;
}

/* ---------- Teams-Status ---------- */
let presenceCache: { at: number; map: Map<string, PresenceInfo> } = { at: 0, map: new Map() };
export async function getPresences(azureIds: string[]): Promise<Record<string, PresenceInfo>> {
  const ids = [...new Set(azureIds.filter(isGuid))];
  const fresh = Date.now() - presenceCache.at < 30_000;
  const missing = fresh ? ids.filter((i) => !presenceCache.map.has(i)) : ids;
  if (!fresh) presenceCache = { at: Date.now(), map: new Map() };
  for (let i = 0; i < missing.length; i += 650) {
    const r = await graph<{ value?: { id: string; availability?: string; activity?: string }[] }>('/communications/getPresencesByUserId', { method: 'POST', body: { ids: missing.slice(i, i + 650) } });
    for (const p of r.value || []) presenceCache.map.set(p.id, { availability: p.availability || 'PresenceUnknown', activity: p.activity || '' });
  }
  const out: Record<string, PresenceInfo> = {};
  for (const id of ids) {
    const p = presenceCache.map.get(id);
    if (p) out[id] = p;
  }
  return out;
}

/* ---------- Adresse der App (für Links in E-Mails / Teams) ---------- */
export async function appOrigin(): Promise<string> {
  const base = process.env.AUTH_URL || process.env.NEXTAUTH_URL || process.env.APP_URL;
  if (base && /^https?:\/\//.test(base)) return new URL(base).origin;
  try {
    const h = await headers();
    const host = (h.get('x-forwarded-host') || h.get('host') || '').split(',')[0].trim();
    const proto = (h.get('x-forwarded-proto') || 'https').split(',')[0].trim();
    if (host) return `${proto}://${host}`;
  } catch {
    /* außerhalb einer Anfrage */
  }
  const saved = (await prisma.appSetting.findUnique({ where: { key: 'appOrigin' } }))?.value as { url?: string } | null;
  return saved?.url || '';
}
/** Zuletzt bekannte Adresse merken, damit Hintergrund-Aufgaben (z. B. Benachrichtigungen) Links bauen können */
export async function rememberOrigin(): Promise<void> {
  try {
    const o = await appOrigin();
    if (o && !/localhost|127\.0\.0\.1/.test(o)) await prisma.appSetting.upsert({ where: { key: 'appOrigin' }, create: { key: 'appOrigin', value: { url: o } }, update: { value: { url: o } } });
  } catch {
    /* egal */
  }
}
