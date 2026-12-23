'use client';
/* Einstellungen: Kalender, Darstellung, Sprache & Datum, Benachrichtigungen, Funktionen (Admin), Links (Admin), Daten */
import { useEffect, useState } from 'react';
import { useApp } from '../AppProvider';
import { Heading, Icon, Segmented, Toggle } from '../ui';
import { CockpitDialog } from '../dashboard/Dashboard';
import { createFormatters, isoDate } from '@/lib/dates';
import { ENTRY_HEAD, entryRow } from '@/lib/export/reports';
import { downloadCsv, saveFile } from '@/lib/export/csv';
import { archiveOldEntries } from '@/server/actions/entries';
import { logExport, setCockpitLink, setFeature } from '@/server/actions/account';
import { BannerAdmin } from './BannerAdmin';
import { FEATURES, featureOn } from '@/lib/features';
import { CalendarAbo } from './CalendarAbo';
import { BackupCard, TeamsDigestCard } from './OpsSettings';
import type { DateFormat, ThemeMode } from '@/lib/types';
import { offlineSavedAt, usePwaInstall } from '../PwaClient';
import { checkPushSubscription, getPushKey, removePushSubscription, savePushSubscription, sendTestPush } from '@/server/actions/push';
import { Microsoft365Section } from './Microsoft365';
import { channelLive, NOTIFY_CHANNELS, NOTIFY_EVENTS, normalizeIntegrations, type ExternalNotifyPrefs } from '@/lib/notifications';

export function Settings() {
  const { data, user, prefs, setPrefs, f, toast, run, ask } = useApp();
  const [cockpit, setCockpit] = useState(false);
  const admin = user.role === 'Admin';
  /* „Daten & Sicherung“ nur für Leitungsrollen, nicht für normale Mitarbeiter */
  const showData = user.role !== 'Mitarbeiter';
  const leadBanner = user.role === 'Teamleiter' && data.teams.some((t) => t.leaderId === user.id);
  const saved = () => toast('Einstellungen gespeichert.');
  /* [id, Icon, Titel, Kurzbeschreibung, Gruppe] – es wird immer nur ein Bereich gezeigt (kein langes Scrollen) */
  const sections: [string, string, string, string, 'me' | 'org'][] = [
    ['set-cal', 'cal', 'Kalender', 'Ansichten, Wochenende, Monatsansicht', 'me'],
    ['set-abo', 'refresh', 'Kalender-Abo', 'Outlook, iPhone, Google', 'me'],
    ['set-look', 'sun', 'Darstellung', 'Hell/Dunkel, Farbe, Fokus', 'me'],
    ['set-lang', 'grid', 'Sprache & Datum', 'Sprache, Datumsformat', 'me'],
    ['set-notify', 'bell', 'Benachrichtigungen', 'E-Mail, Teams, Ereignisse', 'me'],
    ['set-app', 'phone', 'App & Push', 'Installieren, Push auf diesem Gerät', 'me'],
    ...(admin
      ? ([
          ['set-m365', 'build', 'Microsoft 365', 'Anmeldung, Teams, Azure-Sync', 'org'],
          ['set-banner', 'star', 'Dashboard-Banner', 'Hinweise oben im Dashboard', 'org'],
          ['set-digest', 'chat', 'Teams-Wochenplan', 'Bereitschaften montags im Kanal', 'org'],
          ['set-feat', 'spark', 'Funktionen', 'Funktionen für alle ein-/ausschalten', 'org'],
          ['link-admin', 'external', 'Links', 'Weiterleitungen', 'org'],
        ] as [string, string, string, string, 'org'][])
      : []),
    /* Teamleitung: Banner für die eigenen Teams (Geburtstage, wichtige Infos) */
    ...(leadBanner ? ([['set-banner', 'star', 'Dashboard-Banner', 'Geburtstage & Infos für dein Team', 'org']] as [string, string, string, string, 'org'][]) : []),
    ...(showData ? ([['set-data', 'download', 'Daten & Sicherung', 'Sicherung, Archiv', 'org']] as [string, string, string, string, 'org'][]) : []),
  ];
  const [active, setActive] = useState('set-cal');
  useEffect(() => {
    const read = () => {
      const h = window.location.hash.slice(1);
      if (h && sections.some((x) => x[0] === h)) setActive(h);
    };
    read();
    /* z. B. Sprung aus der Suche (Strg K), während die Einstellungen schon offen sind */
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const pick = (id: string) => {
    setActive(id);
    try {
      window.history.replaceState(null, '', `#${id}`);
    } catch {}
    window.scrollTo({ top: 0 });
  };
  const preview = (k: ThemeMode, label: string) => (
    <button type="button" className={`theme-card ${prefs.theme === k ? 'active' : ''}`} onClick={() => setPrefs({ theme: k })}>
      <span className={`theme-prev ${k}`}>
        <i />
        <span>
          <i />
          <i />
          <i />
        </span>
      </span>
      <span className="theme-card-foot">
        <b>{label}</b>
        {prefs.theme === k && <em>Aktiv</em>}
      </span>
    </button>
  );
  const link = data.settings.cockpitLink;
  return (
    <>
      <Heading title="Einstellungen" />
      <div className="settings-layout">
        <nav className="panel settings-nav set-tabs" aria-label="Bereiche der Einstellungen">
          {(['me', 'org'] as const).map((g) => {
            const list = sections.filter((x) => x[4] === g);
            if (!list.length) return null;
            return (
              <div key={g} className="set-tabs-group">
                <span className="set-tabs-h">{g === 'me' ? 'Persönlich' : 'Organisation'}</span>
                {list.map(([id, ic, l, d]) => (
                  <a key={id} href={`#${id}`} aria-current={active === id ? 'page' : undefined} className={`nav-item set-tab ${active === id ? 'active' : ''}`} onClick={(e) => { e.preventDefault(); pick(id); }}>
                    <span className="set-tab-ic"><Icon name={ic} /></span>
                    <span className="set-tab-txt">
                      <em>{l}</em>
                      <small>{d}</small>
                    </span>
                  </a>
                ))}
              </div>
            );
          })}
        </nav>
        <div className="settings-main set-one" data-active={active}>
          <style>{`.settings-main.set-one>.settings-card:not(#${active}){display:none}`}</style>
          <section className="settings-card" id="set-cal">
            <h2>Kalender</h2>
            <Row title="Standardansicht Dienstplan" sub="Beim Öffnen anzeigen">
              <Segmented value={prefs.defaults.Dienstplan} options={[['Tag', 'Tag'], ['Woche', 'Woche'], ['Monat', 'Monat'], ['Team', 'Team']]} onChange={(v) => { setPrefs({ defaults: { ...prefs.defaults, Dienstplan: v } }); saved(); }} />
            </Row>
            <Row title="Standardansicht Bereitschaft" sub="Beim Öffnen anzeigen">
              <Segmented value={prefs.defaults.Bereitschaft} options={[['Woche', 'Woche'], ['Monat', 'Monat'], ['Mein Team', 'Mein Team']]} onChange={(v) => { setPrefs({ defaults: { ...prefs.defaults, Bereitschaft: v } }); saved(); }} />
            </Row>
            <Row title="Wochenende im Dienstplan" sub="Welche Tage der Dienstplan in Woche, Monat und Team-Ansicht zeigt.">
              <Segmented value={prefs.dutyDays} options={[[5, 'Mo–Fr'], [6, 'Mo–Sa'], [7, 'Mo–So']]} onChange={(v) => { setPrefs({ dutyDays: v }); saved(); }} />
            </Row>
            <Row title="Wochenende in der Bereitschaft" sub="Welche Tage die Bereitschaft in Woche, Monat und Mein Team zeigt.">
              <Segmented value={prefs.standbyDays} options={[[5, 'Mo–Fr'], [6, 'Mo–Sa'], [7, 'Mo–So']]} onChange={(v) => { setPrefs({ standbyDays: v }); saved(); }} />
            </Row>
            <Row title="Monatsansicht im Dienstplan" sub="Kalender = Wochen untereinander · Team = alle Mitarbeiter als Zeilen, jeder Tag des Monats als Spalte (am Handy immer Kalender)">
              <LayoutPick value={prefs.monthLayout || 'calendar'} onChange={(v) => { setPrefs({ monthLayout: v }); saved(); }} />
            </Row>
            {/* nur bei der Kalender-Monatsansicht sinnvoll */}
            {(prefs.monthLayout || 'calendar') === 'calendar' && (
              <Row title="Darstellung der Einträge" sub="Kompakt = Woche/Monat passen ins Fenster, Rest als „+ X weitere“ · Erweitert = alle Einträge anzeigen (Seite scrollt)">
                <Segmented value={prefs.expandedMonthView ? 'expanded' : 'compact'} options={[['compact', 'Kompakt'], ['expanded', 'Erweitert']]} onChange={(v) => { setPrefs({ expandedMonthView: v === 'expanded' }); saved(); }} />
              </Row>
            )}
          </section>

          <CalendarAbo />
          <section className="settings-card" id="set-look">
            <h2>Darstellung</h2>
            <div className="theme-cards">
              {preview('light', 'Hell')}
              {preview('dark', 'Dunkel')}
              {preview('system', 'System')}
            </div>
            <Row title="Akzentfarbe" sub="Für Buttons, Markierungen und aktive Elemente">
              <div className="swatch-row">
                {(
                  [
                    ['turquoise', '#14A1A9', 'Türkis'],
                    ['navy', '#0068A8', 'Blau'],
                  ] as const
                ).map(([k, c, l]) => (
                  <button key={k} type="button" className={`accent-option ${prefs.accent === k ? 'active' : ''}`} style={{ ['--sw' as string]: c }} aria-pressed={prefs.accent === k} onClick={() => setPrefs({ accent: k })}>
                    <i />
                    {l}
                  </button>
                ))}
              </div>
            </Row>
            <Row title="Seitenleiste" sub="Ausblenden schafft mehr Platz für den Plan">
              <Segmented value={prefs.sidebarHidden ? 'hidden' : prefs.sidebarCollapsed ? 'mini' : 'open'} options={[['open', 'Ausgeklappt'], ['mini', 'Nur Symbole'], ['hidden', 'Ausgeblendet']]} onChange={(v) => { setPrefs({ sidebarHidden: v === 'hidden', sidebarCollapsed: v === 'mini' }); saved(); }} />
            </Row>
            <Row title="Seitenleiste am linken Rand einblenden" sub="Ist die Seitenleiste ausgeblendet, erscheint sie automatisch, sobald die Maus den linken Bildschirmrand erreicht">
              <Toggle on={prefs.sidebarEdge} label="Seitenleiste am linken Rand einblenden" onChange={(v) => { setPrefs({ sidebarEdge: v }); saved(); }} />
            </Row>
            <Row title="Fokusmodus als Standard" sub="Beim Öffnen direkt im Fokusmodus starten – nur Inhalt, Menü erscheint am linken Rand. Jederzeit mit F oder über den Knopf oben rechts umschaltbar">
              <Toggle
                on={prefs.focusDefault}
                label="Fokusmodus als Standard"
                onChange={(v) => {
                  setPrefs({ focusDefault: v });
                  /* sofort übernehmen, nicht erst beim nächsten Öffnen */
                  window.dispatchEvent(new CustomEvent('dp-focus', { detail: v }));
                  saved();
                }}
              />
            </Row>
          </section>

          <section className="settings-card" id="set-lang">
            <h2>Sprache &amp; Datum</h2>
            <Row title="Sprache" sub="Sprache der gesamten Oberfläche.">
              <select className="form-select" data-no-translate value={prefs.lang} onChange={(e) => { setPrefs({ lang: e.target.value as 'de' | 'en' }); toast(e.target.value === 'en' ? 'Switching language …' : 'Sprache wird gewechselt …'); setTimeout(() => location.reload(), 400); }}>
                <option value="de">Deutsch</option>
                <option value="en">English</option>
              </select>
            </Row>
            <Row title="Datumsformat" sub="So werden Datumswerte in der App und in Exporten angezeigt.">
              <select className="form-select" data-no-translate value={prefs.dateFormat} onChange={(e) => { setPrefs({ dateFormat: e.target.value as DateFormat }); toast('Datumsformat gespeichert.'); }}>
                {(['dmy', 'iso', 'mdy', 'long'] as DateFormat[]).map((k) => (
                  <option key={k} value={k}>
                    {{ dmy: 'TT.MM.JJJJ', iso: 'JJJJ-MM-TT', mdy: 'MM/TT/JJJJ', long: 'Ausgeschrieben' }[k]} · {createFormatters(k, prefs.lang).fmt(new Date(2026, 11, 31))}
                  </option>
                ))}
              </select>
            </Row>
            <div className="date-preview">
              <span>Beispiel:</span> <b suppressHydrationWarning>{f.fmtWithWeekday(new Date())}</b>
            </div>
          </section>

          <NotifySection />

          <AppSection />

          {admin && <Microsoft365Section />}

          {(admin || leadBanner) && <BannerAdmin />}
          {admin && <TeamsDigestCard />}
          {admin && (
            <section className="settings-card" id="set-feat">
              <h2>Funktionen</h2>
              <p className="muted feat-lead">Hier schaltest du Funktionen für alle Benutzer:innen ein oder aus. Ausgeschaltete Funktionen verschwinden aus Menüs, Buttons und Einstellungen – gespeicherte Daten bleiben erhalten und sind beim Wiedereinschalten sofort wieder da.</p>
              {[...new Set(FEATURES.map((x) => x.group))].map((g) => (
                <div className="feat-group" key={g}>
                  <h3>{g}</h3>
                  {FEATURES.filter((x) => x.group === g).map((x) => (
                    <div className="feat-row" key={x.key}>
                      <span className={`feat-ic${featureOn(data.settings, x.key) ? '' : ' off'}`}>
                        <Icon name={x.icon} />
                      </span>
                      <div>
                        <b>{x.title}</b>
                        <small>{x.sub}</small>
                      </div>
                      <Toggle
                        on={featureOn(data.settings, x.key)}
                        label={x.title}
                        onChange={async (v) => {
                          if (!v && !(await ask(`„${x.title}“ für alle ausschalten?`, 'Ausschalten'))) return;
                          await run(setFeature(x.key, v));
                        }}
                      />
                    </div>
                  ))}
                </div>
              ))}
              <div className="feat-group">
                <h3>Mit eigener Einstellung</h3>
                <a className="feat-row feat-link" href="#set-abo" onClick={(e) => { e.preventDefault(); pick('set-abo'); }}>
                  <span className="feat-ic"><Icon name="refresh" /></span>
                  <div>
                    <b>Kalender-Abo</b>
                    <small>Für alle erlauben oder sperren, alle Links ungültig machen</small>
                  </div>
                  <Icon name="chev" className="rot180" />
                </a>
                <a className="feat-row feat-link" href="#set-digest" onClick={(e) => { e.preventDefault(); pick('set-digest'); }}>
                  <span className="feat-ic"><Icon name="chat" /></span>
                  <div>
                    <b>Teams-Wochenplan</b>
                    <small>Montags die Bereitschaften der Woche in einen Teams-Kanal</small>
                  </div>
                  <Icon name="chev" className="rot180" />
                </a>
                <a className="feat-row feat-link" href="#set-banner" onClick={(e) => { e.preventDefault(); pick('set-banner'); }}>
                  <span className="feat-ic"><Icon name="star" /></span>
                  <div>
                    <b>Dashboard-Banner</b>
                    <small>Jedes Thema einzeln aktivieren oder ausblenden</small>
                  </div>
                  <Icon name="chev" className="rot180" />
                </a>
                <a className="feat-row feat-link" href="#set-m365" onClick={(e) => { e.preventDefault(); pick('set-m365'); }}>
                  <span className="feat-ic"><Icon name="build" /></span>
                  <div>
                    <b>Microsoft 365</b>
                    <small>Teams-Status, E-Mail- und Teams-Benachrichtigungen, Azure-Sync</small>
                  </div>
                  <Icon name="chev" className="rot180" />
                </a>
              </div>
            </section>
          )}
          {admin && (
            <section className="settings-card link-admin" id="link-admin">
              <div className="panel-head">
                <div>
                  <h2>
                    <Icon name="external" />
                    Links &amp; Weiterleitungen
                  </h2>
                </div>
              </div>
              <div className="link-row">
                <span className="link-ic">
                  <Icon name="external" />
                </span>
                <div className="link-txt">
                  <b>Mein Porsche Cockpit</b>
                  <small>Kachel „Ich@Porsche“ · Übersicht: Homeoffice- &amp; Bürotage</small>
                  {link.url ? (
                    <>
                      <a href={link.url} target="_blank" rel="noopener noreferrer" className="link-url">
                        {link.url}
                      </a>
                      <small className="muted">
                        Zuletzt geändert von {link.by || '—'}
                        {link.at ? ' am ' + f.fmtWithWeekday(new Date(link.at)) : ''}
                      </small>
                    </>
                  ) : (
                    <span className="pill amber">Noch kein Link hinterlegt</span>
                  )}
                </div>
                <div className="btn-row">
                  {link.url && (
                    <a className="btn small" href={link.url} target="_blank" rel="noopener noreferrer">
                      <Icon name="external" />
                      Öffnen
                    </a>
                  )}
                  <button type="button" className="btn small primary" onClick={() => setCockpit(true)}>
                    <Icon name="edit" />
                    {link.url ? 'Ändern' : 'Link festlegen'}
                  </button>
                </div>
              </div>
            </section>
          )}

          {showData && (
            <section className="settings-card" id="set-data">
              <h2>Daten &amp; Sicherung</h2>
              <div className="info-box">
                <Icon name="download" />
                Alle Daten liegen zentral in der Datenbank. Exporte für die Ablage erstellst du unter „Berichte / Export“.
              </div>
              <div className="btn-row">
                <button
                  className="btn primary"
                  onClick={() => {
                    const text = JSON.stringify({ app: 'DienstPlan Pro', exportedAt: new Date().toISOString(), data: { staff: data.staff, teams: data.teams, entries: data.entries, shiftTypes: data.shiftTypes, standbyTimes: data.standbyTimes } }, null, 1);
                    const size = saveFile(`dienstplan-sicherung-${isoDate(new Date())}.json`, text, 'application/json');
                    void logExport({ report: 'Datensicherung', format: 'JSON', rows: data.entries.length, status: 'Erfolgreich', size });
                    toast('Sicherung heruntergeladen.');
                  }}
                >
                  Daten herunterladen (.json)
                </button>
              </div>
              {admin && <BackupCard />}
              {admin && (
                <Row title="Alte Einträge archivieren" sub="Einträge, die älter als 12 Monate sind, werden als CSV-Datei gespeichert und danach aus der Datenbank entfernt.">
                  <button
                    className="btn"
                    onClick={async () => {
                      const cut = new Date();
                      cut.setFullYear(cut.getFullYear() - 1);
                      const cutIso = isoDate(cut);
                      const old = data.entries.filter((a) => a.date < cutIso).sort((a, b) => a.date.localeCompare(b.date));
                      if (!old.length) return toast('Keine Einträge älter als 12 Monate.');
                      if (!(await ask(`${old.length} Einträge vor dem ${f.fmt(cut)} werden als CSV-Datei gespeichert und danach entfernt. Fortfahren?`, 'Archivieren'))) return;
                      downloadCsv([ENTRY_HEAD, ...old.map((a) => entryRow(a, f))], `dienstplan-archiv-bis-${cutIso}.csv`);
                      void logExport({ report: 'Archiv', format: 'CSV', rows: old.length, status: 'Erfolgreich', range: 'bis ' + f.fmt(cut) });
                      await run(archiveOldEntries());
                    }}
                  >
                    Archivieren …
                  </button>
                </Row>
              )}
            </section>
          )}
        </div>
      </div>
      {cockpit && <CockpitDialog onClose={() => setCockpit(false)} onSave={(u) => run(setCockpitLink(u))} />}
    </>
  );
}

/** Monatsansicht wählen – mit kleiner Vorschau, wie es aussehen wird */
function LayoutPick({ value, onChange }: { value: 'calendar' | 'team'; onChange: (v: 'calendar' | 'team') => void }) {
  const opts: ['calendar' | 'team', string][] = [
    ['calendar', 'Kalender'],
    ['team', 'Team'],
  ];
  return (
    <div className="layout-pick" role="radiogroup" aria-label="Monatsansicht im Dienstplan">
      {opts.map(([k, label]) => (
        <button key={k} type="button" role="radio" aria-checked={value === k} className={`lp-opt${value === k ? ' on' : ''}`} onClick={() => onChange(k)}>
          <svg viewBox="0 0 120 72" aria-hidden="true" className="lp-prev">
            <rect x="0.5" y="0.5" width="119" height="71" rx="7" className="lp-frame" />
            {k === 'calendar' ? (
              <>
                {[0, 1, 2, 3, 4, 5, 6].map((c) => (
                  <rect key={'h' + c} x={8 + c * 15} y="7" width="12" height="4" rx="1.5" className="lp-head" />
                ))}
                {[0, 1, 2, 3].map((r) =>
                  [0, 1, 2, 3, 4, 5, 6].map((c) => (
                    <g key={r + '-' + c}>
                      <rect x={8 + c * 15} y={15 + r * 14} width="12" height="11" rx="2" className={c > 4 ? 'lp-we' : 'lp-cell'} />
                      {c < 5 && <rect x={9.5 + c * 15} y={17 + r * 14} width="9" height="3" rx="1.5" className={`lp-chip lp-c${(r + c) % 3}`} />}
                      {c < 5 && (r + c) % 2 === 0 && <rect x={9.5 + c * 15} y={21.5 + r * 14} width="7" height="3" rx="1.5" className={`lp-chip lp-c${(r + c + 1) % 3}`} />}
                    </g>
                  )),
                )}
              </>
            ) : (
              <>
                {Array.from({ length: 14 }, (_, c) => (
                  <rect key={'h' + c} x={30 + c * 6.2} y="7" width="4.6" height="4" rx="1" className="lp-head" />
                ))}
                {[0, 1, 2, 3, 4].map((r) => (
                  <g key={r}>
                    <circle cx="11" cy={19 + r * 11} r="3.2" className="lp-av" />
                    <rect x="16" y={17.5 + r * 11} width="10" height="3" rx="1.5" className="lp-head" />
                    {Array.from({ length: 14 }, (_, c) => (
                      <rect key={c} x={30 + c * 6.2} y={15.5 + r * 11} width="4.6" height="7" rx="1.2" className={c % 7 > 4 ? 'lp-we' : `lp-chip lp-c${(r + Math.floor(c / 3)) % 3}`} />
                    ))}
                  </g>
                ))}
              </>
            )}
          </svg>
          <span className="lp-label">{label}</span>
        </button>
      ))}
    </div>
  );
}

function Row({ title, sub, children }: { title: string; sub: string; children: React.ReactNode }) {
  return (
    <div className="setting-row">
      <div>
        <b>{title}</b>
        <small>{sub}</small>
      </div>
      {children}
    </div>
  );
}

/* ---------- Benachrichtigungen per E-Mail / Microsoft Teams ---------- */
function NotifySection() {
  const { data, user, prefs, setPrefs, toast } = useApp();
  const np = prefs.notifyExternal;
  const integ = normalizeIntegrations(data.settings.integrations);
  const me = data.staff.find((p) => p.id === user.id);
  const lead = user.role !== 'Mitarbeiter' || data.teams.some((t) => t.leaderId === user.id || t.deputyId === user.id);
  const events = NOTIFY_EVENTS.filter((e) => !e.lead || lead);
  const save = (next: ExternalNotifyPrefs) => {
    setPrefs({ notifyExternal: next });
    toast('Einstellungen gespeichert.');
  };
  return (
    <section className="settings-card" id="set-notify">
      <h2>Benachrichtigungen</h2>
      <div className={`info-box notify-status ${integ.connected ? 'is-live' : ''}`}>
        <Icon name={integ.connected ? 'check' : 'lock'} />
        <span>
          {integ.connected ? (
            <>
              <b>Mit Microsoft 365 verbunden.</b> E-Mail {channelLive(integ, 'mail') ? 'aktiv' : 'noch nicht freigeschaltet'} · Teams {channelLive(integ, 'teams') ? (me?.azure ? 'aktiv' : 'aktiv, sobald dein Konto mit Microsoft verknüpft ist') : 'noch nicht freigeschaltet'}.
            </>
          ) : (
            <>
              <b>Noch nicht aktiv.</b> E-Mail- und Teams-Benachrichtigungen werden verschickt, sobald ein Admin die Anbindung an Microsoft 365 eingerichtet hat (Einstellungen → Microsoft 365). Deine Auswahl wird schon jetzt gespeichert.
            </>
          )}
        </span>
      </div>
      {featureOn(data.settings, 'standbyReminder') && (
      <Row title="Erinnerung vor meiner Bereitschaft" sub="Glocke und Push aufs Handy – sowie per E-Mail/Teams, wenn unten eingeschaltet">
        <Segmented
          value={prefs.reminderHours ?? 12}
          options={[[0, 'Aus'], [1, '1 Std.'], [3, '3 Std.'], [12, '12 Std.'], [24, '1 Tag']]}
          onChange={(v) => {
            setPrefs({ reminderHours: v });
            toast(v ? `Erinnerung ${v === 24 ? 'einen Tag' : v === 1 ? 'eine Stunde' : v + ' Stunden'} vor Beginn.` : 'Erinnerung ausgeschaltet.');
          }}
        />
      </Row>
      )}
      <Row title="Per E-Mail benachrichtigen" sub={me?.email ? `An ${me.email}` : 'Keine E-Mail-Adresse hinterlegt – unter „Mein Konto“ eintragen'}>
        <Toggle on={np.mail} label="E-Mail-Benachrichtigungen" onChange={(v) => save({ ...np, mail: v })} />
      </Row>
      <Row title="In Microsoft Teams benachrichtigen" sub="Als Teams-Nachricht an dein Microsoft-Konto">
        <Toggle on={np.teams} label="Teams-Benachrichtigungen" onChange={(v) => save({ ...np, teams: v })} />
      </Row>
      <div className="notify-matrix" role="table" aria-label="Benachrichtigungen je Ereignis">
        <div className="nm-row nm-head" role="row">
          <span role="columnheader">Benachrichtigen bei</span>
          {NOTIFY_CHANNELS.map((ch) => (
            <span role="columnheader" key={ch.id} className={np[ch.id] ? '' : 'off'}>
              <Icon name={ch.icon} />
              {ch.label}
            </span>
          ))}
        </div>
        {events.map((e) => (
          <div className="nm-row" role="row" key={e.id}>
            <span role="cell" className="nm-txt">
              <b>{e.title}</b>
              <small>{e.sub}</small>
            </span>
            {NOTIFY_CHANNELS.map((ch) => (
              <span role="cell" key={ch.id} className="nm-cell">
                <Toggle
                  on={np[ch.id] && np.events[e.id][ch.id]}
                  disabled={!np[ch.id]}
                  label={`${e.title} per ${ch.label}`}
                  onChange={(v) => save({ ...np, events: { ...np.events, [e.id]: { ...np.events[e.id], [ch.id]: v } } })}
                />
              </span>
            ))}
          </div>
        ))}
      </div>
      <p className="notify-foot">Benachrichtigungen in der App (Glocke) stellst du unter „Mein Konto“ → „Benachrichtigungen“ ein.</p>
    </section>
  );
}

/* ---------- App installieren, Offline-Ansicht und Push auf diesem Gerät ---------- */
type PushState = 'loading' | 'unsupported' | 'ios-install' | 'denied' | 'off' | 'on' | 'busy';
/** Service Worker sicher bereitstellen (registrieren, falls nötig) – mit Zeitlimit statt endlosem Warten */
async function swReady(ms = 8000): Promise<ServiceWorkerRegistration> {
  const reg = (await navigator.serviceWorker.getRegistration('/')) || (await navigator.serviceWorker.register('/sw.js', { scope: '/' }));
  if (reg.active) return reg;
  return Promise.race([navigator.serviceWorker.ready, new Promise<never>((_, no) => setTimeout(() => no(new Error('Der Service Worker startet nicht – bitte Seite neu laden.')), ms))]);
}
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e || 'unbekannter Fehler'));
const b64ToBytes = (s: string) => {
  const b = atob((s + '='.repeat((4 - (s.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(b, (ch) => ch.charCodeAt(0));
};

function AppSection() {
  const { f, run, toast } = useApp();
  const pwa = usePwaInstall();
  const [push, setPush] = useState<PushState>('loading');
  const [saved, setSaved] = useState<number | null>(null);
  const supported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

  useEffect(() => {
    setSaved(offlineSavedAt());
    if (!supported()) {
      setPush(pwa.ios && !pwa.installed ? 'ios-install' : 'unsupported');
      return;
    }
    if (Notification.permission === 'denied') {
      setPush('denied');
      return;
    }
    let alive = true;
    swReady()
      .then((reg) => reg.pushManager.getSubscription())
      .then(async (sub) => {
        if (!sub) return alive && setPush('off');
        // Nur als „aktiv“ zeigen, wenn das Abo dieses Geräts dem angemeldeten Benutzer gehört
        const res = await checkPushSubscription(sub.endpoint);
        const mine = res.ok && !!res.data?.mine;
        if (!mine) await sub.unsubscribe().catch(() => false);
        if (alive) setPush(mine ? 'on' : 'off');
      })
      .catch(() => alive && setPush('off'));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const enable = async () => {
    setPush('busy');
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        setPush(perm === 'denied' ? 'denied' : 'off');
        return toast('Ohne Erlaubnis kann DienstPlan keine Benachrichtigungen anzeigen.');
      }
      const k = await run(getPushKey(), { silent: true });
      if (!k.ok || !k.data) return setPush('off');
      const reg = await swReady();
      const key = b64ToBytes(k.data.key);
      let sub = await reg.pushManager.getSubscription();
      // Altes Abo mit anderem Schlüssel verwerfen, sonst lehnt der Push-Dienst ab
      const old = sub?.options?.applicationServerKey ? new Uint8Array(sub.options.applicationServerKey) : null;
      if (sub && old && old.join() !== key.join()) {
        await sub.unsubscribe();
        sub = null;
      }
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      const res = await run(savePushSubscription(sub.toJSON() as never));
      setPush(res.ok ? 'on' : 'off');
      if (res.ok) void run(sendTestPush(), { silent: true });
    } catch (e) {
      setPush('off');
      toast(`Push konnte nicht aktiviert werden: ${errText(e)}`);
    }
  };
  const disable = async () => {
    setPush('busy');
    try {
      const reg = await swReady();
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await run(removePushSubscription(sub.endpoint));
        await sub.unsubscribe();
      }
    } finally {
      setPush('off');
    }
  };

  const pushSub: Record<PushState, string> = {
    loading: 'Wird geprüft …',
    busy: 'Einen Moment …',
    on: 'Aktiv – nur deine eigenen Mitteilungen (neue Einteilungen, Änderungen, Tauschanfragen) erscheinen auf diesem Gerät.',
    off: 'Mitteilungen auf diesem Gerät erhalten, auch wenn DienstPlan geschlossen ist.',
    denied: 'Mitteilungen sind für diese Seite blockiert – bitte in den Browser- bzw. Systemeinstellungen erlauben.',
    'ios-install': 'Auf dem iPhone/iPad zuerst DienstPlan zum Home-Bildschirm hinzufügen und von dort öffnen.',
    unsupported: 'Dieser Browser unterstützt keine Push-Mitteilungen.',
  };

  return (
    <section className="settings-card" id="set-app">
      <h2>App & Push</h2>
      <Row
        title="Als App installieren"
        sub={
          pwa.installed
            ? 'DienstPlan läuft bereits als installierte App.'
            : pwa.canPrompt
              ? 'Mit eigenem Symbol am Home-Bildschirm bzw. im Dock – startet ohne Browserleiste.'
              : pwa.ios
                ? 'In Safari auf „Teilen“ tippen und „Zum Home-Bildschirm“ wählen.'
                : 'Im Browser-Menü „App installieren“ bzw. „Zum Startbildschirm hinzufügen“ wählen.'
        }
      >
        {pwa.installed ? (
          <span className="pill teal">
            <Icon name="check" /> Installiert
          </span>
        ) : pwa.canPrompt ? (
          <button type="button" className="btn primary small" onClick={async () => (await pwa.install()) && toast('DienstPlan wurde installiert.')}>
            <Icon name="download" />
            Installieren
          </button>
        ) : null}
      </Row>
      <Row title="Offline-Ansicht" sub={saved ? `Dein Plan (90 Tage voraus) ist auf diesem Gerät gespeichert · Stand ${f.fmtIsoDate(new Date(saved).toISOString().slice(0, 10))}, ${new Date(saved).toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' })}` : 'Wird beim nächsten Öffnen mit Internet gespeichert.'}>
        <span className={`pill ${saved ? 'teal' : ''}`}>{saved ? 'Bereit' : 'Noch nicht'}</span>
      </Row>
      <Row title="Push-Mitteilungen auf diesem Gerät" sub={pushSub[push as PushState]}>
        <Toggle on={push === 'on'} disabled={!['on', 'off'].includes(push)} label="Push-Mitteilungen auf diesem Gerät" onChange={(v) => (v ? enable() : disable())} />
      </Row>
      {push === 'on' && (
        <div className="app-push-test">
          <button type="button" className="btn small" onClick={() => run(sendTestPush())}>
            <Icon name="bell" />
            Testnachricht senden
          </button>
        </div>
      )}
      <p className="notify-foot">Push gilt je Gerät und nur für die Person, die dort angemeldet ist – beim Abmelden oder wenn sich jemand anderes anmeldet, wird Push auf dem Gerät beendet. Welche Ereignisse du bekommst, richtet sich nach deinen Glocken-Einstellungen unter „Mein Konto“ → „Benachrichtigungen“.</p>
    </section>
  );
}

