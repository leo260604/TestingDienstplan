# Microsoft 365 / Azure anbinden

DienstPlan Pro kann an eine **App-Registrierung in Microsoft Entra ID (Azure AD)** angebunden werden.
Eingerichtet wird alles von einem Admin unter **Einstellungen → Microsoft 365**, ohne neues Deployment.

| Funktion | Was passiert | Benötigte Berechtigung (Microsoft Graph) |
|---|---|---|
| Anmeldung mit Microsoft | „Mit Microsoft anmelden“ auf der Login-Seite. Zuordnung über die Entra-Objekt-ID bzw. die E-Mail. Nur bestehende, aktive Mitarbeiter. | delegiert `User.Read` (Standard) |
| Mitarbeiterdaten | Name, E-Mail, Teams-Telefonnummer, Profilbild übernehmen, neue Personen anlegen, ausgeschiedene deaktivieren. Vorschau vor dem Übernehmen, optional täglich automatisch. | Anwendung `User.Read.All` (für eine Gruppe zusätzlich `GroupMember.Read.All`) |
| E-Mail-Versand | Benachrichtigungen (neue Dienste, Änderungen, Tauschanfragen, …) aus einem Absender-Postfach. | Anwendung `Mail.Send` |
| Teams-Benachrichtigungen | Mitteilung im Teams-Aktivitätsfeed der Person. | Anwendung `TeamsActivity.Send` (+ optional `TeamsAppInstallation.ReadWriteSelfForUser.All`) |
| Teams-Status | Verfügbar / Beschäftigt / Abwesend … bei den Kontakten. | Anwendung `Presence.Read.All` |

Rollen, Teams, Bereitschaftsnummern und Passwörter werden durch den Abgleich **nie** verändert.
Admins werden nie automatisch deaktiviert.

## 1. App registrieren

1. <https://entra.microsoft.com> → Identität → Anwendungen → **App-Registrierungen** → **Neue Registrierung**
   - Name: `DienstPlan Pro`
   - Kontotyp: *Nur Konten in diesem Organisationsverzeichnis*
   - Umleitungs-URI: Plattform **Web**, `https://<eure-adresse>/api/auth/callback/microsoft-entra-id`
     (die genaue Adresse steht in DienstPlan unter Einstellungen → Microsoft 365 zum Kopieren)
2. Auf der Übersicht **Anwendungs-ID (Client)** und **Verzeichnis-ID (Mandant)** kopieren.
3. **Zertifikate & Geheimnisse** → *Neuer geheimer Clientschlüssel* → den **Wert** kopieren (nicht die Secret-ID).
4. **API-Berechtigungen** → *Berechtigung hinzufügen* → Microsoft Graph → **Anwendungsberechtigungen**:
   die Berechtigungen aus der Tabelle oben für die gewünschten Funktionen → **Administratorzustimmung erteilen**.

## 2. In DienstPlan eintragen

Einstellungen → Microsoft 365:

1. Tenant-ID, Client-ID, Client-Secret (und optional das Ablaufdatum) eintragen → **Speichern**.
2. **Verbindung testen**: zeigt den Organisationsnamen und welche Berechtigungen erteilt sind.
3. Funktionen einschalten.

Das Client-Secret wird mit AES-256-GCM verschlüsselt in der Datenbank gespeichert (Schlüssel aus `AUTH_SECRET`)
und nie an den Browser geschickt. Wird `AUTH_SECRET` geändert, muss das Secret neu eingetragen werden.

Alternativ per Umgebungsvariablen (Werte in den Einstellungen haben Vorrang):

```env
AZURE_TENANT_ID="…"
AZURE_CLIENT_ID="…"
AZURE_CLIENT_SECRET="…"
```

Die bisherigen Variablen `AUTH_MICROSOFT_ENTRA_ID_ID/_SECRET/_ISSUER` funktionieren weiterhin.

## 3. Teams-Benachrichtigungen

Mitteilungen im Teams-Aktivitätsfeed brauchen eine Teams-App, die zur App-Registrierung gehört:

1. In DienstPlan **Teams-App-Paket (.zip)** herunterladen (Manifest mit der Client-ID, Icons, persönlicher Tab „Dienstplan“).
2. Teams Admin Center → Teams-Apps → **Apps verwalten** → **Hochladen**.
3. Optional per **Einrichtungsrichtlinie** für alle installieren/anheften. Mit
   `TeamsAppInstallation.ReadWriteSelfForUser.All` installiert DienstPlan die App bei Bedarf selbst.
4. In DienstPlan **Test-Mitteilung an mich** senden.

Der Tab „Dienstplan“ in Teams öffnet DienstPlan im Browser (die Anmeldung in eingebetteten Teams-Fenstern ist unzuverlässig).

## 4. E-Mail-Versand absichern (empfohlen)

`Mail.Send` als Anwendungsberechtigung erlaubt grundsätzlich das Senden aus **jedem** Postfach.
Mit *RBAC for Applications* in Exchange Online lässt sich die App auf das Absender-Postfach beschränken:

```powershell
New-ManagementScope -Name "DienstPlan Absender" -RecipientRestrictionFilter "PrimarySmtpAddress -eq 'dienstplan@firma.at'"
New-ServicePrincipal -AppId <Client-ID> -ObjectId <Objekt-ID des Unternehmensanwendungs-Eintrags> -DisplayName "DienstPlan Pro"
New-ManagementRoleAssignment -App <Client-ID> -Role "Application Mail.Send" -CustomResourceScope "DienstPlan Absender"
```

(In diesem Fall `Mail.Send` aus den Graph-API-Berechtigungen wieder entfernen – die Exchange-Zuweisung ersetzt sie.)

## Technik

- `src/server/graph.ts` – Token (Client-Credentials), Graph-Aufrufe, Benutzer, Gruppen, Fotos, E-Mail, Teams, Präsenz
- `src/server/azureSync.ts` – Mitarbeiter-Abgleich (Vorschau, Ausführen, täglicher Automatik-Lauf)
- `src/server/notify.ts` – Versand der Benachrichtigungen (läuft im Hintergrund)
- `src/server/actions/microsoft.ts` – Server-Aktionen für die Einstellungsseite
- `src/app/api/m365/teams-app/route.ts` – Teams-App-Paket; `src/app/teams/route.ts` – Startseite des Teams-Tabs
- Datenbank: `Employee.azureId` (Entra-Objekt-ID), `AppSetting` `integrations` (Einstellungen) und `azureSecret` (verschlüsselt)
