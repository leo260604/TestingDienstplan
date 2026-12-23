/* Funktionen, die ein Admin unter Einstellungen → Funktionen für alle ein- oder ausschalten kann.
   Standard: alles an. Gespeichert in AppSetting „features“ als { key: boolean }. */
import type { AppSettings } from './types';

export const FEATURES = [
  { key: 'rotationDuty', group: 'Planung', icon: 'refresh', title: 'Rotation automatisch planen (Dienstplan)', sub: 'Button „Rotation automatisch planen“ oben im Dienstplan.' },
  { key: 'rotationStandby', group: 'Planung', icon: 'refresh', title: 'Rotation automatisch planen (Bereitschaft)', sub: 'Button „Rotation automatisch planen“ oben in der Bereitschaft.' },
  { key: 'templates', group: 'Planung', icon: 'copy', title: 'Wochenvorlagen', sub: 'Musterwochen speichern und auf andere Wochen anwenden (Menü „Aktionen“).' },
  { key: 'swap', group: 'Planung', icon: 'refresh', title: 'Diensttausch', sub: 'Mitarbeitende können Tauschanfragen stellen. Zusätzlich gilt weiterhin die Einstellung je Team.' },
  { key: 'notes', group: 'Planung', icon: 'chat', title: 'Notizen im Dienstplan', sub: 'Eigene Notizen und Teamnotizen an Tagen und Diensten.' },
  { key: 'onCallNow', group: 'Bereitschaft', icon: 'phone', title: 'Seite „Jetzt erreichbar“', sub: 'Eigene Seite mit allen, die gerade Bereitschaft haben – auch per Doppelklick auf eine Bereitschaft.' },
  { key: 'standbyReminder', group: 'Bereitschaft', icon: 'bell', title: 'Erinnerung vor der Bereitschaft', sub: 'Automatische Erinnerung vor Beginn der eigenen Bereitschaft (Glocke, Push, E-Mail/Teams).' },
  { key: 'birthdays', group: 'Oberfläche', icon: 'star', title: 'Geburtstage', sub: 'Eigenen Geburtstag eintragen; Anzeige im Kalender für Kolleg:innen der eigenen Teams.' },
  { key: 'undoHistory', group: 'Oberfläche', icon: 'undo', title: 'Verlauf (Rückgängig / Wiederherstellen)', sub: 'Symbol oben rechts mit den letzten Änderungen. Strg Z funktioniert weiterhin.' },
  { key: 'tour', group: 'Oberfläche', icon: 'spark', title: 'Einführungs-Tour', sub: 'Pflicht-Tour beim ersten Einstieg: jede Person klickt sich einmal durch die wichtigsten Stellen.' },
] as const;

export type FeatureKey = (typeof FEATURES)[number]['key'];
export const FEATURE_KEYS = FEATURES.map((x) => x.key) as readonly FeatureKey[];

/** Ist die Funktion eingeschaltet? (fehlt der Eintrag, gilt: an) */
export const featureOn = (settings: Pick<AppSettings, 'features'> | undefined, key: FeatureKey) => (settings?.features as Record<string, boolean | undefined> | undefined)?.[key] !== false;
