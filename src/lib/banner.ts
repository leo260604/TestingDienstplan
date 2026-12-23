/* Dashboard-Banner: Typen, Themen und Auswahl der sichtbaren Folien */

export type BannerTheme = 'feiertag' | 'geburtstag' | 'urlaub' | 'info' | 'event' | 'personal' | 'system';

export interface BannerSlide {
  id: string;
  theme: BannerTheme;
  /** Kleines Etikett über dem Titel, z. B. „Wichtige Info“ */
  badge: string;
  title: string;
  text: string;
  /** Datum für die Kalender-Kachel (nur Feiertag/Event) */
  date?: string;
  /** Button: Beschriftung und Ziel (interne Seite wie /dienstplan oder https://…) */
  cta?: string;
  link?: string;
  /** Sichtbar von/bis (inklusive). Leer = immer */
  from?: string;
  to?: string;
  /** Team-IDs, die die Folie sehen. Leer = alle */
  teams?: string[];
  active: boolean;
  /** Von einer Teamleitung angelegt (Mitarbeiter-ID) – leer = vom Admin */
  owner?: string;
}

export interface BannerSettings {
  enabled: boolean;
  autoplay: boolean;
  /** Sekunden pro Folie */
  interval: number;
  slides: BannerSlide[];
}

export const BANNER_DEFAULT: BannerSettings = { enabled: true, autoplay: true, interval: 8, slides: [] };

export const BANNER_THEMES: Record<BannerTheme, { label: string; badge: string; icon: string; preset: { title: string; text: string; cta?: string; link?: string } }> = {
  feiertag: { label: 'Feiertag & Sonderplan', badge: 'Feiertag', icon: 'cal', preset: { title: 'Feiertag: Sa, 26.12. – Stefanitag', text: 'Geänderte Dienstzeiten beachten · Bereitschaft laut Sonderplan', cta: 'Zum Dienstplan', link: '/dienstplan' } },
  geburtstag: { label: 'Geburtstag & Jubiläum', badge: 'Geburtstag', icon: 'star', preset: { title: 'Alles Gute, Julia!', text: 'Unser Teammitglied Julia Lang hat heute Geburtstag.' } },
  urlaub: { label: 'Urlaub & Abwesenheiten', badge: 'Team-Info', icon: 'plane', preset: { title: 'Viele Abwesenheiten von 23.12. bis 06.01.', text: 'Bitte Diensttausch rechtzeitig planen.', cta: 'Dienstplan ansehen', link: '/dienstplan' } },
  info: { label: 'Wichtige Ankündigung', badge: 'Wichtige Info', icon: 'alert', preset: { title: 'Neue Richtlinie ab 1. Jänner', text: 'Bitte die geänderten Übergaberegeln im Team besprechen.' } },
  event: { label: 'Team-Event & Schulung', badge: 'Team-Event', icon: 'users', preset: { title: 'Team-Meeting: Di, 29.12. · 15:00', text: 'Kurzbriefing & Dienstplan-Update · Online (Teams)' } },
  personal: { label: 'Offene Dienste', badge: 'Offene Dienste', icon: 'cal', preset: { title: '3 offene Dienste in KW 53', text: 'Bitte meldet euch, wenn ihr übernehmen könnt.', cta: 'Dienste anzeigen', link: '/dienstplan' } },
  system: { label: 'System & App-Info', badge: 'System', icon: 'gear', preset: { title: 'Wartung: So, 28.12. · 02:00–04:00', text: 'In diesem Zeitraum ist DienstPlan Pro kurz nicht erreichbar.' } },
};

export const BANNER_THEME_KEYS = Object.keys(BANNER_THEMES) as BannerTheme[];

/** Teamleitungen dürfen nur diese Themen für ihre eigenen Teams anlegen */
export const LEAD_BANNER_THEMES: BannerTheme[] = ['geburtstag', 'info'];

/** Interne Ziele für den Button */
export const BANNER_LINKS: [string, string][] = [
  ['', 'Kein Button'],
  ['/dienstplan', 'Dienstplan'],
  ['/bereitschaft', 'Bereitschaft'],
  ['/erreichbar', 'Jetzt erreichbar'],
  ['/kontakte', 'Kontakte'],
  ['/berichte', 'Berichte / Export'],
  ['/hilfe', 'Hilfe'],
  ['url', 'Eigene Adresse (https://…)'],
];

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Ungültige Werte entfernen – für gespeicherte Daten und für Eingaben */
export function normalizeBanner(v: unknown): BannerSettings {
  const o = (v && typeof v === 'object' ? v : {}) as Partial<BannerSettings>;
  const slides = Array.isArray(o.slides) ? o.slides : [];
  return {
    enabled: o.enabled !== false,
    autoplay: o.autoplay !== false,
    interval: [5, 8, 12, 20].includes(Number(o.interval)) ? Number(o.interval) : 8,
    slides: slides.slice(0, 20).map((raw, i) => {
      const s = (raw || {}) as Partial<BannerSlide>;
      const theme = (BANNER_THEME_KEYS as string[]).includes(String(s.theme)) ? (s.theme as BannerTheme) : 'info';
      const link = str(s.link, 300);
      return {
        id: str(s.id, 40) || `b${Date.now().toString(36)}${i}`,
        theme,
        badge: str(s.badge, 30),
        title: str(s.title, 90),
        text: str(s.text, 180),
        date: ISO.test(String(s.date || '')) ? String(s.date) : '',
        cta: str(s.cta, 30),
        link: link.startsWith('/') || /^https:\/\//i.test(link) ? link : '',
        from: ISO.test(String(s.from || '')) ? String(s.from) : '',
        to: ISO.test(String(s.to || '')) ? String(s.to) : '',
        teams: Array.isArray(s.teams) ? s.teams.map((t) => String(t)).slice(0, 100) : [],
        active: s.active !== false,
        owner: str(s.owner, 40) || undefined,
      };
    }),
  };
}

export type SlideStatus = 'aktiv' | 'geplant' | 'abgelaufen' | 'aus';

export function slideStatus(s: BannerSlide, today: string): SlideStatus {
  if (!s.active) return 'aus';
  if (s.from && today < s.from) return 'geplant';
  if (s.to && today > s.to) return 'abgelaufen';
  return 'aktiv';
}

/** Folien, die eine Person heute sieht */
export function visibleSlides(b: BannerSettings, today: string, myTeamIds: string[]): BannerSlide[] {
  if (!b.enabled) return [];
  return b.slides.filter((s) => slideStatus(s, today) === 'aktiv' && s.title && (!s.teams?.length || s.teams.some((t) => myTeamIds.includes(t))));
}
