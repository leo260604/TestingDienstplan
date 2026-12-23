'use client';
/* Einstellungen → Dashboard-Banner. Admin: alles. Teamleitung: nur Geburtstage & wichtige Infos für die eigenen Teams. */
import { useMemo, useState } from 'react';
import { useApp } from '../AppProvider';
import { DateRange, Field, Icon, Modal, ModalActions, MultiPick, Picker, Segmented, Toggle } from '../ui';
import { DateField } from '../ui/pickers';
import { DashBanner } from '../dashboard/DashBanner';
import { saveBanner, saveLeadBannerSlide } from '@/server/actions/account';
import { BANNER_DEFAULT, BANNER_LINKS, BANNER_THEME_KEYS, BANNER_THEMES, LEAD_BANNER_THEMES, slideStatus, type BannerSettings, type BannerSlide, type BannerTheme } from '@/lib/banner';
import { isoDate } from '@/lib/dates';

const STATUS: Record<string, [string, string]> = {
  aktiv: ['Wird angezeigt', 'ok'],
  geplant: ['Geplant', 'plan'],
  abgelaufen: ['Abgelaufen', 'old'],
  aus: ['Ausgeblendet', 'off'],
};

export function BannerAdmin() {
  const { data, user, run, ask, f, teamColor } = useApp();
  const lead = user.role !== 'Admin';
  const myTeams = data.teams.filter((t) => t.leaderId === user.id);
  const base: BannerSettings = data.settings.banner || BANNER_DEFAULT;
  /* Teamleitung arbeitet nur mit den eigenen Themen */
  const b: BannerSettings = lead ? { ...base, slides: data.settings.bannerOwn || [] } : base;
  const themes = lead ? LEAD_BANNER_THEMES : BANNER_THEME_KEYS;
  const [edit, setEdit] = useState<BannerSlide | null>(null);
  const today = isoDate(new Date());
  const save = (next: Partial<BannerSettings>, what: string) => run(saveBanner({ ...b, ...next }, what));
  /* Teamleitung: ein Thema speichern / löschen */
  const saveOne = (s: BannerSlide) => run(saveLeadBannerSlide(s));
  const fresh = (t: BannerTheme) => ({ ...newSlide(t), teams: lead ? myTeams.map((x) => x.id) : [] });
  const live = b.slides.filter((s) => slideStatus(s, today) === 'aktiv' && s.title);
  const move = (k: number, d: number) => {
    const list = b.slides.slice();
    const [x] = list.splice(k, 1);
    list.splice(k + d, 0, x);
    save({ slides: list }, 'Reihenfolge geändert');
  };
  const range = (s: BannerSlide) => (s.from || s.to ? `${s.from ? f.fmtIsoDate(s.from) : '…'} – ${s.to ? f.fmtIsoDate(s.to) : '…'}` : 'Immer');
  const teamsLabel = (s: BannerSlide) => (!s.teams?.length ? 'Alle Teams' : s.teams.length === 1 ? data.teams.find((t) => t.id === s.teams![0])?.name || '1 Team' : `${s.teams.length} Teams`);
  return (
    <section className="settings-card bn-admin" id="set-banner">
      <div className="bn-head">
        <div>
          <h2>Dashboard-Banner</h2>
          <p className="muted">
            {lead
              ? `Hinweise ganz oben im Dashboard deines Teams${myTeams.length > 1 ? ' bzw. deiner Teams' : ''}: Geburtstage und wichtige Infos. Nur Mitglieder der gewählten Teams sehen sie.`
              : 'Hinweise ganz oben im Dashboard, z. B. Feiertage, Geburtstage oder Ankündigungen. Mehrere Themen werden nacheinander gezeigt – zum Wischen oder automatisch.'}
          </p>
        </div>
        <button type="button" className="btn primary" onClick={() => setEdit(fresh(lead ? 'info' : 'feiertag'))}>
          <Icon name="plus" />
          Thema hinzufügen
        </button>
      </div>

      <div className="bn-preview">
        <div className="bn-preview-h">
          <span>Vorschau</span>
          <small className="muted">{lead ? 'Deine Themen' : 'So sehen es alle Teams'} heute{live.length ? ` · ${live.length} ${live.length === 1 ? 'Thema' : 'Themen'}` : ''}</small>
        </div>
        {b.enabled && live.length ? (
          <DashBanner settings={b} slides={live} preview />
        ) : (
          <div className="bn-empty">
            <Icon name="eye" />
            {b.enabled ? 'Heute wird kein Banner angezeigt – füge ein Thema hinzu oder passe den Zeitraum an.' : 'Der Banner ist ausgeschaltet.'}
          </div>
        )}
      </div>

      {!lead && (
      <div className="bn-opts">
        <div className={`vac-remove bn-opt${b.enabled ? ' on' : ''}`} onClick={() => save({ enabled: !b.enabled }, b.enabled ? 'ausgeschaltet' : 'eingeschaltet')}>
          <span className="vac-remove-txt">
            <b>Banner anzeigen</b>
            <small>Aus: Das Dashboard zeigt keinen Banner, die Themen bleiben gespeichert.</small>
          </span>
          <span onClick={(e) => e.stopPropagation()}>
            <Toggle on={b.enabled} label="Banner anzeigen" onChange={(v) => save({ enabled: v }, v ? 'eingeschaltet' : 'ausgeschaltet')} />
          </span>
        </div>
        <div className={`vac-remove bn-opt${b.autoplay ? ' on' : ''}`}>
          <span className="vac-remove-txt">
            <b>Automatisch weiterblättern</b>
            <small>Pausiert, solange jemand mit der Maus darüber ist.</small>
          </span>
          {b.autoplay && <Segmented value={b.interval} options={[[5, '5 s'], [8, '8 s'], [12, '12 s'], [20, '20 s']]} onChange={(v) => save({ interval: v }, `Wechsel alle ${v} Sekunden`)} />}
          <Toggle on={b.autoplay} label="Automatisch weiterblättern" onChange={(v) => save({ autoplay: v }, v ? 'automatisches Weiterblättern an' : 'automatisches Weiterblättern aus')} />
        </div>
      </div>
      )}

      <div className="bn-list">
        <div className="bn-list-h">
          <b>Themen</b>
          <span className="muted">{b.slides.length}</span>
        </div>
        {b.slides.length ? (
          b.slides.map((s, k) => {
            const st = slideStatus(s, today);
            return (
              <div className={`bn-row t-${s.theme}${st !== 'aktiv' ? ' dim' : ''}`} key={s.id}>
                <span className="bn-swatch" aria-hidden="true" />
                <button type="button" className="bn-row-main" onClick={() => setEdit(s)}>
                  <span className="bn-row-top">
                    <em>{BANNER_THEMES[s.theme].label}</em>
                    <span className={`bn-status ${STATUS[st][1]}`}>{STATUS[st][0]}</span>
                  </span>
                  <b>{s.title || 'Ohne Titel'}</b>
                  <small className="muted">
                    {range(s)} · {teamsLabel(s)}
                  </small>
                </button>
                <span className="bn-row-act">
                  <Toggle on={s.active} label={`${s.title} anzeigen`} onChange={(v) => (lead ? saveOne({ ...s, active: v }) : save({ slides: b.slides.map((x) => (x.id === s.id ? { ...x, active: v } : x)) }, `„${s.title}“ ${v ? 'eingeblendet' : 'ausgeblendet'}`))} />
                  {!lead && (
                    <>
                      <button type="button" className="icon-btn" aria-label="Nach oben" disabled={k === 0} onClick={() => move(k, -1)}>
                        <Icon name="chev" className="rot90" />
                      </button>
                      <button type="button" className="icon-btn" aria-label="Nach unten" disabled={k === b.slides.length - 1} onClick={() => move(k, 1)}>
                        <Icon name="chev" className="rot-90" />
                      </button>
                    </>
                  )}
                  <button type="button" className="icon-btn" aria-label="Bearbeiten" onClick={() => setEdit(s)}>
                    <Icon name="edit" />
                  </button>
                  <button
                    type="button"
                    className="icon-btn danger-text"
                    aria-label="Löschen"
                    onClick={async () => {
                      if (!(await ask(`Banner-Thema „${s.title || 'Ohne Titel'}“ löschen?`, 'Löschen'))) return;
                      if (lead) run(saveLeadBannerSlide(null, s.id));
                      else save({ slides: b.slides.filter((x) => x.id !== s.id) }, `„${s.title}“ gelöscht`);
                    }}
                  >
                    <Icon name="trash" />
                  </button>
                </span>
              </div>
            );
          })
        ) : (
          <div className="bn-none">
            <b>Noch keine Themen</b>
            <span className="muted">Wähle eine Vorlage – Text, Zeitraum und Teams kannst du danach anpassen.</span>
            <div className="bn-tpl-row">
              {themes.map((t) => (
                <button type="button" key={t} className={`bn-tpl t-${t}`} onClick={() => setEdit(fresh(t))}>
                  <i />
                  {BANNER_THEMES[t].label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      {edit && (
        <SlideEditor
          value={edit}
          isNew={!b.slides.some((x) => x.id === edit.id)}
          teamColor={teamColor}
          themes={themes}
          teamIds={lead ? myTeams.map((t) => t.id) : undefined}
          onClose={() => setEdit(null)}
          onSave={async (s) => {
            if (lead) {
              const r = await saveOne(s);
              if (r.ok) setEdit(null);
              return;
            }
            const exists = b.slides.some((x) => x.id === s.id);
            const r = await save({ slides: exists ? b.slides.map((x) => (x.id === s.id ? s : x)) : [...b.slides, s] }, exists ? `„${s.title}“ geändert` : `„${s.title}“ hinzugefügt`);
            if (r.ok) setEdit(null);
          }}
        />
      )}
    </section>
  );
}

function newSlide(theme: BannerTheme): BannerSlide {
  const t = BANNER_THEMES[theme];
  return { id: 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), theme, badge: t.badge, title: t.preset.title, text: t.preset.text, cta: t.preset.cta || '', link: t.preset.link || '', date: '', from: '', to: '', teams: [], active: true };
}

function SlideEditor({ value, isNew, onClose, onSave, teamColor, themes = BANNER_THEME_KEYS, teamIds }: { value: BannerSlide; isNew: boolean; onClose: () => void; onSave: (s: BannerSlide) => void; teamColor: (t: string) => string; themes?: BannerTheme[]; teamIds?: string[] }) {
  const { data } = useApp();
  const [s, setS] = useState<BannerSlide>(value);
  const [timed, setTimed] = useState(!!(value.from || value.to));
  const linkKind = !s.link ? '' : s.link.startsWith('/') ? s.link : 'url';
  const set = (p: Partial<BannerSlide>) => setS((x) => ({ ...x, ...p }));
  const pickTheme = (t: BannerTheme) => {
    const prev = BANNER_THEMES[s.theme];
    const nt = BANNER_THEMES[t];
    // Vorlagentexte nur ersetzen, wenn sie noch unverändert sind
    set({
      theme: t,
      badge: !s.badge || s.badge === prev.badge ? nt.badge : s.badge,
      title: !s.title || s.title === prev.preset.title ? nt.preset.title : s.title,
      text: !s.text || s.text === prev.preset.text ? nt.preset.text : s.text,
      cta: !s.cta || s.cta === prev.preset.cta ? nt.preset.cta || '' : s.cta,
      link: !s.link || s.link === prev.preset.link ? nt.preset.link || '' : s.link,
    });
  };
  const preview = useMemo(() => ({ ...s, title: s.title || 'Titel', from: '', to: '' }), [s]);
  const toggleTimed = (v: boolean) => {
    setTimed(v);
    if (v && !s.from) set({ from: isoDate(new Date()), to: s.date || '' });
  };
  const dateTheme = s.theme === 'feiertag' || s.theme === 'event' || s.theme === 'personal';
  const urlBad = linkKind === 'url' && !/^https:\/\/\S+\.\S+/i.test(s.link || '');
  return (
    <Modal
      title={isNew ? 'Banner-Thema hinzufügen' : 'Banner-Thema bearbeiten'}
      sub="Erscheint ganz oben im Dashboard."
      icon="spark"
      className="bn-modal"
      onClose={onClose}
      onSubmit={() => {
        if (urlBad) return;
        onSave({ ...s, from: timed ? s.from : '', to: timed ? s.to : '' });
      }}
      footer={<ModalActions onCancel={onClose} okLabel={isNew ? 'Hinzufügen' : 'Speichern'} disabled={!s.title.trim() || urlBad || (timed && !s.from) || (!!teamIds && !(s.teams || []).length)} />}
    >
      <div className="bn-modal-prev">
        <DashBanner settings={{ enabled: true, autoplay: false, interval: 8, slides: [preview] }} slides={[preview]} preview />
      </div>
      <div className="bn-themes" role="radiogroup" aria-label="Thema">
        {themes.map((t) => (
          <button type="button" role="radio" aria-checked={s.theme === t} key={t} className={`bn-tpl t-${t}${s.theme === t ? ' on' : ''}`} onClick={() => pickTheme(t)}>
            <i />
            {BANNER_THEMES[t].label}
          </button>
        ))}
      </div>
      <div className="bn-grid">
        <div className="bn-col">
          <Field label="Titel">
            <input required maxLength={90} value={s.title} onChange={(e) => set({ title: e.target.value })} placeholder="z. B. Feiertag: Sa, 26.12. – Stefanitag" />
          </Field>
          <Field label="Text" note={`${s.text.length}/180`}>
            <input maxLength={180} value={s.text} onChange={(e) => set({ text: e.target.value })} placeholder="Eine kurze Zeile mit dem Wichtigsten" />
          </Field>
          <div className="te-two">
            <Field label="Etikett">
              <input maxLength={30} value={s.badge} onChange={(e) => set({ badge: e.target.value })} placeholder="z. B. Wichtige Info" />
            </Field>
            {dateTheme && (
              <Field label="Datum für die Kalender-Kachel">
                <DateField value={s.date || ''} ariaLabel="Datum" onChange={(v) => set({ date: v })} />
              </Field>
            )}
          </div>
        </div>
        <div className="bn-col">
          <Field label="Button">
            <div className="te-two">
              <select value={linkKind} onChange={(e) => set({ link: e.target.value === 'url' ? 'https://' : e.target.value, cta: e.target.value ? s.cta || 'Öffnen' : '' })} aria-label="Ziel des Buttons">
                {BANNER_LINKS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
              {linkKind && <input maxLength={30} value={s.cta || ''} onChange={(e) => set({ cta: e.target.value })} placeholder="Beschriftung" aria-label="Beschriftung des Buttons" />}
            </div>
            {linkKind === 'url' && <input className="bn-url" value={s.link} onChange={(e) => set({ link: e.target.value.trim() })} placeholder="https://…" aria-label="Adresse" aria-invalid={urlBad} />}
          </Field>
          <Field label="Für wen?">
            <MultiPick
              items={data.teams.filter((t) => !teamIds || teamIds.includes(t.id)).map((t) => ({ value: t.id, label: t.name, color: teamColor(t.name) }))}
              selected={s.teams || []}
              onChange={(v) => set({ teams: v })}
              allLabel={teamIds ? 'Alle meine Teams' : 'Alle Teams'}
              emptyLabel={teamIds ? 'Bitte Team wählen' : 'Alle Teams'}
            />
          </Field>
          <div className={`vac-remove bn-opt${timed ? ' on' : ''}`} onClick={() => toggleTimed(!timed)}>
            <span className="vac-remove-txt">
              <b>Nur in einem Zeitraum anzeigen</b>
              <small>{timed ? 'Erscheint automatisch ab „Von“ und verschwindet nach „Bis“.' : 'Wird angezeigt, bis du es ausblendest.'}</small>
            </span>
            <span onClick={(e) => e.stopPropagation()}>
              <Toggle on={timed} label="Nur in einem Zeitraum anzeigen" onChange={toggleTimed} />
            </span>
          </div>
          {timed && <DateRange from={s.from || ''} to={s.to || ''} onFrom={(v) => set({ from: v })} onTo={(v) => set({ to: v })} toRequired={false} fromLabel="Sichtbar von" toLabel="Sichtbar bis" />}
        </div>
      </div>
    </Modal>
  );
}
