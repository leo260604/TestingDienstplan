/* Automatische Sicherung: alle Stammdaten und Einträge als gzip-komprimiertes JSON in der Datenbank.
   Läuft täglich als geplanter Job; die letzten 14 automatischen Sicherungen bleiben erhalten. */
import { gzipSync } from 'node:zlib';
import { prisma } from './db';

export const BACKUP_KEEP = 14;

export interface BackupSummary {
  employees: number;
  teams: number;
  entries: number;
  standbyTimes: number;
  shiftTypes: number;
}

export async function createBackup(kind: 'auto' | 'manual' = 'auto', by = 'System'): Promise<{ id: string; size: number; summary: BackupSummary }> {
  const [roles, employees, departments, teams, teamMembers, shiftTypes, standbyGroups, standbyTimes, standbyTimeTeams, entries, teamNotes, swaps, workplaceRequests, appSettings, userPreferences, unavailability] = await Promise.all([
    prisma.role.findMany(),
    prisma.employee.findMany(),
    prisma.department.findMany(),
    prisma.team.findMany(),
    prisma.teamMember.findMany(),
    prisma.shiftType.findMany(),
    prisma.standbyGroup.findMany(),
    prisma.standbyTime.findMany(),
    prisma.standbyTimeTeam.findMany(),
    prisma.entry.findMany(),
    prisma.teamNote.findMany(),
    prisma.swapRequest.findMany(),
    prisma.workplaceRequest.findMany(),
    /* geheime Schlüssel (Abo-Links) nicht mitsichern */
    prisma.appSetting.findMany({ where: { key: { notIn: ['icalTokens'] } } }),
    prisma.userPreference.findMany(),
    prisma.unavailability.findMany(),
  ]);
  const payload = {
    app: 'DienstPlan Pro',
    version: 1,
    createdAt: new Date().toISOString(),
    kind,
    by,
    tables: { roles, employees, departments, teams, teamMembers, shiftTypes, standbyGroups, standbyTimes, standbyTimeTeams, entries, teamNotes, swaps, workplaceRequests, appSettings, userPreferences, unavailability },
  };
  const buf = gzipSync(Buffer.from(JSON.stringify(payload)));
  const summary: BackupSummary = { employees: employees.length, teams: teams.length, entries: entries.length, standbyTimes: standbyTimes.length, shiftTypes: shiftTypes.length };
  const row = await prisma.backup.create({ data: { kind, size: buf.length, summary: summary as never, data: new Uint8Array(buf) } });
  /* Aufbewahrung: nur die letzten 14 automatischen Sicherungen behalten */
  const old = await prisma.backup.findMany({ where: { kind: 'auto' }, orderBy: { createdAt: 'desc' }, skip: BACKUP_KEEP, select: { id: true } });
  const oldManual = await prisma.backup.findMany({ where: { kind: 'manual' }, orderBy: { createdAt: 'desc' }, skip: 10, select: { id: true } });
  const drop = [...old, ...oldManual].map((o) => o.id);
  if (drop.length) await prisma.backup.deleteMany({ where: { id: { in: drop } } });
  await prisma.auditLog.create({
    data: { userName: by, role: by === 'System' ? 'System' : 'Admin', action: 'Erstellt', area: 'Einstellungen', detail: `Sicherung erstellt (${kind === 'auto' ? 'automatisch' : 'manuell'}) · ${summary.entries} Einträge`, title: 'Sicherung erstellt', object: 'Datensicherung', after: `${Math.round(buf.length / 1024)} KB` },
  });
  return { id: row.id, size: buf.length, summary };
}
