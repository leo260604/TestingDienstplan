/* Neuigkeiten (Änderungen je Version) – erscheinen über den Knopf in der Kopfzeile */
export type ChangeItem = ['neu' | 'verbessert', string, string, string];
export interface Release {
  v: string;
  date: string;
  title: string;
  items: ChangeItem[];
}

export const CHANGELOG: Release[] = [
  {
    v: '2026.12.11',
    date: '11.12.2026',
    title: 'Homeoffice-Modelle',
    items: [
      ['neu', 'Einstellungen', 'Großes und kleines Homeoffice-Modell', 'Admins, Abteilungs- und Teamleitungen legen unter Administration → Team → Reiter „Homeoffice“ fest, wer welches Modell hat.'],
      ['neu', 'Kalender', 'Kontingent im Blick', 'Beim Eintragen von Büro/Homeoffice siehst du, wie viele Homeoffice- und Bürotage du im Monat hast und wie viele erlaubt bzw. nötig sind.'],
      ['verbessert', 'Oberfläche', 'Fokusmodus überall', 'Fokusmodus gibt es jetzt auf jeder Seite (Taste F oder Knopf oben rechts) – er bleibt beim Seitenwechsel aktiv und lässt sich unter Einstellungen → Darstellung als Standard festlegen.'],
      ['neu', 'Kalender', 'Ziehen: Arbeitsort oder Dienst', 'Wer den Dienstplan bearbeiten darf, wählt im Fenster nach dem Ziehen über mehrere Tage oben zwischen „Büro / Homeoffice“ und „Dienst“.'],
    ],
  },
  {
    v: '2026.12.09',
    date: '09.12.2026',
    title: 'Schneller planen, mehr Platz, klarere Farben',
    items: [
      ['neu', 'Kalender', 'Kopieren & Einfügen', 'Rechtsklick auf einen Dienst → „Dienst kopieren“, Rechtsklick auf einen Tag → „Dienst einfügen“ oder „Dienst ganze Woche einfügen“. Mit Strg C / Strg V geht es auch per Tastatur.'],
      ['neu', 'Kalender', 'Ganze Wochen kopieren', 'Rechtsklick → „Ganze Woche kopieren“ (Strg ⇧ C) und in einer anderen Woche einfügen.'],
      ['neu', 'Kalender', 'Duplizieren', 'Strg D legt den Dienst auf den nächsten Arbeitstag; „Für restliche Woche wiederholen“ füllt die Woche auf.'],
      ['verbessert', 'Kalender', 'Weniger Rückfragen', 'Löschen ohne Bestätigung – Strg Z macht es rückgängig. Neue Dienste starten mit dem zuletzt gewählten Dienst des Teams.'],
      ['neu', 'Oberfläche', 'Alles in der Seitenleiste', 'Profil, Benachrichtigungen, Hilfe, Suche und Hell/Dunkel sind jetzt links in der Seitenleiste.'],
      ['neu', 'Oberfläche', 'Seitenleiste ausblenden', 'Mit Strg B ausblenden – sie erscheint, sobald die Maus den linken Rand erreicht.'],
      ['neu', 'Kalender', 'Fokusmodus', 'Taste F: nur noch der Plan, ohne Kopf- und Seitenleiste.'],
      ['verbessert', 'Kalender', 'Mehr Platz', 'Kompakte Kopfzeile ohne eigene Zeile für die Überschrift; Zeilen und Spalten wahlweise groß oder sehr groß.'],
      ['verbessert', 'Kalender', 'Farben & Kürzel', 'Jeder Diensttyp hat eine eigene, gut unterscheidbare Farbe und ein farbiges Kürzel (z. B. FD, TD, SD). In der Team-Ansicht sind ganze Dienstblöcke farbig hinterlegt.'],
      ['verbessert', 'Kalender', 'Wochenenden & Kalenderwochen', 'Wochenenden sind farblich abgesetzt, im Monat steht vorne die Kalenderwoche.'],
      ['verbessert', 'Notizen', 'Notizen auf einen Blick', 'Team- und eigene Notizen stehen an einem festen Platz oben im Tag – mit sichtbarem Text, ohne zusätzliche Klicks.'],
    ],
  },
  {
    v: '2026.12.04',
    date: '04.12.2026',
    title: 'Anbindung an Microsoft 365 / Azure',
    items: [
      ['neu', 'Einstellungen', 'Microsoft 365 einrichten', 'Admins verbinden DienstPlan mit einer Azure-App-Registrierung – mit Verbindungstest und Übersicht der erteilten Berechtigungen.'],
      ['neu', 'Anmeldung', 'Mit Microsoft anmelden', 'Anmeldung mit dem Firmenkonto, direkt in den Einstellungen einschaltbar.'],
      ['neu', 'Kontakte', 'Mitarbeiterdaten aus Entra ID', 'Namen, E-Mail, Teams-Telefonnummer und Profilbild abgleichen, neue Personen anlegen – mit Vorschau und optional täglich automatisch.'],
      ['neu', 'Benachrichtigungen', 'E-Mail und Teams', 'Benachrichtigungen per E-Mail über Microsoft 365 und im Teams-Aktivitätsfeed.'],
      ['neu', 'Kontakte', 'Teams-Status', 'Verfügbar, Beschäftigt, Abwesend … direkt bei den Kontakten.'],
    ],
  },
  {
    v: '2026.11.19',
    date: '19.11.2026',
    title: 'Rotation: Dienste je Person',
    items: [
      ['neu', 'Dienstplan', 'Dienste je Person in der Rotation', 'Teamleitungen legen je Person fest, welche Dienste sie bekommt – „Rotation automatisch planen“ teilt nur diese zu.'],
      ['neu', 'Bereitschaft', 'Wer macht Bereitschaft?', 'Je Team festlegen, wer bei der Bereitschafts-Rotation eingeteilt wird.'],
    ],
  },
  {
    v: '2026.11.18.2',
    date: '18.11.2026',
    title: 'Mindestbesetzung, Wochenvorlagen, App & Push',
    items: [
      ['neu', 'Team', 'Mindestbesetzung', 'Pro Team und Wochentag festlegen – Dienstplan und Dashboard warnen bei Unterbesetzung.'],
      ['neu', 'Dienstplan', 'Wochenvorlagen', 'Musterwoche speichern und mit einem Klick auf beliebige Wochen anwenden.'],
      ['neu', 'Oberfläche', 'Als App installieren', 'DienstPlan lässt sich am Handy und PC installieren und zeigt deinen Plan auch offline.'],
      ['neu', 'Benachrichtigungen', 'Push am Handy', 'Neue Einteilungen, Änderungen und Tauschanfragen als Mitteilung – auch wenn die App geschlossen ist.'],
    ],
  },
  {
    v: '2026.11.18',
    date: '18.11.2026',
    title: 'Neue technische Basis: Server, Datenbank & Anmeldung',
    items: [
      ['neu', 'Oberfläche', 'Next.js & React', 'Die App läuft jetzt als Webanwendung mit Server statt nur im Browser.'],
      ['neu', 'Anmeldung', 'Echte Anmeldung', 'Microsoft-Konto (Entra ID), E-Mail & Passwort oder Demo-Anmeldung.'],
      ['neu', 'Einstellungen', 'Daten in der Datenbank', 'Alle Daten liegen zentral – für alle Geräte und Personen gleich.'],
      ['verbessert', 'Team', 'Rechte am Server geprüft', 'Jede Änderung wird serverseitig auf Berechtigung geprüft und protokolliert.'],
    ],
  },
];
export const APP_VERSION = CHANGELOG[0].v;
