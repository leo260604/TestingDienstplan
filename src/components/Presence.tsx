'use client';
/* Teams-Status (Microsoft 365) – wird nur geladen, wenn ein Admin die Funktion eingeschaltet hat */
import { useEffect, useMemo, useState } from 'react';
import { useApp } from './AppProvider';
import { ACTIVITY_LABEL, normalizeIntegrations, PRESENCE_LABEL, type PresenceInfo } from '@/lib/notifications';
import { getTeamsPresence } from '@/server/actions/microsoft';

/** Status für die angegebenen Personen; aktualisiert sich jede Minute, solange die Seite sichtbar ist */
export function usePresence(ids: string[]): Record<string, PresenceInfo> {
  const { data } = useApp();
  const integ = normalizeIntegrations(data.settings.integrations);
  const on = integ.connected && integ.presence.enabled;
  const linked = useMemo(() => ids.filter((id) => data.staff.find((p) => p.id === id)?.azure).sort(), [ids, data.staff]);
  const key = linked.join(',');
  const [map, setMap] = useState<Record<string, PresenceInfo>>({});
  useEffect(() => {
    if (!on || !linked.length) return;
    let alive = true;
    const load = () =>
      getTeamsPresence(linked)
        .then((r) => alive && r.ok && setMap(r.data || {}))
        .catch(() => undefined);
    void load();
    const t = setInterval(() => document.visibilityState === 'visible' && void load(), 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, key]);
  return on ? map : {};
}

export const presenceText = (p?: PresenceInfo) => {
  if (!p) return '';
  const base = PRESENCE_LABEL[p.availability]?.label || p.availability;
  const act = ACTIVITY_LABEL[p.activity];
  return act && act !== base ? `${base} · ${act}` : base;
};

/** Farbiger Punkt (für Avatare) */
export function PresenceDot({ p }: { p?: PresenceInfo }) {
  if (!p) return null;
  const tone = PRESENCE_LABEL[p.availability]?.tone || 'gray';
  return <i className={`presence-dot tone-${tone}`} title={`Teams: ${presenceText(p)}`} aria-label={`Teams-Status: ${presenceText(p)}`} />;
}

/** Punkt + Text */
export function PresenceLabel({ p }: { p?: PresenceInfo }) {
  if (!p) return null;
  const tone = PRESENCE_LABEL[p.availability]?.tone || 'gray';
  return (
    <span className={`presence-label tone-${tone}`} title="Status in Microsoft Teams">
      <i />
      {presenceText(p)}
    </span>
  );
}
