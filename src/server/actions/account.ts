'use server';
/* Benachrichtigungen, Mein Konto, persönliche Einstellungen, Export-Protokoll */
import { revalidatePath } from 'next/cache';
import { prisma } from '../db';
import { requireUser } from '../session';
import { loadPrefs } from '../data';
import { audit, fail, ok, withCtx, type ActionResult } from '../context';
import { canEditArea } from '@/lib/permissions';
import type { UserPrefs } from '@/lib/types';
import { normalizeUrl } from '@/lib/url';
import { hoModelPeople } from '@/lib/access';
import { LEAD_BANNER_THEMES, normalizeBanner, type BannerSettings, type BannerSlide } from '@/lib/banner';
import { FEATURES, featureOn, type FeatureKey } from '@/lib/features';

export async function markNotificationsRead(ids?: string[]): Promise<ActionResult> {
  const user = await requireUser();
  await prisma.notification.updateMany({ where: { recipientId: user.id, ...(ids ? { id: { in: ids } } : {}) }, data: { read: true } });
  revalidatePath('/', 'layout');
  return ok();
}

export async function deleteNotifications(ids?: string[]): Promise<ActionResult> {
  const user = await requireUser();
  const r = await prisma.notification.deleteMany({ where: { recipientId: user.id, ...(ids ? { id: { in: ids } } : {}) } });
  revalidatePath('/', 'layout');
  return ok(ids && ids.length === 1 ? 'Benachrichtigung gelöscht.' : `${r.count} Benachrichtigungen gelöscht.`);
}

const PHOTO_RX = /^data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=\s]+$/;

export async function updateMyAccount(inp: { email?: string; phone?: string; teamsPhone?: string; photo?: string | null }): Promise<ActionResult> {
  return withCtx(async (c) => {
    const me = c.data.staff.find((p) => p.id === c.user.id);
    if (!me) return fail('Nicht angemeldet.');
    const data: Record<string, string | null> = {};
    if (inp.email !== undefined) {
      const email = inp.email.trim().toLowerCase();
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('Bitte eine gültige E-Mail-Adresse eingeben.');
      if (email && c.data.staff.some((p) => p.id !== me.id && p.email.toLowerCase() === email)) return fail('Diese E-Mail-Adresse wird bereits verwendet.');
      data.email = email || null;
    }
    if (inp.phone !== undefined) data.phone = inp.phone.trim().slice(0, 40) || null;
    if (inp.teamsPhone !== undefined) data.teamsPhone = inp.teamsPhone.trim().slice(0, 40) || null;
    if (inp.photo !== undefined) {
      if (inp.photo && (!PHOTO_RX.test(inp.photo) || inp.photo.length > 200_000)) return fail('Das Bild konnte nicht gelesen werden.');
      data.photo = inp.photo || null;
    }
    await prisma.employee.update({ where: { id: me.id }, data });
    const what = inp.photo !== undefined ? (inp.photo ? 'Profilbild geändert' : 'Profilbild entfernt') : 'Kontaktdaten geändert';
    await audit(c, inp.photo === null ? 'Gelöscht' : 'Geändert', 'Kontakte', me.name, {
      title: what,
      object: me.name,
      before: inp.photo !== undefined ? '' : `${me.email || '—'} · ${me.phone || '—'} · Teams ${me.teamsPhone || '—'}`,
      after: inp.photo !== undefined ? '' : `${data.email || '—'} · ${data.phone || '—'} · Teams ${data.teamsPhone || '—'}`,
    });
    return ok(inp.photo !== undefined ? (inp.photo ? 'Profilbild gespeichert.' : 'Profilbild entfernt.') : 'Kontaktdaten gespeichert.');
  });
}

/** Persönliche Einstellungen (Theme, Datumsformat, Favoriten, Dashboard …) teilweise speichern */
export async function savePrefs(patch: Partial<UserPrefs>): Promise<ActionResult> {
  const user = await requireUser();
  const cur = await loadPrefs(user.id);
  const next = { ...cur, ...patch };
  await prisma.userPreference.upsert({ where: { employeeId: user.id }, create: { employeeId: user.id, data: next as never }, update: { data: next as never } });
  return ok();
}

/* Exporte landen im Audit Log (Aktion „Exportiert“, Bereich „Export“). Benutzer und Rolle kommen immer aus der Anmeldung;
   die übrigen Angaben werden geprüft und begrenzt, damit sich keine beliebigen Einträge erfinden lassen. */
const EXPORT_FORMATS = ['CSV', 'XLSX', 'PDF', 'JSON'];
const EXPORT_STATUS = ['Erfolgreich', 'Groß (>1.000 Zeilen)'];
const clean = (v: unknown, max: number) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
const fmtBytes = (b: number) => (!b ? '' : b < 1024 ? b + ' B' : b < 1048576 ? Math.round(b / 1024) + ' KB' : (b / 1048576).toFixed(1).replace('.', ',') + ' MB');
async function auditExport(user: { name: string; role: string }, inp: { report: string; format: string; rows: number; status: string; range?: string; size?: number }) {
  const report = clean(inp.report, 120) || 'Export';
  const format = EXPORT_FORMATS.includes(String(inp.format).toUpperCase()) ? String(inp.format).toUpperCase() : 'Datei';
  const rows = Math.max(0, Math.min(10_000_000, Math.floor(Number(inp.rows) || 0)));
  const size = Math.max(0, Math.min(2_000_000_000, Math.floor(Number(inp.size) || 0)));
  const status = inp.status === 'Verweigert' ? 'Verweigert' : EXPORT_STATUS.includes(inp.status) ? inp.status : 'Erfolgreich';
  const range = clean(inp.range, 80);
  const detail = [format, `${rows.toLocaleString('de-AT')} Zeilen`, range && `Zeitraum ${range}`, fmtBytes(size), status].filter(Boolean).join(' · ');
  await prisma.auditLog.create({
    data: { userName: user.name, role: user.role, action: 'Exportiert', area: 'Export', title: status === 'Verweigert' ? `Export verweigert: ${report}` : `${report} exportiert`, object: report, detail },
  });
}

export async function logExport(inp: { report: string; format: string; rows: number; status: string; range?: string; size?: number }): Promise<ActionResult> {
  const user = await requireUser();
  await auditExport(user, { ...inp, status: inp?.status === 'Verweigert' ? 'Erfolgreich' : inp?.status });
  revalidatePath('/audit-log');
  return ok();
}

/* ---------------- Homeoffice-Modelle (Admin, Abteilungsleitung, Teamleitung) ---------------- */
export async function setHoModel(employeeIds: string[], model: 'gross' | 'klein' | null): Promise<ActionResult> {
  return withCtx(async (c) => {
    const allowed = new Set(hoModelPeople(c).map((p) => p.id));
    if (!allowed.size) return fail('Homeoffice-Modelle dürfen nur Admins, Abteilungs- und Teamleitungen festlegen.');
    const ids = employeeIds.filter((id) => allowed.has(id));
    if (!ids.length) return fail('Für diese Mitarbeiter darfst du kein Homeoffice-Modell festlegen.');
    if (model && !['gross', 'klein'].includes(model)) return fail('Unbekanntes Modell.');
    const value: Record<string, string> = { ...(c.data.settings.hoModels || {}) };
    ids.forEach((id) => (model ? (value[id] = model) : delete value[id]));
    await prisma.appSetting.upsert({ where: { key: 'hoModels' }, create: { key: 'hoModels', value }, update: { value } });
    const label = model === 'gross' ? 'Großes Modell' : model === 'klein' ? 'Kleines Modell' : 'Kein Modell';
    const names = ids.map((id) => c.data.staff.find((p) => p.id === id)?.name || id);
    await audit(c, 'Geändert', 'Einstellungen', `Homeoffice-Modell: ${names.join(', ')} → ${label}`, { title: 'Homeoffice-Modell geändert', object: names.join(', '), after: label });
    return ok(ids.length === 1 ? `${names[0]}: ${label}.` : `${ids.length} Mitarbeiter: ${label}.`);
  });
}

/* ---------------- Globale Einstellungen (nur Admin) ---------------- */
export async function setFeature(key: FeatureKey, on: boolean): Promise<ActionResult> {
  return withCtx(async (c) => {
    if (c.user.role !== 'Admin') return fail('Nur Admins können Funktionen ändern.');
    const def = FEATURES.find((x) => x.key === key);
    if (!def) return fail('Unbekannte Funktion.');
    const features = { ...c.data.settings.features, [key]: !!on };
    await prisma.appSetting.upsert({ where: { key: 'features' }, create: { key: 'features', value: features }, update: { value: features } });
    await audit(c, 'Geändert', 'Einstellungen', `Funktion „${def.title}“: ${on ? 'eingeschaltet' : 'ausgeschaltet'}`, { title: 'Funktion geändert', object: def.title, before: on ? 'aus' : 'an', after: on ? 'an' : 'aus' });
    return ok(`„${def.title}“ ist ${on ? 'eingeschaltet' : 'ausgeschaltet'}.`);
  });
}

export async function setCockpitLink(raw: string): Promise<ActionResult> {
  return withCtx(async (c) => {
    if (c.user.role !== 'Admin') return fail('Nur Admins können diesen Link ändern.');
    const url = normalizeUrl(raw);
    if (url === null) return fail('Bitte eine gültige Adresse eingeben, z. B. https://beispiel.at');
    const before = c.data.settings.cockpitLink.url || '—';
    const value = url ? { url, by: c.user.name, at: Date.now() } : {};
    await prisma.appSetting.upsert({ where: { key: 'cockpitLink' }, create: { key: 'cockpitLink', value }, update: { value } });
    await audit(c, url ? (before === '—' ? 'Erstellt' : 'Geändert') : 'Gelöscht', 'Administration', 'Link „Mein Porsche Cockpit“', { title: 'Dashboard-Link geändert', object: 'Mein Porsche Cockpit', before, after: url || '—' });
    return ok(url ? 'Link gespeichert.' : 'Link entfernt.');
  });
}

/** Dashboard-Banner speichern (nur Admin) */
export async function saveBanner(input: BannerSettings, what = 'Banner geändert'): Promise<ActionResult> {
  return withCtx(async (c) => {
    if (c.user.role !== 'Admin') return fail('Nur Admins können den Dashboard-Banner ändern.');
    const value = normalizeBanner(input);
    const teamIds = new Set(c.data.teams.map((t) => t.id));
    value.slides.forEach((s) => (s.teams = (s.teams || []).filter((t) => teamIds.has(t))));
    if (value.slides.some((s) => s.active && !s.title)) return fail('Jedes aktive Banner-Thema braucht einen Titel.');
    await prisma.appSetting.upsert({ where: { key: 'dashBanner' }, create: { key: 'dashBanner', value: value as never }, update: { value: value as never } });
    await audit(c, 'Geändert', 'Einstellungen', `Dashboard-Banner: ${what}`, { title: 'Dashboard-Banner geändert', object: 'Dashboard-Banner', after: what });
    return ok(what.endsWith('.') ? what : what + '.');
  });
}

/** Teamleitung: eigenes Banner-Thema speichern oder löschen – nur „Geburtstag“ und „Wichtige Info“, nur für die eigenen Teams */
export async function saveLeadBannerSlide(input: BannerSlide | null, deleteId?: string): Promise<ActionResult> {
  return withCtx(async (c) => {
    if (c.user.role !== 'Teamleiter') return fail('Nur Teamleitungen können hier Banner-Themen anlegen.');
    const myTeams = c.data.teams.filter((t) => t.leaderId === c.user.id).map((t) => t.id);
    if (!myTeams.length) return fail('Du leitest derzeit kein Team.');
    const row = await prisma.appSetting.findUnique({ where: { key: 'dashBanner' } });
    const cur = normalizeBanner(row?.value);
    let what = '';
    if (deleteId) {
      const old = cur.slides.find((s) => s.id === deleteId);
      if (!old || old.owner !== c.user.id) return fail('Dieses Thema kannst du nicht löschen.');
      cur.slides = cur.slides.filter((s) => s.id !== deleteId);
      what = `„${old.title}“ gelöscht`;
    } else if (input) {
      const s = normalizeBanner({ slides: [input] }).slides[0];
      if (!LEAD_BANNER_THEMES.includes(s.theme)) return fail('Als Teamleitung kannst du nur Geburtstage und wichtige Infos anlegen.');
      s.teams = (s.teams || []).filter((t) => myTeams.includes(t));
      if (!s.teams.length) return fail('Bitte mindestens eines deiner Teams auswählen.');
      if (!s.title) return fail('Bitte einen Titel eingeben.');
      s.owner = c.user.id;
      const old = cur.slides.find((x) => x.id === s.id);
      if (old && old.owner !== c.user.id) return fail('Dieses Thema kannst du nicht bearbeiten.');
      if (!old && cur.slides.length >= 20) return fail('Es sind bereits 20 Banner-Themen angelegt.');
      cur.slides = old ? cur.slides.map((x) => (x.id === s.id ? s : x)) : [...cur.slides, s];
      what = old ? `„${s.title}“ geändert` : `„${s.title}“ hinzugefügt`;
    } else return fail('Nichts zu speichern.');
    await prisma.appSetting.upsert({ where: { key: 'dashBanner' }, create: { key: 'dashBanner', value: cur as never }, update: { value: cur as never } });
    const names = myTeams.map((id) => c.data.teams.find((t) => t.id === id)?.name).filter(Boolean).join(', ');
    await audit(c, 'Geändert', 'Einstellungen', `Dashboard-Banner (Team): ${what}`, { title: 'Dashboard-Banner geändert', object: `Dashboard-Banner · ${names}`, after: what });
    return ok(what + '.');
  });
}

/** Export ohne Berechtigung wird verweigert und protokolliert */
export async function exportAllowed(report: string, format: string, range: string): Promise<boolean> {
  const user = await requireUser();
  const roles = await prisma.role.findMany();
  const perms = Object.fromEntries(roles.map((r) => [r.name, r.permissions as never]));
  if (canEditArea('Berichte / Export', user.role, perms)) return true;
  await auditExport(user, { report, format, rows: 0, status: 'Verweigert', range });
  return false;
}

/** Eigenen Geburtstag (Tag + Monat, ohne Jahr) speichern oder entfernen. Sichtbar nur für die eigenen Teams. */
export async function saveMyBirthday(inp: { day: number; month: number } | null): Promise<ActionResult> {
  return withCtx(async (c) => {
    const me = c.data.staff.find((p) => p.id === c.user.id);
    if (!me) return fail('Nicht angemeldet.');
    if (!featureOn(c.data.settings, 'birthdays')) return fail('Geburtstage sind vom Admin ausgeschaltet.');
    let value: string | null = null;
    if (inp) {
      const d = Math.trunc(Number(inp.day)),
        m = Math.trunc(Number(inp.month));
      const maxDay = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
      if (!maxDay || d < 1 || d > maxDay) return fail('Bitte einen gültigen Tag und Monat auswählen.');
      value = `${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    await prisma.employee.update({ where: { id: me.id }, data: { birthday: value } });
    await audit(c, value ? 'Geändert' : 'Gelöscht', 'Kontakte', me.name, { title: value ? 'Geburtstag eingetragen' : 'Geburtstag entfernt', object: me.name });
    return ok(value ? 'Geburtstag gespeichert – sichtbar für deine Teams.' : 'Geburtstag entfernt.');
  });
}

/* ---------- Kalender-Abo: persönlicher, geheimer Link (Outlook, iPhone, Google) ---------- */
async function calendarTokens(): Promise<Record<string, string>> {
  const row = await prisma.appSetting.findUnique({ where: { key: 'icalTokens' } });
  return { ...((row?.value || {}) as Record<string, string>) };
}
async function calendarUrl(token: string): Promise<string> {
  const { appOrigin } = await import('../graph');
  return `${(await appOrigin()).replace(/\/$/, '')}/api/kalender/${token}.ics`;
}

/** Kalender-Abo für alle erlaubt? (Admin-Schalter, Standard: an) */
export async function calendarAboEnabled(): Promise<boolean> {
  const row = await prisma.appSetting.findUnique({ where: { key: 'icalConfig' } });
  return (row?.value as { enabled?: boolean } | null)?.enabled !== false;
}

export interface CalendarAboState {
  enabled: boolean;
  url: string | null;
  isAdmin: boolean;
  /** nur für Admins: Anzahl vorhandener Abo-Links */
  links?: number;
}

/** Zustand für Einstellungen → Kalender-Abo (eigener Link, Schalter, beim Admin die Anzahl Links) */
export async function getCalendarAbo(): Promise<CalendarAboState> {
  const user = await requireUser();
  const [enabled, map] = await Promise.all([calendarAboEnabled(), calendarTokens()]);
  const token = map[user.id];
  const isAdmin = user.role === 'Admin';
  return { enabled, isAdmin, url: enabled && token ? await calendarUrl(token) : null, links: isAdmin ? Object.keys(map).length : undefined };
}

/** Link zum eigenen Kalender-Abo (wird beim ersten Mal erzeugt) */
export async function getCalendarLink(create = false): Promise<{ url: string } | null> {
  const user = await requireUser();
  if (!(await calendarAboEnabled())) return null;
  const map = await calendarTokens();
  let token = map[user.id];
  if (!token) {
    if (!create) return null;
    const { randomBytes } = await import('node:crypto');
    token = randomBytes(24).toString('base64url');
    map[user.id] = token;
    await prisma.appSetting.upsert({ where: { key: 'icalTokens' }, create: { key: 'icalTokens', value: map }, update: { value: map } });
  }
  return { url: await calendarUrl(token) };
}

/** Neuen Link erzeugen – der alte funktioniert danach nicht mehr */
export async function resetCalendarLink(): Promise<ActionResult> {
  return withCtx(async (c) => {
    if (!(await calendarAboEnabled())) return fail('Das Kalender-Abo ist vom Admin deaktiviert.');
    const map = await calendarTokens();
    const { randomBytes } = await import('node:crypto');
    map[c.user.id] = randomBytes(24).toString('base64url');
    await prisma.appSetting.upsert({ where: { key: 'icalTokens' }, create: { key: 'icalTokens', value: map }, update: { value: map } });
    await audit(c, 'Geändert', 'Einstellungen', 'Kalender-Abo: neuer Link erzeugt', { title: 'Kalender-Abo erneuert', object: c.user.name, after: 'Alter Link ungültig' });
    return ok('Neuer Link erzeugt – der alte funktioniert nicht mehr.');
  });
}

/** Admin: Kalender-Abo für alle erlauben oder sperren. Gesperrt liefern alle Links keine Termine mehr. */
export async function setCalendarAboEnabled(enabled: boolean): Promise<ActionResult> {
  return withCtx(async (c) => {
    if (c.user.role !== 'Admin') return fail('Nur Admins können das Kalender-Abo ein- oder ausschalten.');
    await prisma.appSetting.upsert({ where: { key: 'icalConfig' }, create: { key: 'icalConfig', value: { enabled } }, update: { value: { enabled } } });
    await audit(c, 'Geändert', 'Einstellungen', `Kalender-Abo für alle ${enabled ? 'aktiviert' : 'deaktiviert'}`, {
      title: 'Kalender-Abo ' + (enabled ? 'aktiviert' : 'deaktiviert'),
      object: 'Kalender-Abo',
      before: enabled ? 'Deaktiviert' : 'Aktiviert',
      after: enabled ? 'Aktiviert' : 'Deaktiviert',
    });
    return ok(enabled ? 'Kalender-Abo ist wieder für alle verfügbar.' : 'Kalender-Abo deaktiviert – alle Abo-Links liefern ab sofort keine Termine mehr.');
  });
}

/** Admin: alle vorhandenen Abo-Links ungültig machen (jede Person muss bei Bedarf einen neuen erstellen) */
export async function revokeAllCalendarLinks(): Promise<ActionResult> {
  return withCtx(async (c) => {
    if (c.user.role !== 'Admin') return fail('Nur Admins können alle Abo-Links zurücksetzen.');
    const n = Object.keys(await calendarTokens()).length;
    await prisma.appSetting.upsert({ where: { key: 'icalTokens' }, create: { key: 'icalTokens', value: {} }, update: { value: {} } });
    await audit(c, 'Gelöscht', 'Einstellungen', `Kalender-Abo: alle ${n} Links ungültig gemacht`, { title: 'Alle Abo-Links ungültig', object: 'Kalender-Abo', before: `${n} Links`, after: '0 Links' });
    return ok(n === 1 ? '1 Abo-Link ungültig gemacht.' : `${n} Abo-Links ungültig gemacht.`);
  });
}
