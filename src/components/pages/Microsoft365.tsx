'use client';
/* Einstellungen → Microsoft 365 (nur Admin)
   Anbindung an eine Azure-App-Registrierung: Anmeldung, Mitarbeiter-Abgleich, E-Mail-Versand, Teams-Benachrichtigungen, Teams-Status */
import { useEffect, useState } from 'react';
import { useApp } from '../AppProvider';
import { Icon, Modal, Toggle } from '../ui';
import { hasM365Perm, M365_PERMISSIONS, normalizeIntegrations, type IntegrationSettings, type M365Feature } from '@/lib/notifications';
import {
  disconnectM365,
  findAzureGroups,
  getM365Status,
  previewM365Sync,
  runM365Sync,
  saveM365App,
  saveM365Features,
  sendM365TestMail,
  sendM365TestTeams,
  testM365,
  type M365Status,
} from '@/server/actions/microsoft';
import type { SyncPlan } from '@/server/azureSync';

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function Microsoft365Section() {
  const { data, run, toast } = useApp();
  const integ = normalizeIntegrations(data.settings.integrations);
  const [st, setSt] = useState<M365Status | null>(null);
  const [tenantId, setTenant] = useState(integ.tenantId || '');
  const [clientId, setClient] = useState(integ.clientId || '');
  const [secret, setSecret] = useState('');
  const [expires, setExpires] = useState(integ.secretExpires || '');
  const [busy, setBusy] = useState('');
  const [guide, setGuide] = useState(false);
  const [plan, setPlan] = useState<SyncPlan | null>(null);
  const [groupDlg, setGroupDlg] = useState(false);
  const [sender, setSender] = useState(integ.mail.sender || '');

  const reload = () => run(getM365Status(), { silent: true }).then((r) => r.ok && r.data && setSt(r.data));
  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    setTenant(integ.tenantId || '');
    setClient(integ.clientId || '');
    setSender(integ.mail.sender || '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [integ.tenantId, integ.clientId, integ.mail.sender]);

  const act = async <T,>(key: string, p: () => Promise<{ ok: boolean; message?: string; data?: T }>) => {
    setBusy(key);
    try {
      return await p();
    } finally {
      setBusy('');
    }
  };
  const hasSecret = !!integ.secretHint || st?.secretFrom === 'env';
  const complete = GUID.test(integ.tenantId || '') && GUID.test(integ.clientId || '') && hasSecret;
  const dirty = tenantId.trim() !== (integ.tenantId || '') || clientId.trim() !== (integ.clientId || '') || !!secret.trim() || expires !== (integ.secretExpires || '');
  const live = integ.connected;
  const perm = (ft: M365Feature) => hasM365Perm(integ.grantedRoles, ft);
  const feat = (patch: Parameters<typeof saveM365Features>[0]) => act('feat', () => run(saveM365Features(patch)));
  const expiresSoon = integ.secretExpires && new Date(integ.secretExpires).getTime() - Date.now() < 30 * 864e5;

  const saveApp = async () => {
    const r = await act('save', () => run(saveM365App({ tenantId, clientId, secret: secret.trim() || undefined, secretExpires: expires })));
    if (r.ok) {
      setSecret('');
      void reload();
    }
  };
  const copy = (txt: string) => {
    void navigator.clipboard?.writeText(txt);
    toast('In die Zwischenablage kopiert.');
  };

  return (
    <section className="settings-card m365" id="set-m365">
      <h2>Microsoft 365 / Azure</h2>
      <p className="m365-lead">Verbindet DienstPlan mit eurer Azure-App-Registrierung (Microsoft Entra ID). Danach können Anmeldung, Mitarbeiterdaten, E-Mails und Teams direkt über Microsoft 365 laufen.</p>

      <div className={`m365-status ${live ? 'is-live' : complete ? 'is-ready' : ''}`}>
        <span className="m365-status-dot" />
        <div>
          <b>{live ? `Verbunden${integ.orgName ? ' mit ' + integ.orgName : ''}` : complete ? 'Eingetragen – Verbindung noch nicht getestet' : 'Noch nicht eingerichtet'}</b>
          <small>
            {live && integ.testedAt ? `Zuletzt getestet ${new Date(integ.testedAt).toLocaleString('de-AT', { dateStyle: 'short', timeStyle: 'short' })} · ` : ''}
            {st ? `${st.linked} von ${st.staff} Mitarbeitern mit Entra ID verknüpft` : ''}
          </small>
        </div>
        <button type="button" className="btn small" onClick={() => setGuide(true)}>
          <Icon name="help" />
          Anleitung
        </button>
      </div>

      {/* ---------- 1. App-Registrierung ---------- */}
      <h3 className="m365-step">
        <i>1</i> App-Registrierung
      </h3>
      <div className="m365-grid">
        <label className="field">
          Verzeichnis-ID (Tenant-ID)
          <input className="input mono" value={tenantId} onChange={(e) => setTenant(e.target.value)} placeholder={st?.envTenant ? 'aus Umgebungsvariable' : 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx'} spellCheck={false} autoComplete="off" />
        </label>
        <label className="field">
          Anwendungs-ID (Client-ID)
          <input className="input mono" value={clientId} onChange={(e) => setClient(e.target.value)} placeholder={st?.envClient ? 'aus Umgebungsvariable' : 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx'} spellCheck={false} autoComplete="off" />
        </label>
        <label className="field">
          Client-Secret (Wert)
          <input
            className="input mono"
            type="password"
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            placeholder={integ.secretHint ? `gespeichert ••••${integ.secretHint} – zum Ändern neu eingeben` : st?.secretFrom === 'env' ? 'aus Umgebungsvariable AZURE_CLIENT_SECRET' : 'Wert des geheimen Clientschlüssels'}
            autoComplete="new-password"
            spellCheck={false}
          />
        </label>
        <label className="field">
          Secret läuft ab am (optional)
          <input className="input" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
        </label>
      </div>
      {expiresSoon && (
        <div className="info-box">
          <Icon name="alert" />
          Das Client-Secret läuft am {new Date(integ.secretExpires!).toLocaleDateString('de-AT')} ab – rechtzeitig in Azure ein neues erstellen und hier eintragen.
        </div>
      )}
      <div className="m365-uri">
        <span>
          <b>Umleitungs-URI</b> (in Azure unter „Authentifizierung“ → Plattform „Web“ eintragen)
        </span>
        <code>{st?.redirectUri || '…'}</code>
        <button type="button" className="btn small" disabled={!st} onClick={() => st && copy(st.redirectUri)}>
          <Icon name="copy" />
          Kopieren
        </button>
      </div>
      <div className="m365-actions">
        <button type="button" className="btn primary" disabled={!dirty || !!busy} onClick={saveApp}>
          {busy === 'save' ? 'Speichert …' : 'Speichern'}
        </button>
        <button type="button" className="btn" disabled={!complete || dirty || !!busy} title={dirty ? 'Bitte zuerst speichern' : undefined} onClick={() => act('test', () => run(testM365())).then(() => reload())}>
          <Icon name="refresh" />
          {busy === 'test' ? 'Teste …' : 'Verbindung testen'}
        </button>
        {integ.secretHint && (
          <button type="button" className="btn" disabled={!!busy} onClick={() => act('save', () => run(saveM365App({ tenantId, clientId, removeSecret: true }))).then(() => reload())}>
            Secret entfernen
          </button>
        )}
        {live && (
          <button type="button" className="btn danger-ghost" disabled={!!busy} onClick={() => act('dis', () => run(disconnectM365()))}>
            Trennen
          </button>
        )}
      </div>

      {/* ---------- 2. Berechtigungen ---------- */}
      <h3 className="m365-step">
        <i>2</i> API-Berechtigungen <small>Microsoft Graph · Typ „Anwendung“ · mit Administratorzustimmung</small>
      </h3>
      <div className="m365-perms">
        {M365_PERMISSIONS.map((p) => {
          const okp = perm(p.feature);
          return (
            <div key={p.perm} className={`m365-perm ${okp ? 'ok' : integ.grantedRoles ? 'missing' : ''}`}>
              <span className="m365-perm-ic">{okp ? <Icon name="check" /> : integ.grantedRoles ? (p.optional ? '–' : '!') : '?'}</span>
              <code>{p.perm}</code>
              <span>
                <b>{p.label}</b>
                {p.optional && <em> · optional</em>} – {p.why}
              </span>
            </div>
          );
        })}
        <p className="m365-hint">{integ.grantedRoles ? 'Stand beim letzten Verbindungstest. Nach Änderungen in Azure erneut „Verbindung testen“.' : 'Wird nach „Verbindung testen“ angezeigt.'} Für die Anmeldung reicht die delegierte Standard-Berechtigung „User.Read“.</p>
      </div>

      {/* ---------- 3. Funktionen ---------- */}
      <h3 className="m365-step">
        <i>3</i> Funktionen
      </h3>
      <div className={`m365-feats ${live ? '' : 'is-off'}`}>
        <Feature
          icon="lock"
          title="Anmeldung mit Microsoft"
          sub={complete ? 'Auf der Anmeldeseite erscheint „Mit Microsoft anmelden“. Zugeordnet wird über die Entra-ID bzw. die E-Mail-Adresse – nur bestehende, aktive Mitarbeiter.' : 'Zuerst Schritt 1 ausfüllen.'}
          on={integ.login.enabled}
          disabled={!complete || !!busy}
          onChange={(v) => feat({ login: { enabled: v } })}
        />

        <Feature
          icon="users"
          title="Mitarbeiterdaten aus Entra ID"
          sub="Name, E-Mail, Teams-Telefonnummer und Profilbild übernehmen; neue Personen anlegen. Rollen, Teams und Bereitschaftsnummern bleiben unverändert."
          on={integ.sync.enabled}
          disabled={!live || !!busy || (!perm('sync') && !integ.sync.enabled)}
          warn={live && !perm('sync') ? 'Berechtigung User.Read.All fehlt' : ''}
          onChange={(v) => feat({ sync: { enabled: v } })}
        >
          {integ.sync.enabled && (
            <div className="m365-sub">
              <div className="m365-group">
                <span>
                  <b>Quelle:</b> {integ.sync.groupId ? `Gruppe „${integ.sync.groupName || integ.sync.groupId}“` : 'alle aktiven Benutzer des Mandanten (ohne Gäste)'}
                </span>
                <button type="button" className="btn small" disabled={!!busy} onClick={() => setGroupDlg(true)}>
                  Gruppe wählen …
                </button>
                {integ.sync.groupId && (
                  <button type="button" className="btn small" disabled={!!busy} onClick={() => feat({ sync: { groupId: '', groupName: '' } })}>
                    Alle Benutzer
                  </button>
                )}
              </div>
              <div className="m365-opts">
                <SmallToggle label="Fehlende Personen neu anlegen (als „Mitarbeiter“)" on={integ.sync.createMissing} onChange={(v) => feat({ sync: { createMissing: v } })} />
                <SmallToggle label="Namen aus Entra ID übernehmen" on={integ.sync.names} onChange={(v) => feat({ sync: { names: v } })} />
                <SmallToggle label="Teams-Telefonnummer übernehmen" on={integ.sync.phones} onChange={(v) => feat({ sync: { phones: v } })} />
                <SmallToggle label="Profilbild übernehmen (nur wenn noch keines gesetzt ist)" on={integ.sync.photos} onChange={(v) => feat({ sync: { photos: v } })} />
                <SmallToggle label="Personen deaktivieren, die es in Entra ID nicht mehr gibt" on={integ.sync.deactivateMissing} onChange={(v) => feat({ sync: { deactivateMissing: v } })} />
                <SmallToggle label="Einmal täglich automatisch abgleichen" on={integ.sync.auto} onChange={(v) => feat({ sync: { auto: v } })} />
              </div>
              <div className="m365-actions">
                <button type="button" className="btn" disabled={!!busy} onClick={() => act('prev', () => run(previewM365Sync(), { silent: true })).then((r) => (r.ok && r.data ? setPlan(r.data) : toast(r.message || 'Vorschau nicht möglich.')))}>
                  <Icon name="eye" />
                  {busy === 'prev' ? 'Lädt …' : 'Vorschau'}
                </button>
                <button type="button" className="btn primary" disabled={!!busy} onClick={() => act('sync', () => run(runM365Sync())).then(() => reload())}>
                  <Icon name="refresh" />
                  {busy === 'sync' ? 'Gleicht ab …' : 'Jetzt abgleichen'}
                </button>
              </div>
              {integ.sync.last && <LastSync r={integ.sync.last} />}
            </div>
          )}
        </Feature>

        <Feature
          icon="mail"
          title="E-Mail-Versand"
          sub="Benachrichtigungen (neue Dienste, Änderungen, Tauschanfragen …) aus einem Postfach eures Mandanten verschicken. Jede Person wählt unter „Benachrichtigungen“ selbst, was sie bekommt."
          on={integ.mail.enabled}
          disabled={!live || !!busy || (!integ.mail.enabled && (!perm('mail') || !integ.mail.sender))}
          warn={live && !perm('mail') ? 'Berechtigung Mail.Send fehlt' : live && !integ.mail.sender ? 'Absender-Postfach eintragen' : ''}
          onChange={(v) => feat({ mail: { enabled: v } })}
        >
          <div className="m365-sub m365-inline">
            <label className="field">
              Absender-Postfach
              <input className="input" type="email" value={sender} onChange={(e) => setSender(e.target.value)} placeholder="dienstplan@firma.at" disabled={!live} />
            </label>
            <button type="button" className="btn small" disabled={!live || !!busy || sender.trim().toLowerCase() === (integ.mail.sender || '')} onClick={() => feat({ mail: { sender } })}>
              Speichern
            </button>
            <button type="button" className="btn small" disabled={!live || !integ.mail.sender || !!busy} onClick={() => act('tm', () => run(sendM365TestMail()))}>
              {busy === 'tm' ? 'Sendet …' : 'Test-E-Mail an mich'}
            </button>
          </div>
        </Feature>

        <Feature
          icon="chat"
          title="Teams-Benachrichtigungen"
          sub="Mitteilungen im Teams-Aktivitätsfeed (Glocke in Teams) der jeweiligen Person. Dafür wird die DienstPlan-Teams-App einmal im Teams Admin Center hochgeladen."
          on={integ.teams.enabled}
          disabled={!live || !!busy || (!perm('teams') && !integ.teams.enabled)}
          warn={live && !perm('teams') ? 'Berechtigung TeamsActivity.Send fehlt' : ''}
          onChange={(v) => feat({ teams: { enabled: v } })}
        >
          <div className="m365-sub m365-inline">
            <a className={`btn small ${!GUID.test(integ.clientId || '') ? 'disabled' : ''}`} href="/api/m365/teams-app" download>
              <Icon name="download" />
              Teams-App-Paket (.zip)
            </a>
            <button type="button" className="btn small" disabled={!live || !!busy} onClick={() => act('tt', () => run(sendM365TestTeams()))}>
              {busy === 'tt' ? 'Sendet …' : 'Test-Mitteilung an mich'}
            </button>
          </div>
        </Feature>

        <Feature
          icon="eye"
          title="Teams-Status anzeigen"
          sub="Verfügbar, Beschäftigt, In einer Besprechung, Abwesend … erscheint bei den Kontakten (für alle mit Entra ID verknüpften Personen)."
          on={integ.presence.enabled}
          disabled={!live || !!busy || (!perm('presence') && !integ.presence.enabled)}
          warn={live && !perm('presence') ? 'Berechtigung Presence.Read.All fehlt' : ''}
          onChange={(v) => feat({ presence: { enabled: v } })}
        />
      </div>
      {!live && <p className="m365-hint">Die Funktionen lassen sich einschalten, sobald der Verbindungstest erfolgreich war. Die Anmeldung mit Microsoft geht schon, wenn Schritt 1 ausgefüllt ist.</p>}

      {guide && <GuideDialog redirectUri={st?.redirectUri || ''} onClose={() => setGuide(false)} />}
      {plan && <PlanDialog plan={plan} onClose={() => setPlan(null)} onRun={() => act('sync', () => run(runM365Sync())).then((r) => (r.ok ? (setPlan(null), reload()) : undefined))} busy={busy === 'sync'} />}
      {groupDlg && (
        <GroupDialog
          onClose={() => setGroupDlg(false)}
          onPick={(g) => {
            setGroupDlg(false);
            void feat({ sync: { groupId: g.id, groupName: g.name } });
          }}
        />
      )}
    </section>
  );
}

function Feature({ icon, title, sub, on, disabled, warn, onChange, children }: { icon: string; title: string; sub: string; on: boolean; disabled?: boolean; warn?: string; onChange: (v: boolean) => void; children?: React.ReactNode }) {
  return (
    <div className={`m365-feat ${on ? 'on' : ''}`}>
      <div className="m365-feat-head">
        <span className="m365-feat-ic">
          <Icon name={icon} />
        </span>
        <div>
          <b>{title}</b>
          <small>{sub}</small>
          {warn && (
            <em className="m365-warn">
              <Icon name="alert" />
              {warn}
            </em>
          )}
        </div>
        <Toggle on={on} disabled={disabled} label={title} onChange={onChange} />
      </div>
      {children}
    </div>
  );
}

function SmallToggle({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="m365-opt">
      <Toggle on={on} label={label} onChange={onChange} />
      <span>{label}</span>
    </label>
  );
}

function LastSync({ r }: { r: NonNullable<IntegrationSettings['sync']['last']> }) {
  return (
    <p className={`m365-last ${r.error ? 'err' : ''}`}>
      <Icon name={r.error ? 'alert' : 'history'} />
      Letzter Abgleich {new Date(r.at).toLocaleString('de-AT', { dateStyle: 'short', timeStyle: 'short' })} ({r.by}):{' '}
      {r.error ? r.error : `${r.created} neu, ${r.updated} aktualisiert, ${r.deactivated} deaktiviert${r.skipped ? `, ${r.skipped} übersprungen` : ''}`}
    </p>
  );
}

const KIND: Record<SyncPlan['changes'][number]['kind'], [string, string]> = {
  create: ['Neu', 'k-new'],
  update: ['Ändern', 'k-upd'],
  link: ['Verknüpfen', 'k-link'],
  reactivate: ['Aktivieren', 'k-new'],
  deactivate: ['Deaktivieren', 'k-del'],
  skip: ['Hinweis', 'k-skip'],
};

function PlanDialog({ plan, onClose, onRun, busy }: { plan: SyncPlan; onClose: () => void; onRun: () => void; busy: boolean }) {
  const real = plan.changes.filter((c) => c.kind !== 'skip').length;
  return (
    <Modal title="Vorschau: Abgleich mit Entra ID" sub={`${plan.total} Benutzer in Entra ID · ${real} Änderung${real === 1 ? '' : 'en'} · ${plan.unchanged} unverändert`} icon="users" className="m365-plan" onClose={onClose}
      footer={
        <>
          <span />
          <span className="wp-actions-right">
            <button type="button" className="btn" onClick={onClose}>
              Schließen
            </button>
            <button type="button" className="btn primary" disabled={busy || !real} onClick={onRun}>
              {busy ? 'Gleicht ab …' : real ? `${real} Änderung${real === 1 ? '' : 'en'} übernehmen` : 'Nichts zu tun'}
            </button>
          </span>
        </>
      }
    >
      {plan.changes.length ? (
        <div className="m365-plan-list">
          {plan.changes.map((c, i) => (
            <div key={i} className="m365-plan-row">
              <span className={`m365-kind ${KIND[c.kind][1]}`}>{KIND[c.kind][0]}</span>
              <b>{c.name}</b>
              <small>{c.details.join(' · ')}</small>
            </div>
          ))}
        </div>
      ) : (
        <p className="muted">Alles ist bereits aktuell.</p>
      )}
    </Modal>
  );
}

function GroupDialog({ onClose, onPick }: { onClose: () => void; onPick: (g: { id: string; name: string }) => void }) {
  const { run } = useApp();
  const [q, setQ] = useState('');
  const [list, setList] = useState<{ id: string; name: string; mail: string }[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    const t = setTimeout(() => {
      void run(findAzureGroups(q), { silent: true }).then((r) => {
        if (r.ok) {
          setList(r.data || []);
          setErr('');
        } else setErr(r.message || 'Suche nicht möglich.');
      });
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);
  return (
    <Modal title="Gruppe wählen" sub="Nur Mitglieder dieser Gruppe (auch verschachtelt) werden übernommen." icon="users" onClose={onClose}>
      <input className="input" autoFocus placeholder="Gruppenname oder Gruppen-ID …" value={q} onChange={(e) => setQ(e.target.value)} />
      {err && <p className="m365-warn">{err} (Berechtigung GroupMember.Read.All erteilt?)</p>}
      <div className="m365-plan-list">
        {list === null && !err && <p className="muted">Sucht …</p>}
        {list?.length === 0 && <p className="muted">Keine Gruppe gefunden.</p>}
        {list?.map((g) => (
          <button key={g.id} type="button" className="m365-group-row" onClick={() => onPick(g)}>
            <b>{g.name}</b>
            <small>{g.mail || g.id}</small>
          </button>
        ))}
      </div>
    </Modal>
  );
}

function GuideDialog({ redirectUri, onClose }: { redirectUri: string; onClose: () => void }) {
  return (
    <Modal title="Azure-App einrichten" sub="Einmalig im Azure-Portal bzw. Microsoft Entra Admin Center – dauert etwa 10 Minuten." icon="help" className="m365-guide" onClose={onClose}>
      <ol className="m365-guide-list">
        <li>
          <b>App registrieren:</b> entra.microsoft.com → Identität → Anwendungen → <em>App-Registrierungen</em> → <em>Neue Registrierung</em>. Name z. B. „DienstPlan Pro“, Kontotyp „Nur Konten in diesem Organisationsverzeichnis“.
        </li>
        <li>
          <b>Umleitungs-URI:</b> Plattform „Web“ mit <code>{redirectUri || 'https://<eure-adresse>/api/auth/callback/microsoft-entra-id'}</code>.
        </li>
        <li>
          <b>IDs kopieren:</b> Auf der Übersichtsseite stehen <em>Anwendungs-ID (Client)</em> und <em>Verzeichnis-ID (Mandant)</em> – hier in Schritt 1 eintragen.
        </li>
        <li>
          <b>Client-Secret:</b> <em>Zertifikate &amp; Geheimnisse</em> → <em>Neuer geheimer Clientschlüssel</em> (z. B. 24 Monate). Den <em>Wert</em> sofort kopieren – er wird nur einmal angezeigt – und hier eintragen, dazu das Ablaufdatum.
        </li>
        <li>
          <b>API-Berechtigungen:</b> <em>Berechtigung hinzufügen</em> → Microsoft Graph → <em>Anwendungsberechtigungen</em>: je nach gewünschten Funktionen {M365_PERMISSIONS.map((p) => p.perm).join(', ')}. Danach <em>Administratorzustimmung erteilen</em>.
        </li>
        <li>
          <b>Verbindung testen</b> und die gewünschten Funktionen einschalten.
        </li>
        <li>
          <b>Teams-Benachrichtigungen:</b> Das Teams-App-Paket herunterladen und im Teams Admin Center unter <em>Teams-Apps → Apps verwalten → Hochladen</em> bereitstellen (optional per Einrichtungsrichtlinie für alle anheften).
        </li>
        <li>
          <b>Tipp E-Mail:</b> Mail.Send erlaubt grundsätzlich das Senden aus jedem Postfach. Mit einer Exchange-Zugriffsrichtlinie (RBAC for Applications) lässt sich die App auf das Absender-Postfach beschränken.
        </li>
      </ol>
      <p className="m365-hint">Alternativ können Tenant-ID, Client-ID und Secret als Umgebungsvariablen AZURE_TENANT_ID, AZURE_CLIENT_ID und AZURE_CLIENT_SECRET gesetzt werden. Das Secret wird hier verschlüsselt gespeichert und nie an den Browser geschickt.</p>
    </Modal>
  );
}
