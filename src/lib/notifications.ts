/* Externe Benachrichtigungen (E-Mail / Microsoft Teams) – Vorbereitung für die Anbindung an Microsoft Entra ID.
   Persönliche Auswahl liegt in den Benutzer-Einstellungen (UserPrefs.notifyExternal),
   der Versand selbst passiert serverseitig in src/server/notify.ts. */

export type NotifyChannel = 'mail' | 'teams';
export type NotifyEvent = 'newEntry' | 'changedEntry' | 'swap' | 'teamEntry' | 'absence' | 'standbyReminder';

export const NOTIFY_CHANNELS: { id: NotifyChannel; label: string; icon: string }[] = [
  { id: 'mail', label: 'E-Mail', icon: 'mail' },
  { id: 'teams', label: 'Teams', icon: 'chat' },
];

export const NOTIFY_EVENTS: { id: NotifyEvent; title: string; sub: string; lead?: boolean }[] = [
  { id: 'newEntry', title: 'Neue Dienste & Bereitschaften', sub: 'Wenn du für einen Dienst oder eine Bereitschaft eingeteilt wirst' },
  { id: 'changedEntry', title: 'Dienständerungen', sub: 'Wenn einer deiner Dienste verschoben, getauscht oder gelöscht wird' },
  { id: 'standbyReminder', title: 'Erinnerung vor Bereitschaft', sub: 'Kurz vor Beginn deiner eigenen Bereitschaft – wann genau, stellst du oben ein' },
  { id: 'swap', title: 'Tauschanfragen', sub: 'Neue Anfragen an dich sowie Zu- und Absagen zu deinen Anfragen' },
  { id: 'teamEntry', title: 'Neue Dienste in meinen Teams', sub: 'Nur für Teamleiter und Stellvertretungen', lead: true },
  { id: 'absence', title: 'Abwesenheiten in meinen Teams', sub: 'Urlaub, Krankenstand & Co. · nur für Teamleiter und Stellvertretungen', lead: true },
];

export interface ExternalNotifyPrefs {
  /** Kanal grundsätzlich an/aus */
  mail: boolean;
  teams: boolean;
  /** Auswahl je Ereignis und Kanal */
  events: Record<NotifyEvent, Record<NotifyChannel, boolean>>;
}

export const DEFAULT_EXTERNAL_NOTIFY: ExternalNotifyPrefs = {
  mail: true,
  teams: true,
  events: {
    newEntry: { mail: true, teams: true },
    changedEntry: { mail: true, teams: true },
    standbyReminder: { mail: false, teams: true },
    swap: { mail: true, teams: true },
    teamEntry: { mail: false, teams: true },
    absence: { mail: false, teams: false },
  },
};

/** Gespeicherte (evtl. unvollständige/ältere) Auswahl mit den Standardwerten ergänzen */
export function normalizeExternalNotify(raw?: Partial<ExternalNotifyPrefs> | null): ExternalNotifyPrefs {
  const r = raw && typeof raw === 'object' ? raw : {};
  const events = {} as ExternalNotifyPrefs['events'];
  for (const e of NOTIFY_EVENTS) {
    const saved = (r.events as Partial<ExternalNotifyPrefs['events']> | undefined)?.[e.id];
    events[e.id] = { ...DEFAULT_EXTERNAL_NOTIFY.events[e.id], ...(saved && typeof saved === 'object' ? saved : {}) };
  }
  return {
    mail: typeof r.mail === 'boolean' ? r.mail : DEFAULT_EXTERNAL_NOTIFY.mail,
    teams: typeof r.teams === 'boolean' ? r.teams : DEFAULT_EXTERNAL_NOTIFY.teams,
    events,
  };
}

/** Möchte der Benutzer dieses Ereignis über diesen Kanal erhalten? */
export const wantsExternal = (p: ExternalNotifyPrefs, event: NotifyEvent, channel: NotifyChannel) => !!p[channel] && !!p.events[event]?.[channel];

/* ---------- Anbindung an Microsoft 365 / Azure (global, nur Admin) ----------
   Gespeichert in AppSetting "integrations". Enthält KEINE Geheimnisse – das Client-Secret liegt
   verschlüsselt in AppSetting "azureSecret" bzw. in der Umgebungsvariable AZURE_CLIENT_SECRET. */
export interface AzureSyncResult {
  at: number;
  by: string;
  created: number;
  updated: number;
  deactivated: number;
  skipped: number;
  error?: string;
}

export interface IntegrationSettings {
  /** true, sobald die Azure-App eingetragen und die Verbindung erfolgreich getestet wurde */
  connected: boolean;
  /** Verzeichnis-ID (Mandant) */
  tenantId?: string;
  /** Anwendungs-ID (Client-ID) der App-Registrierung */
  clientId?: string;
  /** Letzte 4 Zeichen des gespeicherten Client-Secrets (nur zur Anzeige) */
  secretHint?: string;
  /** Ablaufdatum des Secrets (ISO, optional – nur zur Erinnerung) */
  secretExpires?: string;
  /** Name der Organisation laut Microsoft (nach erfolgreichem Test) */
  orgName?: string;
  /** Beim letzten Test erteilte Anwendungsberechtigungen */
  grantedRoles?: string[];
  testedAt?: number;
  /** Anmeldung mit dem Microsoft-Konto */
  login: { enabled: boolean };
  /** Mitarbeiterdaten aus Entra ID übernehmen */
  sync: {
    enabled: boolean;
    /** Nur Mitglieder dieser Gruppe (leer = alle aktiven Benutzer des Mandanten) */
    groupId?: string;
    groupName?: string;
    createMissing: boolean;
    deactivateMissing: boolean;
    names: boolean;
    phones: boolean;
    photos: boolean;
    /** einmal täglich automatisch abgleichen */
    auto: boolean;
    last?: AzureSyncResult;
  };
  mail: { enabled: boolean; sender?: string };
  teams: { enabled: boolean };
  /** Teams-Status (Verfügbar, Beschäftigt …) in Kontakten anzeigen */
  presence: { enabled: boolean };
}

export const DEFAULT_INTEGRATIONS: IntegrationSettings = {
  connected: false,
  login: { enabled: false },
  sync: { enabled: false, createMissing: true, deactivateMissing: false, names: true, phones: true, photos: true, auto: false },
  mail: { enabled: false },
  teams: { enabled: false },
  presence: { enabled: false },
};

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

export function normalizeIntegrations(raw?: Partial<IntegrationSettings> | null): IntegrationSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<IntegrationSettings>;
  const d = DEFAULT_INTEGRATIONS;
  return {
    connected: r.connected === true,
    tenantId: str(r.tenantId),
    clientId: str(r.clientId),
    secretHint: str(r.secretHint),
    secretExpires: str(r.secretExpires),
    orgName: str(r.orgName),
    grantedRoles: Array.isArray(r.grantedRoles) ? r.grantedRoles.filter((x) => typeof x === 'string') : undefined,
    testedAt: typeof r.testedAt === 'number' ? r.testedAt : undefined,
    login: { ...d.login, ...(r.login || {}) },
    sync: { ...d.sync, ...(r.sync || {}) },
    mail: { ...d.mail, ...(r.mail || {}) },
    teams: { ...d.teams, ...(r.teams || {}) },
    presence: { ...d.presence, ...(r.presence || {}) },
  };
}

/** Ist der Kanal technisch verfügbar (Anbindung steht und Kanal ist vom Admin freigeschaltet)? */
export const channelLive = (i: IntegrationSettings, ch: NotifyChannel) => i.connected && i[ch].enabled;

/* ---------- Benötigte Berechtigungen in der App-Registrierung (Microsoft Graph, Typ „Anwendung“) ---------- */
export type M365Feature = 'sync' | 'group' | 'mail' | 'teams' | 'teamsInstall' | 'presence';
export const M365_PERMISSIONS: { feature: M365Feature; perm: string; alt?: string[]; label: string; why: string; optional?: boolean }[] = [
  { feature: 'sync', perm: 'User.Read.All', alt: ['Directory.Read.All', 'User.ReadWrite.All'], label: 'Mitarbeiterdaten', why: 'Namen, E-Mail, Telefonnummern und Profilbilder aus Entra ID lesen' },
  { feature: 'group', perm: 'GroupMember.Read.All', alt: ['Group.Read.All', 'Directory.Read.All'], label: 'Gruppe', why: 'Nur Mitglieder einer bestimmten Gruppe übernehmen', optional: true },
  { feature: 'mail', perm: 'Mail.Send', label: 'E-Mail-Versand', why: 'Benachrichtigungen aus dem Absender-Postfach verschicken' },
  { feature: 'teams', perm: 'TeamsActivity.Send', label: 'Teams-Benachrichtigungen', why: 'Mitteilungen im Teams-Aktivitätsfeed der Mitarbeiter' },
  { feature: 'teamsInstall', perm: 'TeamsAppInstallation.ReadWriteSelfForUser.All', label: 'Teams-App verteilen', why: 'Die DienstPlan-App für Mitarbeiter in Teams automatisch hinzufügen', optional: true },
  { feature: 'presence', perm: 'Presence.Read.All', label: 'Teams-Status', why: 'Verfügbar, Beschäftigt, Abwesend … in den Kontakten anzeigen' },
];

/** Ist die Berechtigung (oder eine gleichwertige, umfassendere) erteilt? */
export const hasM365Perm = (roles: string[] | undefined, feature: M365Feature) => {
  const p = M365_PERMISSIONS.find((x) => x.feature === feature);
  return !!p && !!roles && [p.perm, ...(p.alt || [])].some((r) => roles.includes(r));
};

/* ---------- Teams-Status ---------- */
export type PresenceAvailability = 'Available' | 'AvailableIdle' | 'Away' | 'BeRightBack' | 'Busy' | 'BusyIdle' | 'DoNotDisturb' | 'Offline' | 'PresenceUnknown';
export interface PresenceInfo {
  availability: string;
  activity: string;
}
export const PRESENCE_LABEL: Record<string, { label: string; tone: 'green' | 'red' | 'amber' | 'gray' | 'dnd' }> = {
  Available: { label: 'Verfügbar', tone: 'green' },
  AvailableIdle: { label: 'Verfügbar', tone: 'green' },
  Busy: { label: 'Beschäftigt', tone: 'red' },
  BusyIdle: { label: 'Beschäftigt', tone: 'red' },
  DoNotDisturb: { label: 'Nicht stören', tone: 'dnd' },
  Away: { label: 'Abwesend', tone: 'amber' },
  BeRightBack: { label: 'Gleich zurück', tone: 'amber' },
  Offline: { label: 'Offline', tone: 'gray' },
  PresenceUnknown: { label: 'Unbekannt', tone: 'gray' },
};
export const ACTIVITY_LABEL: Record<string, string> = {
  InACall: 'im Anruf',
  InAConferenceCall: 'in einer Telefonkonferenz',
  InAMeeting: 'in einer Besprechung',
  Presenting: 'präsentiert',
  OutOfOffice: 'außer Haus',
  OffWork: 'Feierabend',
  UrgentInterruptionsOnly: 'nur dringende Unterbrechungen',
};
