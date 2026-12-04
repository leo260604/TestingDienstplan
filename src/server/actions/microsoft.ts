'use server';
/* Microsoft 365 / Azure: Einrichtung (nur Admin), Mitarbeiter-Abgleich, Tests und Teams-Status */
import { prisma } from '../db';
import { requireUser } from '../session';
import { audit, fail, ok, withCtx, type ActionResult } from '../context';
import { appOrigin, azureConfig, configComplete, envAzure, getPresences, GraphError, isGuid, loadIntegrations, saveIntegrations, searchGroups, sendMail, sendTeamsActivity, storeSecret, testConnection } from '../graph';
import { previewAzureSync, runAzureSync, type SyncPlan } from '../azureSync';
import { mailHtml } from '../notify';
import { hasM365Perm, type IntegrationSettings, type PresenceInfo } from '@/lib/notifications';
import type { Ctx } from '@/lib/types';

const errMsg = (e: unknown) => (e instanceof GraphError || e instanceof Error ? e.message : 'Unbekannter Fehler bei Microsoft.');
const adminOnly = (c: Ctx) => (c.user.role === 'Admin' ? null : fail('Nur Admins können die Microsoft-365-Anbindung ändern.'));

/** Nur lesen / testen: Admin-Prüfung ohne Neuladen der Seite */
async function asAdmin<T>(fn: (user: { id: string; name: string }) => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  const user = await requireUser();
  if (user.role !== 'Admin') return fail('Nur Admins können die Microsoft-365-Anbindung ändern.');
  try {
    return await fn(user);
  } catch (e) {
    console.error(e);
    return fail(errMsg(e));
  }
}

export interface M365Status {
  envTenant: boolean;
  envClient: boolean;
  envSecret: boolean;
  secretFrom: 'db' | 'env' | '';
  redirectUri: string;
  origin: string;
  linked: number;
  staff: number;
}

/** Status für die Einstellungsseite (ohne Geheimnisse) */
export async function getM365Status(): Promise<ActionResult<M365Status>> {
  return asAdmin(async (u) => {
    const [cfg, origin, linked, staff] = await Promise.all([azureConfig(true), appOrigin(), prisma.employee.count({ where: { azureId: { not: null } } }), prisma.employee.count({ where: { active: true } })]);
    const env = envAzure();
    return ok(undefined, { envTenant: !!env.tenantId, envClient: !!env.clientId, envSecret: !!env.secret, secretFrom: cfg.secretFrom, redirectUri: `${origin}/api/auth/callback/microsoft-entra-id`, origin, linked, staff });
  });
}

/** App-Registrierung speichern (Tenant-ID, Client-ID, optional neues Client-Secret) */
export async function saveM365App(inp: { tenantId: string; clientId: string; secret?: string; secretExpires?: string; removeSecret?: boolean }): Promise<ActionResult> {
  return withCtx(async (c) => {
    const denied = adminOnly(c);
    if (denied) return denied;
    const tenantId = inp.tenantId.trim();
    const clientId = inp.clientId.trim();
    if (tenantId && !isGuid(tenantId)) return fail('Die Verzeichnis-ID (Tenant-ID) hat das Format xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx.');
    if (clientId && !isGuid(clientId)) return fail('Die Anwendungs-ID (Client-ID) hat das Format xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx.');
    const secret = (inp.secret || '').trim();
    if (secret && isGuid(secret)) return fail('Das ist die Secret-ID. Bitte den „Wert“ des Client-Secrets eintragen (wird in Azure nur einmal angezeigt).');
    const cur = await loadIntegrations();
    const changed = cur.tenantId !== (tenantId || undefined) || cur.clientId !== (clientId || undefined) || !!secret || !!inp.removeSecret;
    if (secret) await storeSecret(secret);
    else if (inp.removeSecret) await storeSecret(null);
    const next: IntegrationSettings = {
      ...cur,
      tenantId: tenantId || undefined,
      clientId: clientId || undefined,
      secretHint: secret ? secret.slice(-4) : inp.removeSecret ? undefined : cur.secretHint,
      secretExpires: inp.secretExpires !== undefined ? inp.secretExpires || undefined : cur.secretExpires,
      // Nach Änderungen an der App muss erneut getestet werden
      ...(changed ? { connected: false, grantedRoles: undefined, orgName: undefined, testedAt: undefined } : {}),
    };
    await saveIntegrations(next);
    await audit(c, 'Geändert', 'Einstellungen', 'Microsoft 365: App-Registrierung gespeichert', { title: 'Microsoft-365-Anbindung', object: 'App-Registrierung', before: cur.clientId || '—', after: `${clientId || '—'}${secret ? ' · neues Client-Secret' : ''}` });
    return ok(changed ? 'Gespeichert – bitte jetzt „Verbindung testen“.' : 'Gespeichert.');
  });
}

/** Verbindung testen: Token holen, Organisation lesen, erteilte Berechtigungen ermitteln */
export async function testM365(): Promise<ActionResult<{ orgName: string; roles: string[] }>> {
  return withCtx(async (c) => {
    const denied = adminOnly(c);
    if (denied) return denied;
    const cfg = await azureConfig(true);
    if (!configComplete(cfg)) return fail('Bitte zuerst Tenant-ID, Client-ID und Client-Secret eintragen.');
    try {
      const r = await testConnection(cfg);
      const cur = await loadIntegrations();
      await saveIntegrations({ ...cur, connected: true, orgName: r.orgName || cur.orgName, grantedRoles: r.roles, testedAt: Date.now() });
      await audit(c, 'Geändert', 'Einstellungen', `Microsoft 365: Verbindung erfolgreich getestet${r.orgName ? ' (' + r.orgName + ')' : ''}`, { title: 'Microsoft-365-Anbindung', object: 'Verbindungstest', after: r.roles.join(', ') || 'keine Anwendungsberechtigungen' });
      return ok(`Verbunden${r.orgName ? ' mit ' + r.orgName : ''}. ${r.roles.length} Berechtigung${r.roles.length === 1 ? '' : 'en'} erteilt.`, r);
    } catch (e) {
      const cur = await loadIntegrations();
      await saveIntegrations({ ...cur, connected: false });
      return fail(errMsg(e));
    }
  });
}

/** Anbindung trennen (Einstellungen bleiben erhalten, Funktionen werden pausiert) */
export async function disconnectM365(): Promise<ActionResult> {
  return withCtx(async (c) => {
    const denied = adminOnly(c);
    if (denied) return denied;
    const cur = await loadIntegrations();
    await saveIntegrations({ ...cur, connected: false });
    await audit(c, 'Geändert', 'Einstellungen', 'Microsoft 365: Anbindung getrennt', { title: 'Microsoft-365-Anbindung', object: 'Verbindung', before: 'verbunden', after: 'getrennt' });
    return ok('Anbindung getrennt. Alle Microsoft-365-Funktionen sind pausiert.');
  });
}

type FeaturePatch = {
  login?: Partial<IntegrationSettings['login']>;
  sync?: Partial<Omit<IntegrationSettings['sync'], 'last'>>;
  mail?: Partial<IntegrationSettings['mail']>;
  teams?: Partial<IntegrationSettings['teams']>;
  presence?: Partial<IntegrationSettings['presence']>;
};
const FEATURE_LABEL: Record<keyof FeaturePatch, string> = { login: 'Anmeldung mit Microsoft', sync: 'Mitarbeiter-Abgleich', mail: 'E-Mail-Versand', teams: 'Teams-Benachrichtigungen', presence: 'Teams-Status' };

/** Funktionen ein-/ausschalten bzw. Optionen ändern */
export async function saveM365Features(patch: FeaturePatch): Promise<ActionResult> {
  return withCtx(async (c) => {
    const denied = adminOnly(c);
    if (denied) return denied;
    const cur = await loadIntegrations();
    if (patch.mail?.sender !== undefined) {
      const s = patch.mail.sender.trim().toLowerCase();
      if (s && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return fail('Bitte eine gültige Absender-Adresse eingeben, z. B. dienstplan@firma.at');
      patch.mail.sender = s || undefined;
    }
    if (patch.mail?.enabled && !(patch.mail.sender ?? cur.mail.sender)) return fail('Bitte zuerst ein Absender-Postfach eintragen.');
    if (patch.sync?.groupId !== undefined && patch.sync.groupId && !isGuid(patch.sync.groupId)) return fail('Ungültige Gruppen-ID.');
    const next: IntegrationSettings = {
      ...cur,
      login: { ...cur.login, ...(patch.login || {}) },
      sync: { ...cur.sync, ...(patch.sync || {}) },
      mail: { ...cur.mail, ...(patch.mail || {}) },
      teams: { ...cur.teams, ...(patch.teams || {}) },
      presence: { ...cur.presence, ...(patch.presence || {}) },
    };
    await saveIntegrations(next);
    const keys = Object.keys(patch) as (keyof FeaturePatch)[];
    const desc = keys
      .map((k) => {
        const p = (patch[k] || {}) as Record<string, unknown>;
        return 'enabled' in p ? `${FEATURE_LABEL[k]}: ${p.enabled ? 'an' : 'aus'}` : `${FEATURE_LABEL[k]}: Optionen geändert`;
      })
      .join(' · ');
    await audit(c, 'Geändert', 'Einstellungen', `Microsoft 365 – ${desc}`, { title: 'Microsoft-365-Anbindung', object: keys.map((k) => FEATURE_LABEL[k]).join(', '), after: desc });
    return ok('Gespeichert.');
  });
}

/** Gruppen in Entra ID suchen (für den Abgleich) */
export async function findAzureGroups(q: string): Promise<ActionResult<{ id: string; name: string; mail: string }[]>> {
  return asAdmin(async (u) => {
    try {
      return ok(undefined, await searchGroups(q));
    } catch (e) {
      return fail(errMsg(e));
    }
  });
}

/** Vorschau des Mitarbeiter-Abgleichs (ändert nichts) */
export async function previewM365Sync(): Promise<ActionResult<SyncPlan>> {
  return asAdmin(async (u) => {
    const integ = await loadIntegrations();
    if (!integ.connected) return fail('Bitte zuerst die Verbindung testen.');
    if (!hasM365Perm(integ.grantedRoles, 'sync')) return fail('Für den Abgleich fehlt die Berechtigung User.Read.All (Anwendung, mit Administratorzustimmung).');
    try {
      return ok(undefined, await previewAzureSync(u.id));
    } catch (e) {
      return fail(errMsg(e));
    }
  });
}

/** Mitarbeiter-Abgleich ausführen */
export async function runM365Sync(): Promise<ActionResult<{ created: number; updated: number; deactivated: number; skipped: number }>> {
  return withCtx(async (c) => {
    const denied = adminOnly(c);
    if (denied) return denied;
    const integ = await loadIntegrations();
    if (!integ.connected) return fail('Bitte zuerst die Verbindung testen.');
    const r = await runAzureSync(c.user.name, c.user.id);
    if (r.error) return fail(`Abgleich fehlgeschlagen: ${r.error}`);
    await audit(c, 'Geändert', 'Administration', `Abgleich mit Entra ID: ${r.created} neu, ${r.updated} aktualisiert, ${r.deactivated} deaktiviert${r.skipped ? ', ' + r.skipped + ' übersprungen' : ''}`, {
      title: 'Mitarbeiter-Abgleich (Microsoft 365)',
      object: integ.sync.groupName || 'Alle Benutzer',
      after: r.plan.changes.slice(0, 40).map((x) => `${x.name}: ${x.details.join(', ')}`).join(' | '),
    });
    const parts = [r.created && `${r.created} neu angelegt`, r.updated && `${r.updated} aktualisiert`, r.deactivated && `${r.deactivated} deaktiviert`, r.skipped && `${r.skipped} übersprungen`].filter(Boolean);
    return ok(parts.length ? `Abgleich fertig: ${parts.join(', ')}.` : 'Abgleich fertig – alles war bereits aktuell.', r);
  });
}

/** Test-E-Mail an die angemeldete Person */
export async function sendM365TestMail(): Promise<ActionResult> {
  return asAdmin(async (u) => {
    const integ = await loadIntegrations();
    const me = await prisma.employee.findUnique({ where: { id: u.id } });
    if (!integ.connected) return fail('Bitte zuerst die Verbindung testen.');
    if (!integ.mail.sender) return fail('Bitte zuerst ein Absender-Postfach eintragen.');
    if (!me?.email) return fail('Für dich ist keine E-Mail-Adresse hinterlegt.');
    try {
      const origin = await appOrigin();
      await sendMail({ from: integ.mail.sender, to: me.email, subject: 'Test aus DienstPlan Pro', html: mailHtml(me.name, 'Der E-Mail-Versand funktioniert', 'Diese Test-Nachricht wurde über Microsoft 365 verschickt. Benachrichtigungen zu Diensten, Änderungen und Tauschanfragen kommen künftig so bei euch an.', origin + '/dienstplan') });
      return ok(`Test-E-Mail an ${me.email} verschickt.`);
    } catch (e) {
      return fail(errMsg(e));
    }
  });
}

/** Test-Mitteilung im Teams-Aktivitätsfeed der angemeldeten Person */
export async function sendM365TestTeams(): Promise<ActionResult> {
  return asAdmin(async (u) => {
    const integ = await loadIntegrations();
    const me = await prisma.employee.findUnique({ where: { id: u.id } });
    if (!integ.connected) return fail('Bitte zuerst die Verbindung testen.');
    if (!me?.azureId) return fail('Dein Konto ist noch nicht mit Entra ID verknüpft – einmal mit Microsoft anmelden oder den Mitarbeiter-Abgleich ausführen.');
    try {
      const origin = await appOrigin();
      await sendTeamsActivity(me.azureId, 'Test aus DienstPlan Pro', 'Teams-Benachrichtigungen funktionieren.', origin + '/dienstplan');
      return ok('Test-Mitteilung an deinen Teams-Aktivitätsfeed geschickt.');
    } catch (e) {
      return fail(`${errMsg(e)} – ist die DienstPlan-Teams-App im Teams Admin Center hochgeladen?`);
    }
  });
}

/** Teams-Status für Personen (Schlüssel = Mitarbeiter-ID). Leer, wenn die Funktion aus ist. */
export async function getTeamsPresence(employeeIds: string[]): Promise<ActionResult<Record<string, PresenceInfo>>> {
  await requireUser();
  const integ = await loadIntegrations();
  if (!integ.connected || !integ.presence.enabled || !employeeIds.length) return ok(undefined, {});
  try {
    const emps = await prisma.employee.findMany({ where: { id: { in: employeeIds.slice(0, 1000) }, azureId: { not: null } }, select: { id: true, azureId: true } });
    const pres = await getPresences(emps.map((e) => e.azureId!));
    const out: Record<string, PresenceInfo> = {};
    for (const e of emps) if (pres[e.azureId!]) out[e.id] = pres[e.azureId!];
    return ok(undefined, out);
  } catch (e) {
    console.error('Teams-Status nicht abrufbar', e);
    return ok(undefined, {});
  }
}
