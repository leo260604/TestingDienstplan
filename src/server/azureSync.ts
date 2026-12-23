import 'server-only';
/* Abgleich der Mitarbeiter mit Microsoft Entra ID (Azure AD)
   - Zuordnung über die Entra-Objekt-ID, sonst über die E-Mail-Adresse (mail bzw. userPrincipalName)
   - Übernimmt je nach Einstellung Name, E-Mail, Teams-Telefonnummer und Profilbild (nur wenn noch keines gesetzt ist)
   - Legt fehlende Personen als „Mitarbeiter“ an und deaktiviert verknüpfte Personen, die es in Entra ID nicht mehr gibt
   Rollen, Teams, Bereitschaftsnummer und Passwörter werden nie verändert. */
import { prisma } from './db';
import { getAzurePhoto, listAzureUsers, loadIntegrations, rememberOrigin, saveIntegrations, type AzureUser } from './graph';
import type { AzureSyncResult } from '@/lib/notifications';

export interface SyncChange {
  kind: 'create' | 'update' | 'link' | 'deactivate' | 'reactivate' | 'skip';
  name: string;
  details: string[];
}
export interface SyncPlan {
  total: number;
  changes: SyncChange[];
  unchanged: number;
}

type Emp = { id: string; name: string; email: string | null; teamsPhone: string | null; photo: string | null; active: boolean; azureId: string | null; roleName: string };
type Op =
  | { kind: 'create'; u: AzureUser; email: string; teamsPhone: string }
  | { kind: 'update'; emp: Emp; u: AzureUser; data: Record<string, unknown>; change: SyncChange }
  | { kind: 'deactivate'; emp: Emp };

async function buildPlan(protectId?: string): Promise<{ plan: SyncPlan; ops: Op[]; users: AzureUser[] }> {
  const integ = await loadIntegrations();
  const s = integ.sync;
  const [users, emps] = await Promise.all([
    listAzureUsers(s.groupId || undefined),
    prisma.employee.findMany({ select: { id: true, name: true, email: true, teamsPhone: true, photo: true, active: true, azureId: true, roleName: true } }),
  ]);
  const byAzure = new Map(emps.filter((e) => e.azureId).map((e) => [e.azureId!, e]));
  const byEmail = new Map(emps.filter((e) => e.email).map((e) => [e.email!.toLowerCase(), e]));
  const names = new Set(emps.map((e) => e.name.toLowerCase()));
  const emails = new Set(emps.map((e) => (e.email || '').toLowerCase()).filter(Boolean));
  const seen = new Set<string>();
  const changes: SyncChange[] = [];
  const ops: Op[] = [];
  let unchanged = 0;

  for (const u of users) {
    const email = u.mail || (u.upn.includes('#ext#') ? '' : u.upn);
    const phone = u.businessPhone || u.mobilePhone;
    const emp = byAzure.get(u.id) || (u.mail && byEmail.get(u.mail)) || (u.upn && byEmail.get(u.upn)) || undefined;
    if (emp) {
      seen.add(emp.id);
      const data: Record<string, unknown> = {};
      const det: string[] = [];
      if (emp.azureId !== u.id) {
        data.azureId = u.id;
        det.push('mit Entra ID verknüpft');
      }
      if (s.names && u.displayName !== emp.name) {
        if (names.has(u.displayName.toLowerCase()) && u.displayName.toLowerCase() !== emp.name.toLowerCase()) det.push(`Name „${u.displayName}“ bereits vergeben – nicht übernommen`);
        else {
          data.name = u.displayName;
          det.push(`Name: ${emp.name} → ${u.displayName}`);
        }
      }
      if (email && email !== (emp.email || '').toLowerCase()) {
        if (emails.has(email)) det.push(`E-Mail ${email} bereits vergeben – nicht übernommen`);
        else {
          data.email = email;
          det.push(`E-Mail: ${emp.email || '—'} → ${email}`);
        }
      }
      if (s.phones && phone && phone !== (emp.teamsPhone || '')) {
        data.teamsPhone = phone.slice(0, 40);
        det.push(`Teams-Telefon: ${emp.teamsPhone || '—'} → ${phone}`);
      }
      if (!emp.active && emp.azureId === u.id) {
        data.active = true;
        det.push('wieder aktiviert');
      }
      const realChange = Object.keys(data).length > 0;
      if (realChange || det.length) {
        const change: SyncChange = { kind: data.active ? 'reactivate' : realChange ? (Object.keys(data).length === 1 && data.azureId ? 'link' : 'update') : 'skip', name: emp.name, details: det };
        changes.push(change);
        if (realChange) ops.push({ kind: 'update', emp, u, data, change });
        else unchanged++;
      } else {
        unchanged++;
        // Profilbild ergänzen läuft trotzdem (ohne eigene Zeile in der Vorschau)
        if (s.photos && !emp.photo) ops.push({ kind: 'update', emp, u, data: {}, change: { kind: 'update', name: emp.name, details: [] } });
      }
    } else if (s.createMissing) {
      if (names.has(u.displayName.toLowerCase())) {
        changes.push({ kind: 'skip', name: u.displayName, details: ['Name bereits vergeben (andere E-Mail) – bitte manuell zuordnen'] });
        continue;
      }
      if (email && emails.has(email)) continue;
      names.add(u.displayName.toLowerCase());
      if (email) emails.add(email);
      changes.push({ kind: 'create', name: u.displayName, details: [email || 'ohne E-Mail', ...(phone ? [`Teams-Telefon ${phone}`] : []), ...(u.jobTitle ? [u.jobTitle] : [])] });
      ops.push({ kind: 'create', u, email, teamsPhone: phone.slice(0, 40) });
    }
  }
  if (s.deactivateMissing) {
    for (const e of emps) {
      if (!e.azureId || !e.active || seen.has(e.id) || e.id === protectId) continue;
      if (e.roleName === 'Admin') {
        changes.push({ kind: 'skip', name: e.name, details: ['nicht mehr in Entra ID – Admins werden nie automatisch deaktiviert'] });
        continue;
      }
      changes.push({ kind: 'deactivate', name: e.name, details: [s.groupId ? 'nicht mehr in der Gruppe bzw. in Entra ID' : 'nicht mehr (aktiv) in Entra ID'] });
      ops.push({ kind: 'deactivate', emp: e });
    }
  }
  const order = { create: 0, reactivate: 1, update: 2, link: 3, deactivate: 4, skip: 5 };
  changes.sort((a, b) => order[a.kind] - order[b.kind] || a.name.localeCompare(b.name, 'de'));
  return { plan: { total: users.length, changes, unchanged }, ops, users };
}

/** Vorschau – ändert nichts */
export async function previewAzureSync(protectId?: string): Promise<SyncPlan> {
  return (await buildPlan(protectId)).plan;
}

/** Abgleich ausführen */
export async function runAzureSync(by: string, protectId?: string): Promise<AzureSyncResult & { plan: SyncPlan }> {
  const integ = await loadIntegrations();
  const now = new Date();
  const res: AzureSyncResult = { at: now.getTime(), by, created: 0, updated: 0, deactivated: 0, skipped: 0 };
  let plan: SyncPlan = { total: 0, changes: [], unchanged: 0 };
  try {
    const built = await buildPlan(protectId);
    plan = built.plan;
    res.skipped = plan.changes.filter((c) => c.kind === 'skip').length;
    for (const op of built.ops) {
      try {
        if (op.kind === 'create') {
          const photo = integ.sync.photos ? await getAzurePhoto(op.u.id).catch(() => null) : null;
          await prisma.employee.create({ data: { name: op.u.displayName, email: op.email || null, teamsPhone: op.teamsPhone || null, photo, azureId: op.u.id, azureSyncedAt: now, roleName: 'Mitarbeiter' } });
          res.created++;
        } else if (op.kind === 'update') {
          const data: Record<string, unknown> = { ...op.data, azureSyncedAt: now };
          if (integ.sync.photos && !op.emp.photo) {
            const photo = await getAzurePhoto(op.u.id).catch(() => null);
            if (photo) data.photo = photo;
          }
          await prisma.employee.update({ where: { id: op.emp.id }, data: data as never });
          if (Object.keys(op.data).length || data.photo) res.updated++;
        } else {
          await prisma.employee.update({ where: { id: op.emp.id }, data: { active: false, azureSyncedAt: now } });
          res.deactivated++;
        }
      } catch (e) {
        res.skipped++;
        console.error('Azure-Abgleich: Eintrag übersprungen', e);
      }
    }
  } catch (e) {
    res.error = e instanceof Error ? e.message : String(e);
  }
  const latest = await loadIntegrations();
  await saveIntegrations({ ...latest, sync: { ...latest.sync, last: res } });
  return { ...res, plan };
}

/** Täglicher automatischer Abgleich – wird beim Laden der App angestoßen (läuft im Hintergrund, höchstens 1× je 24 h) */
let autoRunning = false;
export async function maybeAutoSync(): Promise<void> {
  if (autoRunning) return;
  try {
    const integ = await loadIntegrations();
    if (!integ.connected || !integ.sync.enabled || !integ.sync.auto) return;
    if (integ.sync.last && Date.now() - integ.sync.last.at < 24 * 3600_000) return;
    autoRunning = true;
    const r = await runAzureSync('Automatischer Abgleich');
    if (r.created || r.updated || r.deactivated || r.error)
      await prisma.auditLog.create({
        data: {
          userName: 'System',
          role: 'Admin',
          action: 'Geändert',
          area: 'Administration',
          detail: r.error ? `Abgleich mit Entra ID fehlgeschlagen: ${r.error}` : `Abgleich mit Entra ID: ${r.created} neu, ${r.updated} aktualisiert, ${r.deactivated} deaktiviert`,
          title: 'Mitarbeiter-Abgleich (Microsoft 365)',
          object: 'Microsoft Entra ID',
          before: '',
          after: '',
        },
      });
  } catch (e) {
    console.error('Automatischer Azure-Abgleich fehlgeschlagen', e);
  } finally {
    autoRunning = false;
  }
}

/** Leichte Hintergrundaufgaben beim Laden der App (gedrosselt): App-Adresse merken, täglicher Abgleich */
let lastTick = 0;
export async function backgroundTick(): Promise<void> {
  if (Date.now() - lastTick < 10 * 60_000) return;
  lastTick = Date.now();
  await rememberOrigin();
  void maybeAutoSync();
  /* Erinnerungen vor Bereitschaften auch beim Laden der App prüfen (zusätzlich zum stündlichen Auftrag) */
  void import('./reminders').then((m) => m.sendStandbyReminders()).catch(() => undefined);
}
