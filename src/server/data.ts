import 'server-only';
import { normalizeBanner } from '@/lib/banner';
/* Lädt den gesamten Datenstand, den die angemeldete Person sehen darf. */
import { normalizeExternalNotify, normalizeIntegrations } from '@/lib/notifications';
import { backgroundTick } from './azureSync';
import { prisma } from './db';
import { dateToIso, toEntry, toPerson, toStandbyTime, toSwap, toTeam, toWorkplaceRequest } from './mappers';
import { canViewArea } from '@/lib/permissions';
import { isLeadOrHeadFor } from '@/lib/officeLock';
import { DEFAULT_PREFS, type WeekTemplate, type AppData, type CurrentUser, type RolePermissions, type UserPrefs } from '@/lib/types';

export async function loadPermissions(): Promise<{ roles: string[]; permissions: Record<string, RolePermissions> }> {
  const roles = await prisma.role.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
  return { roles: roles.map((r) => r.name), permissions: Object.fromEntries(roles.map((r) => [r.name, r.permissions as RolePermissions])) };
}

export async function loadAppData(user: CurrentUser): Promise<AppData> {
  void backgroundTick();
  const { roles, permissions } = await loadPermissions();
  const unavailSince = new Date(Date.now() - 31 * 864e5);
  const [employees, teams, departments, shiftTypes, groups, times, entries, teamNotes, swaps, wpRequests, notifications, settings, unavail] = await Promise.all([
    prisma.employee.findMany({ where: { active: true }, orderBy: { name: 'asc' } }),
    prisma.team.findMany({ include: { members: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
    prisma.department.findMany({ include: { teams: { select: { id: true } } }, orderBy: { name: 'asc' } }),
    prisma.shiftType.findMany({ include: { team: { select: { name: true } } } }),
    prisma.standbyGroup.findMany(),
    prisma.standbyTime.findMany({ include: { teams: true } }),
    prisma.entry.findMany({ orderBy: [{ date: 'asc' }, { start: 'asc' }] }),
    prisma.teamNote.findMany({ include: { team: { select: { name: true } }, author: { select: { name: true } } } }),
    prisma.swapRequest.findMany({ where: { OR: [{ status: 'OFFEN' }, { fromId: user.id }, { toId: user.id }] }, orderBy: { createdAt: 'desc' } }),
    prisma.workplaceRequest.findMany({ where: { OR: [{ status: 'OFFEN' }, { employeeId: user.id }] }, orderBy: { createdAt: 'desc' }, take: 300 }),
    prisma.notification.findMany({ where: { recipientId: user.id }, orderBy: { createdAt: 'desc' }, take: 200 }),
    prisma.appSetting.findMany(),
    prisma.unavailability.findMany({ where: { date: { gte: unavailSince } }, orderBy: { date: 'asc' } }),
  ]);
  const empNames = new Map(employees.map((e) => [e.id, e.name]));
  const teamNames = new Map(teams.map((t) => [t.id, t.name]));
  const canAudit = canViewArea('Audit Log', user.role, permissions);
  const auditLog = canAudit ? await prisma.auditLog.findMany({ orderBy: { ts: 'desc' }, take: 1500 }) : [];
  const setting = (k: string) => (settings.find((s) => s.key === k)?.value as Record<string, unknown>) || {};
  return {
    /* Geburtstag nur an die Person selbst und an Mitglieder derselben Teams ausliefern */
    staff: (() => {
      const myTeams = new Set(teams.filter((t) => t.members.some((m) => m.employeeId === user.id)).map((t) => t.id));
      const mates = new Set(teams.filter((t) => myTeams.has(t.id)).flatMap((t) => t.members.map((m) => m.employeeId)));
      return employees.map((e) => ({ ...toPerson(e), birthday: e.id === user.id || mates.has(e.id) ? e.birthday || '' : '' }));
    })(),
    teams: teams.map(toTeam),
    /* Wunsch-frei: eigene Tage und die aller Personen, die man plant (Teamleitung/Stellvertretung, Abteilungsleitung, Admin) */
    unavailable: (() => {
      const planned = new Set<string>();
      if (user.role !== 'Admin') {
        const headTeams = new Set(departments.filter((d) => d.headId === user.id).flatMap((d) => d.teams.map((t) => t.id)));
        teams.forEach((t) => {
          if (t.leaderId === user.id || t.deputyId === user.id || headTeams.has(t.id)) t.members.forEach((m) => planned.add(m.employeeId));
        });
      }
      return unavail
        .filter((u) => u.employeeId === user.id || user.role === 'Admin' || planned.has(u.employeeId))
        .filter((u) => empNames.has(u.employeeId))
        .map((u) => ({ id: u.id, employee: empNames.get(u.employeeId) as string, date: dateToIso(u.date), note: u.note || undefined }));
    })(),
    departments: departments.map((d) => ({ id: d.id, name: d.name, headId: d.headId || '', color: d.color, teamIds: d.teams.map((t) => t.id) })),
    roles,
    permissions,
    shiftTypes: shiftTypes.map((s) => ({ id: s.id, team: s.team.name, teamId: s.teamId, name: s.name, start: s.start, end: s.end, pause: s.pauseMin, multi: s.multi, color: s.color, days: parseShiftDays(s.days) })),
    standbyGroups: groups.map((g) => ({ id: g.id, name: g.name })),
    standbyTimes: times.map(toStandbyTime),
    entries: entries.map((e) => toEntry(e, { emp: empNames, team: teamNames })),
    /* Teamnotizen sieht nur, wer selbst zum Team gehört (Mitglied, Teamleitung oder Stellvertretung) */
    teamNotes: teamNotes.filter((n) => teams.some((t) => t.id === n.teamId && (t.leaderId === user.id || t.deputyId === user.id || t.members.some((m) => m.employeeId === user.id)))).map((n) => ({ id: n.id, team: n.team.name, date: dateToIso(n.date), text: n.text, author: n.author?.name || '', created: n.createdAt.toISOString() })),
    swaps: swaps.map((s) => toSwap(s, empNames)),
    /* Bürotag-Anfragen (mit Grund, z. B. Krankheit) nur an die Person selbst und an die, die sie entscheiden dürfen */
    workplaceRequests: (() => {
      const route = {
        staff: employees.map(toPerson),
        teams: teams.map(toTeam),
        departments: departments.map((d) => ({ id: d.id, name: d.name, headId: d.headId || '', color: d.color, teamIds: d.teams.map((t) => t.id) })),
        entries: [],
      };
      return wpRequests
        .map((r) => toWorkplaceRequest(r, empNames))
        .filter((r) => r.employeeId === user.id || r.approverIds.includes(user.id) || isLeadOrHeadFor(route, user.id, r.employeeId));
    })(),
    notifications: notifications.map((n) => ({
      id: n.id,
      recipientId: n.recipientId,
      recipientRole: n.recipientRole,
      title: n.title,
      message: n.message,
      createdAt: n.createdAt.getTime(),
      read: n.read,
      targetPage: n.targetPage,
      targetDate: n.targetDate || undefined,
      swapId: n.swapId || undefined,
      requestId: n.requestId || undefined,
      assignmentId: n.entryId || undefined,
    })),
    auditLog: auditLog.map((a) => ({ id: a.id, ts: a.ts.getTime(), user: a.userName, role: a.role, action: a.action, area: a.area, detail: a.detail, title: a.title, object: a.object, before: a.before, after: a.after })),
    settings: {
      features: setting('features'),
      cockpitLink: setting('cockpitLink'),
      integrations: (() => {
        // Admins sehen die ganze Einrichtung, alle anderen nur, welche Funktionen aktiv sind
        const i = normalizeIntegrations(setting('integrations') as never);
        if (user.role === 'Admin') return i;
        return { connected: i.connected, login: i.login, sync: { ...i.sync, groupId: undefined, groupName: undefined, last: undefined }, mail: { enabled: i.mail.enabled }, teams: i.teams, presence: i.presence };
      })(),
      hoModels: (() => {
        const v = settings.find((s) => s.key === 'hoModels')?.value;
        return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, 'gross' | 'klein'>) : {};
      })(),
      banner: (() => {
        // Admins sehen alles (zum Bearbeiten), alle anderen nur Folien für ihre Teams
        const b = normalizeBanner(settings.find((s) => s.key === 'dashBanner')?.value);
        if (user.role === 'Admin') return b;
        const mine = teams.filter((t) => t.members.some((m) => m.employeeId === user.id)).map((t) => t.id);
        return { ...b, slides: b.slides.filter((x) => x.active && (!x.teams?.length || x.teams.some((t) => mine.includes(t)))).map((x) => ({ ...x, teams: [] })) };
      })(),
      weekTemplates: (() => {
        const v = settings.find((s) => s.key === 'weekTemplates')?.value;
        return Array.isArray(v) ? (v as unknown as WeekTemplate[]) : [];
      })(),
    },
  };
}

export async function loadPrefs(employeeId: string): Promise<UserPrefs> {
  const row = await prisma.userPreference.findUnique({ where: { employeeId } });
  const data = (row?.data as Partial<UserPrefs>) || {};
  return {
    ...DEFAULT_PREFS,
    ...data,
    defaults: { ...DEFAULT_PREFS.defaults, ...(data.defaults || {}) },
    notify: { ...DEFAULT_PREFS.notify, ...(data.notify || {}) },
    notifyExternal: normalizeExternalNotify(data.notifyExternal),
  };
}

/** "0,1,2,3,4" → [0,1,2,3,4]; leer/ungültig = alle Tage */
function parseShiftDays(v: string | null | undefined): number[] {
  const d = String(v ?? '')
    .split(',')
    .map((x) => parseInt(x, 10))
    .filter((x) => x >= 0 && x <= 6);
  return d.length ? [...new Set(d)].sort() : [0, 1, 2, 3, 4, 5, 6];
}
