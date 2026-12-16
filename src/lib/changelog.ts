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
    v: '2026.12.15',
    date: '15.12.2026',
    title: 'Dienstplan am Handy neu gestaltet',
    items: [
      ['neu', 'Kalender', 'Tage mit Strg auswählen', 'Solange Strg (Mac: ctrl oder ⌘) gedrückt ist, verschwinden die „+“-Felder. Mit Strg + Klick markierst du einzelne Tage einer Person – auch nicht aufeinanderfolgende (nochmals klicken hebt die Markierung auf). Beim Loslassen von Strg öffnet sich das Fenster für Büro/Homeoffice oder Dienst, eingetragen wird nur an den markierten Tagen. Esc bricht ab. Außerdem sitzt Homeoffice/Büro ohne Dienst in der Team-Monatsansicht jetzt genau mittig.'],
      ['verbessert', 'Kalender', 'Team-Ansichten passen sich der Höhe an', 'Der Kalender in der Team-Ansicht und der Team-Monatsansicht ist nur noch so hoch wie die Personen der Gruppe – keine leere Fläche mehr darunter.'],
      ['verbessert', 'Kalender', 'Team-Ansicht: Heute bündig, Notiz und ⋯ nebeneinander', 'Die Markierung des aktuellen Tages in der Team-Monatsansicht läuft durchgehend ohne Versatz und ohne Unterbrechungen zwischen den Zeilen. Beim Darüberfahren über einen Dienst rückt das Notiz-Symbol neben „⋯“, statt darunter zu liegen.'],
      ['verbessert', 'Oberfläche', 'Fokusmodus oben in der Werkzeugleiste', 'Der Knopf für den Fokusmodus sitzt jetzt oben rechts neben Suche, Benachrichtigungen und Co. statt beim Dienstplan. Er ist beschriftet („Fokus“ / „Fokus beenden“), steht auf jeder Seite an derselben Stelle, und die obere Leiste bleibt auch im Fokusmodus sichtbar. Die Einstellung „Fokusmodus als Standard“ bleibt unter Einstellungen.'],
      ['verbessert', 'Kalender', 'Wochenansicht passt sich der Höhe an', 'Die Wochenansicht ist am PC nur noch so hoch wie die eingetragenen Dienste – keine leere Fläche mehr darunter. Bei sehr vielen Einträgen bleibt „+ x weitere“ wie bisher.'],
      ['verbessert', 'Kalender', 'Tagesansicht mit mehr Luft zum Rand', 'Datum mit Besetzung und die Zusammenfassung rechts („Jetzt im Dienst“) haben am PC mehr Abstand zum oberen und seitlichen Rand.'],
      ['verbessert', 'Kalender', 'Heute ohne Linie im Tageskopf', 'Der aktuelle Tag ist nur noch durch den Rahmen um die Spalte und das gefüllte Datum markiert – die zusätzliche Linie unter dem Tageskopf ist weg.'],
      ['verbessert', 'Kalender', 'Keine Dienste an Wochenenden und Feiertagen im Zeitraum', 'Wird ein Dienst für mehrere Tage eingetragen (z. B. per Ziehen), bleiben Samstag, Sonntag und Feiertage frei. Ein einzelner Tag kann weiterhin gezielt eingetragen werden.'],
      ['neu', 'Kalender', 'Ziehen über mehrere Tage auch in der Team-Ansicht', 'In der Team-Ansicht (Woche und Monat) in der Zeile einer Person mit der Maus über mehrere Tage ziehen – danach Büro/Homeoffice oder einen Dienst für genau diese Person eintragen, wie in der Monatsansicht. Das Ziehen beginnt auch auf leeren Tagen (dem „+“-Feld).'],
      ['verbessert', 'Kalender', 'Reihenfolge nur noch über „Aktionen“', 'Mitarbeiter lassen sich in der Team-Ansicht nicht mehr direkt verschieben – nur noch unter Aktionen → „Reihenfolge der Mitarbeiter“. Dort zieht man die Person (am Handy am Griff ⋮⋮), eine Linie zeigt, wo sie eingefügt wird; die Pfeile sind weg.'],
      ['verbessert', 'Kalender', 'Höchstens 8 Tage pro Tauschanfrage', 'Eine Tauschanfrage umfasst jetzt höchstens 8 Tage (vorher 14).'],
      ['verbessert', 'Kalender', 'Diensttausch in drei Schritten', 'Das Fenster „Diensttausch anfragen“ führt in drei Schritten: Person per Antippen wählen (mit Hinweis „frei“ oder „hat Dienst“), Tage im Kalender antippen, optional Nachricht – rechts steht dein Tausch übersichtlich zusammengefasst.'],
      ['verbessert', 'Kalender', 'Diensttausch-Übersicht neu', 'Die Übersicht „Diensttausch“ hat Reiter „Offen“ und „Verlauf“, Karten mit „Du gibst ab“ / „Du übernimmst“ samt Kürzel, einen klaren Status und einen leeren Zustand mit „Tausch anfragen“. Das Reihenfolge-Fenster ist so hoch wie die Liste, Personen lassen sich nicht über das Listenende hinaus ziehen.'],
      ['verbessert', 'Kalender', 'Diensttausch übersichtlicher', 'Im Fenster „Diensttausch anfragen“ steht pro Tag klar „Du gibst ab“ und „Du übernimmst“ mit Kürzel und Zeit; der Kalender zeigt die echten Kürzel (FD, SD …), Hinweis und Zusammenfassung sind zusammengelegt.'],
      ['verbessert', 'Kalender', 'Schlichte Dienste in der Team-Ansicht', 'In der Team-Ansicht (Woche und Monat) stehen Dienstkürzel, Homeoffice/Büro und Notiz nur noch als Text bzw. Symbol – ohne durchsichtige Glas-Kästchen.'],
      ['verbessert', 'Oberfläche', 'Weniger Schalter', 'Die Einstellungen „Schriftgröße“ und „Zeilen- und Spaltengröße“ sowie der A-Knopf oben im Dienstplan sind entfernt – der Dienstplan nutzt immer die Größe M.'],
      ['verbessert', 'Einstellungen', 'Daten & Sicherung', 'Der Bereich „Daten & Sicherung“ ist für Mitarbeiter ausgeblendet; Leitungsrollen und Admins sehen ihn weiterhin.'],
      ['verbessert', 'Kalender', 'Umsortieren mit Vorschau', 'Beim Verschieben von Mitarbeitern in der Team-Ansicht (Woche und Monat) zeigt eine türkise Linie, wo die Person landet; die gezogene Zeile wird blass. In der Team-Woche stehen Dienstkürzel und Homeoffice/Büro nebeneinander.'],
      ['verbessert', 'Oberfläche', 'Werkzeuge oben rechts', 'Suche, Benachrichtigungen, Hilfe, Neuigkeiten, Hell/Dunkel und das Profil sitzen am PC jetzt oben rechts im Fenster statt unten in der Seitenleiste. Dienstplan und Bereitschaft haben keinen grauen Kasten mehr um Leiste und Kalender.'],
      ['neu', 'Kalender', 'Monat als Team-Ansicht', 'Unter Einstellungen → Kalender → „Monatsansicht im Dienstplan“ lässt sich der Monat wie die Team-Ansicht anzeigen: alle Mitarbeiter als Zeilen, jeder Tag des Monats als Spalte, mit Besetzung pro Tag und Wochentrennern. Alle Tage passen immer ins Fenster; der Dienst steht mittig, auf großen Bildschirmen zusätzlich das Homeoffice/Büro-Symbol.'],
      ['verbessert', 'Kalender', 'Feiertage und Heute', 'Feiertage sind wie Wochenenden hinterlegt und kräftig rot gestreift; der heutige Tag ist mit Rahmen, Hinterlegung und gefülltem Datum deutlich hervorgehoben.'],
      ['verbessert', 'Handy', 'Mehr Platz für den Plan', 'Die Leiste oben ist kompakter: Datum in einer Zeile, darunter Tag/Woche/Monat/Team mit dem Aktionen-Knopf. Kein Rahmen-in-Rahmen mehr.'],
      ['neu', 'Handy', 'Runder Knopf zum Eintragen', '„Eintrag erstellen“ sitzt als runder Plus-Knopf unten rechts – immer mit dem Daumen erreichbar.'],
      ['verbessert', 'Handy', 'Tagesansicht als Liste', 'Die Tagesansicht zeigt am Handy dieselbe übersichtliche Liste wie die Woche: Zeit, Dienst, Name und ⋯.'],
      ['verbessert', 'Handy', 'Dienst einteilen ohne Scrollen', 'Das Fenster nach dem Plus-Knopf passt ganz auf den Bildschirm: Beginn/Ende und Von/Bis stehen nebeneinander, das Datum ist kurz (z. B. „Di, 15.12.2026“).'],
      ['verbessert', 'Handy', 'Ruhiger Monat', 'Das Monatsraster zeigt nur noch Zahlen statt Kästchen: der gewählte Tag ist gefüllt, heute hat einen Ring, darunter steht die Zahl der Einträge. Datum, Anzahl und „+ Notiz“ stehen in einer Zeile, der Arbeitsort direkt neben dem Namen.'],
      ['verbessert', 'Handy', 'Besser lesbar und treffbar', 'Höherer Kontrast bei Knöpfen, Kürzeln und Besetzungszahlen; ⋯, Notiz und Tage im Monat sind groß genug zum Tippen. Homeoffice/Büro ohne Dienst zeigt das Symbol statt eines Strichs.'],
    ],
  },
  {
    v: '2026.12.14',
    date: '14.12.2026',
    title: 'Bürotag-Sperre, einzeilige Dienste und aufgeräumte Administration',
    items: [
      ['neu', 'Kalender', 'Bürotag-Sperre', 'Ab 24 Stunden vor Dienstbeginn kann ein Bürotag nur noch mit Bestätigung der Teamleitung auf Homeoffice geändert werden. Ein Popup fragt nach dem Grund und schickt die Anfrage.'],
      ['neu', 'Kalender', 'Bürotag-Anfragen', 'Teamleitung bzw. Abteilungsleitung bestätigen Anfragen; ist die Teamleitung abwesend, geht die Anfrage an Stellvertretung und Abteilungsleitung. Den Grund sehen nur Antragsteller und Entscheidende.'],
      ['neu', 'Kalender', 'Vorhandene Dienste löschen', 'Beim Ziehen über mehrere Tage kann man im Reiter „Dienst“ die vorhandenen Dienste der gewählten Person im ganzen Zeitraum löschen.'],
      ['verbessert', 'Kalender', 'Dienste in einer Zeile', 'In Woche und Monat steht jeder Dienst in einer Zeile: Name, Kürzel, Arbeitsort, Notiz und ⋯ – lange Namen werden mit „…“ gekürzt.'],
      ['verbessert', 'Kalender', 'Nur Arbeitsort', 'Einträge mit nur Homeoffice/Büro sehen aus wie Dienste: Name mit Symbol.'],
      ['verbessert', 'Kalender', 'Filter unter „Aktionen“', 'Suche, Team-Auswahl und „Nur Konflikte“ sind ins Menü „Aktionen“ gewandert, die Legende ist weg – der Kalender bekommt mehr Platz. Ein Punkt am Knopf zeigt aktive Filter.'],
      ['verbessert', 'Kalender', 'Reihenfolge bleibt', 'Die selbst festgelegte Reihenfolge der Mitarbeiter wird nicht mehr durch Notizen verändert.'],
      ['verbessert', 'Kalender', 'Keine Arbeitsorte an Feiertagen', 'Feiertage werden beim Eintragen von Homeoffice/Büro wie Wochenenden übersprungen.'],
      ['verbessert', 'Kalender', 'Weniger Rechte für Mitarbeiter', 'Mitarbeiter sehen bei Diensten kein „Löschen“ mehr; den Arbeitsort anderer ändert nur noch ein Admin.'],
      ['neu', 'Team', 'Teams in Abteilungen ziehen', 'Administration: Teams per Drag & Drop einer Abteilung zuordnen – ein Klick öffnet weiterhin das Team.'],
      ['neu', 'Team', 'Mitglieder hinzufügen', 'Eigenes Fenster mit Suche und Mehrfachauswahl; neue Mitglieder sind bis zum Speichern markiert. Ein Klick auf ein Mitglied öffnet die Person mit „Aus dem Team entfernen“.'],
      ['verbessert', 'Team', 'Teamregeln', 'Neue Regel „Bürotage sperren“ je Team; die Hinweistexte unter den Regeln sind entfernt.'],
      ['verbessert', 'Oberfläche', 'Exporte im Audit Log', 'Die Seite „Export-Audit“ ist entfallen – Exporte stehen jetzt als „Exportiert“ im Audit Log.'],
      ['verbessert', 'Kontakte', 'Rollen nur in der Administration', 'Die Rolle wird nicht mehr im Kontakt-Dialog geändert, „TL“ neben dem Team ist entfernt.'],
      ['verbessert', 'Oberfläche', 'Alle Neuigkeiten', 'Unten links in diesem Fenster lassen sich frühere Versionen auswählen.'],
    ],
  },
  {
    v: '2026.12.11',
    date: '11.12.2026',
    title: 'Homeoffice-Modelle',
    items: [
      ['neu', 'Einstellungen', 'Großes und kleines Homeoffice-Modell', 'Admins, Abteilungs- und Teamleitungen legen unter Administration → Team → Reiter „Homeoffice“ fest, wer welches Modell hat.'],
      ['neu', 'Kalender', 'Kontingent im Blick', 'Beim Eintragen von Büro/Homeoffice siehst du, wie viele Homeoffice- und Bürotage du im Monat hast und wie viele erlaubt bzw. nötig sind.'],
      ['verbessert', 'Oberfläche', 'Fokusmodus überall', 'Taste F schaltet den Fokusmodus auf jeder Seite ein und aus, der Knopf sitzt im Dienstplan links neben Tag/Woche/Monat. Er bleibt beim Seitenwechsel aktiv und lässt sich unter Einstellungen → Darstellung als Standard festlegen.'],
      ['neu', 'Kalender', 'Ziehen: Arbeitsort oder Dienst', 'Wer den Dienstplan bearbeiten darf, wählt im Fenster nach dem Ziehen über mehrere Tage oben zwischen „Büro / Homeoffice“ und „Dienst“.'],
      ['neu', 'Kalender', 'Eigene Reihenfolge', 'Aktionen → „Reihenfolge der Mitarbeiter“: jeder legt für sich fest, in welcher Reihenfolge die Dienste und Zeilen erscheinen.'],
      ['verbessert', 'Kalender', 'Kürzel statt langer Dienstnamen', 'Im Kalender steht nur noch das Kürzel (z. B. SD). Beim Darüberfahren erscheinen Dienst, Uhrzeit und Arbeitsort ausgeschrieben.'],
      ['verbessert', 'Kalender', 'Monat ohne Scrollen', 'Die Monatsansicht passt ins Fenster – in „Kompakt“ mit „+ x weitere“, in „Erweitert“ werden alle Dienste passend verkleinert. Leere Wochen sind niedriger.'],
      ['verbessert', 'Kalender', 'Arbeitsort als Symbol', 'Homeoffice bzw. Büro steht als kleines Symbol direkt beim Dienst; der Teamname erscheint nur, wenn mehrere Teams angezeigt werden.'],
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
