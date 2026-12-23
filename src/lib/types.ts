/* ---------------------------------------------------------------------------
   Domänentypen – entsprechen dem bisherigen Datenformat der Browser-Version,
   nur mit sprechenden Feldnamen statt Array-Indizes (staff[i][0] → person.name).
   Einträge referenzieren Team und Mitarbeiter weiterhin über den Namen, damit
   die bewährte Fachlogik (Konflikte, Rotation, Tausch …) 1:1 übernommen werden kann.
--------------------------------------------------------------------------- */

export type PermLevel = 'N' | 'R' | 'E';

export const PERM_AREAS = [
  'Dashboard',
  'Dienstplan',
  'Bereitschaft',
  'Dienstzeiten',
  'Kontakte',
  'Berichte / Export',
  'Administration',
  'Bereitschaft verwalten',
  'Team Berechtigungen',
  'Audit Log',
  'Einstellungen',
] as const;
export type PermArea = (typeof PERM_AREAS)[number];
export type Page = PermArea | 'Hilfe' | 'Jetzt erreichbar';

export type RolePermissions = Partial<Record<PermArea, PermLevel>>;

export interface Person {
  id: string;
  name: string;
  initials: string;
  email: string;
  /** Bereitschaftsnummer */
  phone: string;
  teamsPhone: string;
  photo: string;
  role: string;
  /** Mit Microsoft Entra ID verknüpft (Teams-Status, Teams-Benachrichtigungen) */
  azure?: boolean;
  /** Geburtstag ohne Jahr (MM-TT). Leer, wenn nicht eingetragen oder für die angemeldete Person nicht sichtbar
      (sichtbar nur für die Person selbst und Mitglieder derselben Teams). */
  birthday?: string;
}

export type SelfMode = 'none' | 'all' | 'selected';
export interface TeamSettings {
  swap: boolean;
  /** Bürotag-Sperre: ab 24 Std. vor Dienstbeginn nur mit Bestätigung des Teamleiters änderbar */
  officeLock: boolean;
  /** Dienste am Samstag und Sonntag erlaubt (sonst bleiben Wochenenden immer frei) */
  weekendDuty: boolean;
  /** Anzeige der Dienste im Kalender: Bezeichnung (Kürzel) oder Uhrzeit */
  dutyLabel: 'name' | 'time';
  selfDuty: SelfMode;
  selfDutyIds: string[];
  selfStandby: SelfMode;
  selfStandbyIds: string[];
  /** Urlaub selbst eintragen (ohne Freigabe); sonst geht eine Anfrage an Teamleitung/Stellvertretung */
  selfVacation: SelfMode;
  selfVacationIds: string[];
  /** Hinweis, der nach der Freigabe beim Urlaub angezeigt wird */
  vacationApprovedMsg: string;
  /** Mindestbesetzung je Wochentag (Index 0 = Montag … 6 = Sonntag); 0 = keine Vorgabe */
  minStaff: number[];
  /** Wunschdienste je Person für „Rotation automatisch planen“ (Mitarbeiter-ID → Dienstnamen) */
  dutyFavorites: Record<string, string[]>;
  /** Wer Bereitschaft macht (Bereitschafts-Rotation); leer = alle Teammitglieder außer der Teamleitung */
  standbyIds: string[];
}

export interface Team {
  id: string;
  name: string;
  memberIds: string[];
  leaderId: string;
  deputyId: string;
  standbyColor: string;
  settings: Partial<TeamSettings>;
  departmentId?: string;
}

export interface Department {
  id: string;
  name: string;
  headId: string;
  color: string;
  teamIds: string[];
}

export interface ShiftType {
  id: string;
  team: string;
  teamId: string;
  name: string;
  start: string;
  end: string;
  pause: number;
  multi: boolean;
  color: string;
  /** Wochentage, an denen der Dienst eingetragen werden kann (0 = Mo … 6 = So); fehlt = alle */
  days?: number[];
}

export interface StandbyGroup {
  id: string;
  name: string;
}

export interface StandbyTime {
  id: string;
  name: string;
  type: 'fix' | 'variabel';
  start: string;
  end: string;
  color: string;
  /** 0 = Mo … 6 = So; undefined = alle Tage */
  days?: number[];
  /** false = an Feiertagen (Mo–Fr) nicht möglich */
  hol?: boolean;
  /** undefined = alle Teams */
  teamIds?: string[];
  groupId?: string;
  /** Für welchen Service die Bereitschaft gilt */
  service?: string;
}

export type EntryKind = 'Dienstplan' | 'Bereitschaft' | 'Arbeitsort' | 'Notiz';

export interface Entry {
  id: string;
  kind: EntryKind;
  isAbsence?: boolean;
  team: string;
  teamId?: string;
  employee: string;
  empId?: string;
  date: string;
  shift: string;
  start: string;
  end: string;
  color?: string;
  note?: string;
  groupId?: string;
  groupName?: string;
  author?: string;
  /** Urlaub zur Freigabe: 'pending' = wartet auf Bestätigung, 'approved' = bestätigt */
  approval?: 'pending' | 'approved';
  /** Nachricht der Teamleitung bei der Freigabe */
  approvalNote?: string;
}

export interface TeamNote {
  id: string;
  team: string;
  date: string;
  text: string;
  author: string;
  created: string;
}

export type SwapStatus = 'offen' | 'angenommen' | 'abgelehnt' | 'zurückgezogen' | 'ungültig';
export interface SwapSnap {
  id: string;
  date: string;
  shift: string;
  start: string;
  end: string;
  team: string;
}
export interface SwapRequest {
  id: string;
  status: SwapStatus;
  from: string;
  fromId: string;
  to: string;
  toId: string;
  give: SwapSnap[];
  take: SwapSnap[];
  note: string;
  createdAt: number;
  decidedAt: number;
}

/** Bestätigung beim Teamleiter: gesperrten Bürotag (weniger als 24 Std. vor Dienstbeginn) ändern */
export type WorkplaceRequestTarget = 'Homeoffice' | 'Entfernen';
export interface WorkplaceRequest {
  id: string;
  status: SwapStatus;
  employee: string;
  employeeId: string;
  dates: string[];
  target: WorkplaceRequestTarget;
  reason: string;
  /** an wen die Anfrage ging (Teamleiter bzw. bei Abwesenheit Stellvertretung + Abteilungsleitung) */
  approverIds: string[];
  decidedBy: string;
  createdAt: number;
  decidedAt: number;
}

export interface AppNotification {
  id: string;
  recipientId: string;
  recipientRole: string;
  title: string;
  message: string;
  createdAt: number;
  read: boolean;
  targetPage: string;
  targetDate?: string;
  swapId?: string;
  /** Anfrage zur Änderung eines gesperrten Bürotags */
  requestId?: string;
  assignmentId?: string;
}

export interface AuditEntry {
  id: string;
  ts: number;
  user: string;
  role: string;
  action: string;
  area: string;
  detail: string;
  title: string;
  object: string;
  before: string;
  after: string;
}


import { DEFAULT_EXTERNAL_NOTIFY, type ExternalNotifyPrefs, type IntegrationSettings } from './notifications';

export type DateFormat = 'dmy' | 'iso' | 'mdy' | 'long';
export type Lang = 'de' | 'en';
export type ThemeMode = 'light' | 'dark' | 'system';
export type Accent = 'turquoise' | 'navy';

export interface DashLayout {
  hidden?: string[];
  known?: string[];
  pos?: Record<string, Record<string, { x: number; k: number }>>;
}

export interface UserPrefs {
  theme: ThemeMode;
  accent: Accent;
  fontScale: 'small' | 'normal' | 'large' | 'xl';
  lang: Lang;
  dateFormat: DateFormat;
  dutyDays: 5 | 6 | 7;
  standbyDays: 5 | 6 | 7;
  expandedMonthView: boolean;
  defaults: { Dienstplan: string; Bereitschaft: string };
  notify: { own: boolean; team: boolean; absence: boolean };
  /** Erinnerung vor der eigenen Bereitschaft: Stunden vorher (0 = aus) */
  reminderHours: 0 | 1 | 3 | 12 | 24;
  /** Benachrichtigungen per E-Mail / Microsoft Teams (aktiv, sobald Entra ID angebunden ist) */
  notifyExternal: ExternalNotifyPrefs;
  favorites: string[];
  memberOrder: Record<string, string[]>;
  dashLayout: Record<string, DashLayout>;
  sidebarCollapsed: boolean;
  /** Seitenleiste ganz ausgeblendet (am PC) */
  sidebarHidden: boolean;
  /** Ausgeblendete Seitenleiste erscheint, wenn die Maus den linken Bildschirmrand erreicht */
  sidebarEdge: boolean;
  /** Größe von Zeilen und Spalten im Dienstplan */
  calSize: 'normal' | 'large' | 'xl';
  /** Fokusmodus beim Öffnen der App automatisch einschalten */
  focusDefault: boolean;
  /** Monatsansicht im Dienstplan: Kalender (Wochen untereinander) oder Team (Mitarbeiter × Tage des Monats) */
  monthLayout: 'calendar' | 'team';
  seenVersion: string;
  /** Einführungs-Tour gesehen */
  tourDone: boolean;
}

export const DEFAULT_PREFS: UserPrefs = {
  theme: 'light',
  accent: 'turquoise',
  fontScale: 'normal',
  lang: 'de',
  dateFormat: 'dmy',
  dutyDays: 6,
  standbyDays: 7,
  expandedMonthView: false,
  defaults: { Dienstplan: 'Woche', Bereitschaft: 'Monat' },
  notify: { own: true, team: true, absence: true },
  reminderHours: 12,
  notifyExternal: DEFAULT_EXTERNAL_NOTIFY,
  favorites: [],
  memberOrder: {},
  dashLayout: {},
  sidebarCollapsed: false,
  sidebarHidden: false,
  sidebarEdge: true,
  calSize: 'normal',
  focusDefault: false,
  monthLayout: 'calendar',
  seenVersion: '',
  tourDone: false,
};

/** Wochenvorlage: Musterwoche eines Teams (Dienste oder Bereitschaften), auf beliebige Wochen anwendbar */
export interface WeekTemplateItem {
  /** Wochentag: 0 = Montag … 6 = Sonntag */
  d: number;
  employeeId: string;
  shift: string;
  start: string;
  end: string;
  color: string;
  groupId?: string;
  groupName?: string;
}
export interface WeekTemplate {
  id: string;
  name: string;
  area: 'Dienstplan' | 'Bereitschaft';
  teamId: string;
  items: WeekTemplateItem[];
  by: string;
  at: number;
}

export interface AppSettings {
  /** Funktionen an/aus (siehe lib/features.ts); fehlt ein Eintrag, ist die Funktion an */
  features: { rotationDuty?: boolean; rotationStandby?: boolean; templates?: boolean; swap?: boolean; notes?: boolean; onCallNow?: boolean; standbyReminder?: boolean; birthdays?: boolean; undoHistory?: boolean; tour?: boolean };
  cockpitLink: { url?: string; by?: string; at?: number };
  /** Anbindung an Microsoft Entra ID / Microsoft 365 (für Mail- und Teams-Benachrichtigungen) */
  integrations?: Partial<IntegrationSettings>;
  /** Wochenvorlagen (Musterwochen) */
  weekTemplates?: WeekTemplate[];
  /** Homeoffice-Modell je Mitarbeiter-ID: „gross“ oder „klein“ */
  hoModels?: Record<string, 'gross' | 'klein'>;
  /** Dashboard-Banner (Admin) */
  banner?: import('./banner').BannerSettings;
  /** Teamleitung: eigene Banner-Themen (zum Bearbeiten, auch ausgeblendete) */
  bannerOwn?: import('./banner').BannerSlide[];
}

export interface CurrentUser {
  id: string;
  name: string;
  role: string;
}

/** Gesamter Datenstand, den der Server für die angemeldete Person lädt. */
export interface AppData {
  staff: Person[];
  teams: Team[];
  departments: Department[];
  roles: string[];
  permissions: Record<string, RolePermissions>;
  shiftTypes: ShiftType[];
  standbyGroups: StandbyGroup[];
  standbyTimes: StandbyTime[];
  entries: Entry[];
  teamNotes: TeamNote[];
  swaps: SwapRequest[];
  workplaceRequests: WorkplaceRequest[];
  notifications: AppNotification[];
  auditLog: AuditEntry[];
  settings: AppSettings;
}

/** Kontext für alle Berechtigungs- und Fachfunktionen */
export interface Ctx {
  data: AppData;
  user: CurrentUser;
}
