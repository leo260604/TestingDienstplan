'use server';
/* Admin: Teams-Wochenplan und automatische Sicherungen */
import { prisma } from '../db';
import { audit, fail, ok, withCtx, type ActionResult } from '../context';
import { requireUser } from '../session';
import { loadDigest, sendWeeklyDigest, storeDigest, validWebhook, type DigestSettings } from '../digest';
import { createBackup, type BackupSummary } from '../backup';

export interface OpsState {
  digest: DigestSettings;
  backups: { id: string; createdAt: string; kind: string; size: number; summary: BackupSummary | null }[];
}

export async function getOpsState(): Promise<OpsState | null> {
  const user = await requireUser();
  if (user.role !== 'Admin') return null;
  const [digest, rows] = await Promise.all([loadDigest(), prisma.backup.findMany({ orderBy: { createdAt: 'desc' }, take: 30, select: { id: true, createdAt: true, kind: true, size: true, summary: true } })]);
  /* Adresse nur gekürzt zurückgeben – sie wirkt wie ein Passwort für den Kanal */
  const masked = digest.url ? digest.url.replace(/^(https:\/\/[^/]+\/).*(.{6})$/, '$1…$2') : '';
  return {
    digest: { ...digest, url: masked },
    backups: rows.map((r) => ({ id: r.id, createdAt: r.createdAt.toISOString(), kind: r.kind, size: r.size, summary: (r.summary as BackupSummary | null) || null })),
  };
}

export async function saveDigestSettings(input: { enabled: boolean; url?: string; teamIds: string[] }): Promise<ActionResult> {
  return withCtx(async (c) => {
    if (c.user.role !== 'Admin') return fail('Nur Admins können den Teams-Wochenplan einrichten.');
    const cur = await loadDigest();
    const url = input.url !== undefined && input.url.trim() && !input.url.includes('…') ? input.url.trim() : cur.url;
    if (input.enabled && !validWebhook(url)) return fail('Bitte die Adresse eines Teams-Workflows einfügen (beginnt mit https:// und endet z. B. auf logic.azure.com oder powerplatform.com).');
    const teamIds = input.teamIds.filter((id) => c.data.teams.some((t) => t.id === id));
    await storeDigest({ ...cur, enabled: input.enabled, url, teamIds });
    await audit(c, 'Geändert', 'Einstellungen', `Teams-Wochenplan ${input.enabled ? 'eingeschaltet' : 'ausgeschaltet'}`, {
      title: 'Teams-Wochenplan geändert',
      object: 'Teams-Wochenplan',
      after: `${input.enabled ? 'An' : 'Aus'} · ${teamIds.length ? teamIds.length + ' Teams' : 'alle Teams'}`,
    });
    return ok(input.enabled ? 'Gespeichert – der Wochenplan kommt jeden Montag um ca. 7:30 Uhr.' : 'Gespeichert – der Wochenplan ist ausgeschaltet.');
  });
}

export async function sendDigestTest(): Promise<ActionResult> {
  return withCtx(async (c) => {
    if (c.user.role !== 'Admin') return fail('Nur Admins können eine Testnachricht senden.');
    const r = await sendWeeklyDigest({ test: true });
    return r.ok ? ok(r.message) : fail(r.message);
  });
}

export async function createManualBackup(): Promise<ActionResult> {
  return withCtx(async (c) => {
    if (c.user.role !== 'Admin') return fail('Nur Admins können Sicherungen erstellen.');
    const r = await createBackup('manual', c.user.name);
    return ok(`Sicherung erstellt (${Math.max(1, Math.round(r.size / 1024))} KB, ${r.summary.entries} Einträge).`);
  });
}
