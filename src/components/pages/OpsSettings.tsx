'use client';
/* Einstellungen (Admin): Teams-Wochenplan und automatische Sicherungen */
import { useEffect, useState } from 'react';
import { useApp } from '../AppProvider';
import { Icon, Toggle } from '../ui';
import { createManualBackup, getOpsState, saveDigestSettings, sendDigestTest, type OpsState } from '@/server/actions/ops';

function useOps() {
  const [state, setState] = useState<OpsState | null | undefined>(undefined);
  const load = () => getOpsState().then(setState);
  useEffect(() => {
    load();
  }, []);
  return [state, load] as const;
}

const when = (iso: string) => new Date(iso).toLocaleString('de-AT', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export function TeamsDigestCard() {
  const { data, run, toast } = useApp();
  const [state, load] = useOps();
  const [url, setUrl] = useState('');
  const [teams, setTeams] = useState<string[] | null>(null);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const d = state?.digest;
  const on = enabled ?? !!d?.enabled;
  const sel = teams ?? d?.teamIds ?? [];
  const dirty = enabled !== null || teams !== null || !!url.trim();
  const save = async () => {
    setBusy(true);
    const r = await run(saveDigestSettings({ enabled: on, url: url.trim() || undefined, teamIds: sel }));
    setBusy(false);
    if (r.ok) {
      setUrl('');
      setTeams(null);
      setEnabled(null);
      await load();
    }
  };
  return (
    <section className="settings-card ops-card" id="set-digest">
      <h2>Teams-Wochenplan</h2>
      <p className="muted ops-lead">Jeden Montag um ca. 7:30 Uhr erscheinen die Bereitschaften der Woche als übersichtliche Karte in einem Teams-Kanal – je Team mit Tag, Person, Uhrzeit und Service.</p>
      {state === undefined ? (
        <div className="cal-abo-skel" aria-busy="true" aria-label="Wird geladen" />
      ) : (
        <>
          <div className="ops-row">
            <div>
              <b>Wochenplan senden</b>
              <small className="muted">{d?.last ? `Zuletzt: ${when(d.last)} · ${d.lastStatus || ''}` : 'Noch nie gesendet.'}</small>
            </div>
            <Toggle on={on} label="Wochenplan senden" onChange={setEnabled} />
          </div>
          <label className="ops-field">
            <span>Adresse des Teams-Workflows</span>
            <input className="input" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder={d?.url || 'https://….logic.azure.com/workflows/…'} autoComplete="off" spellCheck={false} />
            <small className="muted">
              In Teams im gewünschten Kanal: <b>⋯ → Workflows → „Beim Empfang einer Webhookanforderung in einem Kanal posten“</b> – die angezeigte Adresse hier einfügen. {d?.url ? 'Leer lassen, um die gespeicherte Adresse zu behalten.' : ''}
            </small>
          </label>
          <div className="ops-field">
            <span>Teams im Wochenplan</span>
            <div className="ops-chips" role="group" aria-label="Teams im Wochenplan">
              <button type="button" className={`ops-chip${!sel.length ? ' on' : ''}`} aria-pressed={!sel.length} onClick={() => setTeams([])}>
                Alle Teams
              </button>
              {data.teams.map((t) => {
                const active = sel.includes(t.id);
                return (
                  <button key={t.id} type="button" className={`ops-chip${active ? ' on' : ''}`} aria-pressed={active} onClick={() => setTeams(active ? sel.filter((x) => x !== t.id) : [...sel, t.id])}>
                    {t.name}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="ops-actions">
            <button
              type="button"
              className="btn"
              disabled={busy || !d?.url || dirty}
              title={dirty ? 'Zuerst speichern' : !d?.url ? 'Zuerst eine Adresse speichern' : undefined}
              onClick={async () => {
                setBusy(true);
                await run(sendDigestTest());
                setBusy(false);
                await load();
              }}
            >
              <Icon name="chat" />
              Testnachricht senden
            </button>
            <button type="button" className="btn primary" disabled={busy || !dirty} onClick={() => (on && !d?.url && !url.trim() ? toast('Bitte zuerst die Adresse des Workflows einfügen.') : save())}>
              <Icon name="check" />
              Speichern
            </button>
          </div>
        </>
      )}
    </section>
  );
}

export function BackupCard() {
  const { run } = useApp();
  const [state, load] = useOps();
  const [busy, setBusy] = useState(false);
  if (state === null) return null;
  const list = state?.backups || [];
  const lastAuto = list.find((b) => b.kind === 'auto');
  return (
    <div className="ops-backup">
      <div className="ops-row">
        <div>
          <b>Automatische Sicherung</b>
          <small className="muted">
            Täglich um ca. 2:15 Uhr, die letzten 14 bleiben erhalten. {lastAuto ? `Letzte: ${when(lastAuto.createdAt)}.` : 'Die erste läuft heute Nacht.'}
          </small>
        </div>
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await run(createManualBackup());
            setBusy(false);
            await load();
          }}
        >
          <Icon name="refresh" />
          {busy ? 'Wird gesichert …' : 'Jetzt sichern'}
        </button>
      </div>
      {state === undefined ? (
        <div className="cal-abo-skel" aria-busy="true" aria-label="Wird geladen" />
      ) : list.length ? (
        <ul className="ops-list">
          {list.map((b) => (
            <li key={b.id}>
              <span className={`ops-kind ${b.kind}`}>{b.kind === 'auto' ? 'Auto' : 'Manuell'}</span>
              <span className="ops-when">{when(b.createdAt)}</span>
              <small className="muted">{b.summary ? `${b.summary.entries.toLocaleString('de-AT')} Einträge · ${b.summary.employees} Personen · ${b.summary.teams} Teams` : ''}</small>
              <small className="muted ops-size">{Math.max(1, Math.round(b.size / 1024)).toLocaleString('de-AT')} KB</small>
              <a className="btn ghost small" href={`/api/sicherung/${b.id}`} download aria-label={`Sicherung vom ${when(b.createdAt)} herunterladen`}>
                <Icon name="download" />
                Herunterladen
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <div className="wf-empty">
          <Icon name="download" />
          <span>Noch keine Sicherung vorhanden.</span>
        </div>
      )}
    </div>
  );
}
