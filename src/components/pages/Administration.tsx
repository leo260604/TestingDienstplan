'use client';
/* Administration: Abteilungen, Teams, Verantwortliche, Mitglieder und Teamregeln */
import { WEEKDAYS_SHORT } from '@/lib/staffing';
import { useState, type CSSProperties, type DragEvent } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'next/navigation';
import { useApp } from '../AppProvider';
import { Avatar, ColorChoice, Field, finePointer, Heading, Icon, Meter, Modal, ModalActions, Picker, Segmented, TeamColorChoice, Toggle } from '../ui';
import { adminCaps, adminTeams, canEdit, canView, hoModelTeams, teamSettings } from '@/lib/access';
import { EmployeeDialog } from './Contacts';
import { setHoModel } from '@/server/actions/account';
import { hoProblem, hoQuota, hoQuotaText, type HoModel } from '@/lib/homeoffice';
import { colorClash, distinctTeamColor, freeTeamColors } from '@/lib/colors';
import { roleLabel, visibleRole } from '@/lib/permissions';
import { createTeam, deleteDepartment, deleteTeam, moveTeamToDepartment, saveDepartment, saveTeam } from '@/server/actions/admin';
import type { Department, Person, SelfMode, Team, TeamSettings } from '@/lib/types';

const mark = (name: string) => String(name).replace(/^Team\s+/, '').slice(0, 2).toUpperCase() || 'T';

export function Administration() {
  const { ctx, data, user, teamColor, run } = useApp();
  const params = useSearchParams();
  const [filter, setFilter] = useState<'all' | 'complete' | 'open'>('all');
  const [q, setQ] = useState('');
  const [openTeam, setOpenTeam] = useState<string | null>(() => params.get('team'));
  const [dept, setDept] = useState<Department | 'new' | null>(null);
  const [create, setCreate] = useState(false);
  const [dragTeam, setDragTeam] = useState<string | null>(null);
  const [dropOn, setDropOn] = useState<string | null>(null);
  if (!canView(ctx, 'Administration')) return <Heading title="Administration" />;
  const caps = adminCaps(ctx);
  const mine = adminTeams(ctx);
  if (!mine.length)
    return (
      <>
        <Heading title="Administration" />
        <div className="empty-note">Dir ist derzeit kein Team als Teamleitung oder Stellvertretung zugeordnet.</div>
      </>
    );
  const members = new Set(mine.flatMap((t) => t.memberIds));
  const withLead = mine.filter((t) => t.leaderId).length;
  const swapOn = mine.filter((t) => teamSettings(t).swap).length;
  const selfOn = mine.filter((t) => {
    const s = teamSettings(t);
    return s.selfDuty !== 'none' || s.selfStandby !== 'none';
  }).length;
  const ql = q.toLowerCase();
  const list = mine.filter((t) => {
    if (filter === 'complete' && !t.leaderId) return false;
    if (filter === 'open' && t.leaderId) return false;
    return !ql || t.name.toLowerCase().includes(ql) || data.staff.some((p) => t.memberIds.includes(p.id) && p.name.toLowerCase().includes(ql));
  });
  const depts = user.role === 'Admin' || (user.role === 'Abteilungsleiter' && caps.all) ? data.departments : user.role === 'Abteilungsleiter' ? data.departments.filter((d) => d.headId === user.id) : [];
  const deptOf = (t: Team) => data.departments.find((d) => d.teamIds.includes(t.id));
  const person = (id: string, label: string) => {
    const p = data.staff.find((x) => x.id === id);
    return (
      <div className="ta-person">
        {p ? <Avatar name={p.name} size={26} /> : <span className="pp-none">–</span>}
        <span>
          <small>{label}</small>
          <b className={p ? '' : 'muted'}>{p ? p.name : 'nicht besetzt'}</b>
        </span>
      </div>
    );
  };
  const badges = (t: Team) => {
    const st = teamSettings(t);
    const lbl = (m: SelfMode) => (m === 'all' ? 'alle' : 'ausgewählte');
    return (
      <>
        <span className={`ta-badge ${st.swap ? 'on' : 'off'}`}>
          <Icon name="refresh" />
          Tausch {st.swap ? 'an' : 'aus'}
        </span>
        {st.selfDuty !== 'none' && (
          <span className="ta-badge on">
            <Icon name="cal" />
            Dienste: {lbl(st.selfDuty)}
          </span>
        )}
        {st.selfStandby !== 'none' && (
          <span className="ta-badge on">
            <Icon name="moon" />
            Bereitschaft: {lbl(st.selfStandby)}
          </span>
        )}
      </>
    );
  };
  const card = (t: Team) => {
    const mem = data.staff.filter((p) => t.memberIds.includes(p.id));
    const color = teamColor(t);
    const complete = !!t.leaderId;
    return (
      <button
        key={t.id}
        type="button"
        className={`ta-card${dragTeam === t.id ? ' dragging' : ''}`}
        style={{ '--team': color } as CSSProperties}
        onClick={() => setOpenTeam(t.id)}
        draggable={canMove}
        onDragStart={(e) => {
          e.dataTransfer.setData('text/plain', t.id);
          e.dataTransfer.effectAllowed = 'move';
          setDragTeam(t.id);
        }}
        onDragEnd={() => {
          setDragTeam(null);
          setDropOn(null);
        }}
        title={canMove ? 'Klicken zum Öffnen · ziehen, um das Team einer anderen Abteilung zuzuordnen' : undefined}
      >
        <span className="ta-card-top">
          <span className="ta-mark">{mark(t.name)}</span>
          <span className="ta-title">
            <b>{t.name}</b>
            <small>
              {mem.length} {mem.length === 1 ? 'Mitglied' : 'Mitglieder'}
              {deptOf(t) ? ` · ${deptOf(t)!.name}` : ''}
            </small>
          </span>
          <span className={`team-status ${complete ? 'complete' : 'incomplete'}`}>{complete ? 'Vollständig' : 'Teamleitung fehlt'}</span>
        </span>
        <span className="ta-people one">{person(t.leaderId, 'Teamleitung')}</span>
        <span className="ta-badges">{badges(t)}</span>
        <span className="ta-foot">
          <span className="avatar-stack">
            {mem.slice(0, 7).map((p) => (
              <Avatar key={p.id} name={p.name} color={color} size={26} />
            ))}
            {mem.length > 7 && <span className="more">+{mem.length - 7}</span>}
          </span>
          <span className="ta-edit">
            {caps.settings ? 'Bearbeiten' : 'Ansehen'}
            <Icon name="chev" />
          </span>
        </span>
      </button>
    );
  };
  const grouped = depts.length > 0;
  /* Teams per Drag & Drop in eine Abteilung ziehen (nur wer Abteilungen verwalten darf) */
  const canMove = !!caps.dept && grouped;
  const dropProps = (key: string, deptId: string | null) =>
    canMove
      ? {
          onDragOver: (e: DragEvent) => {
            if (!dragTeam) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            if (dropOn !== key) setDropOn(key);
          },
          onDragLeave: (e: DragEvent) => {
            if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setDropOn((k) => (k === key ? null : k));
          },
          onDrop: (e: DragEvent) => {
            e.preventDefault();
            const id = e.dataTransfer.getData('text/plain') || dragTeam;
            setDragTeam(null);
            setDropOn(null);
            if (id) run(moveTeamToDepartment(id, deptId));
          },
        }
      : {};
  return (
    <>
      <Heading
        title="Administration"
        actions={
          <>
            {caps.dept && (
              <button className="btn" onClick={() => setDept('new')}>
                <Icon name="build" />
                Abteilung anlegen
              </button>
            )}
            {caps.create && (
              <button className="btn primary" onClick={() => setCreate(true)}>
                <Icon name="plus" />
                Team anlegen
              </button>
            )}
          </>
        }
      />
      <div className="stats ta-stats">
        <div className="stat-card">
          <div>
            <div className="stat-label">{caps.all ? 'Teams' : 'Deine Teams'}</div>
            <div className="stat-value">{mine.length}</div>
            <div className="stat-note">
              {members.size} Mitglieder{data.departments.length ? ` · ${data.departments.length} ${data.departments.length === 1 ? 'Abteilung' : 'Abteilungen'}` : ''}
            </div>
          </div>
        </div>
        <div className="stat-card">
          <div>
            <div className="stat-label">Teamleitung besetzt</div>
            <div className="stat-value">
              {withLead} / {mine.length}
            </div>
            <Meter pct={(withLead / mine.length) * 100} warn={withLead < mine.length} />
          </div>
        </div>
        <div className="stat-card">
          <div>
            <div className="stat-label">Diensttausch aktiv</div>
            <div className="stat-value">
              {swapOn} / {mine.length}
            </div>
            <Meter pct={(swapOn / mine.length) * 100} />
          </div>
        </div>
        <div className="stat-card">
          <div>
            <div className="stat-label">Selbst eintragen</div>
            <div className="stat-value">{selfOn}</div>
            <div className="stat-note">{selfOn === 1 ? 'Team erlaubt' : 'Teams erlauben'} eigene Einträge</div>
          </div>
        </div>
      </div>
      <div className="list-toolbar ta-toolbar">
        <label className="search-field">
          <Icon name="search" />
          <input type="search" placeholder="Team oder Person suchen …" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <div className="chip-row">
          {(
            [
              ['all', `Alle · ${mine.length}`],
              ['complete', `Vollständig · ${withLead}`],
              ['open', `Teamleitung fehlt · ${mine.length - withLead}`],
            ] as const
          ).map(([k, l]) => (
            <button key={k} type="button" className={`chip ${filter === k ? 'active' : ''}`} onClick={() => setFilter(k)}>
              {l}
            </button>
          ))}
        </div>
      </div>
      {grouped ? (
        <>
          {depts.map((d) => {
            const ts = list.filter((t) => d.teamIds.includes(t.id));
            if (!ts.length && (q || filter !== 'all')) return null;
            const head = data.staff.find((p) => p.id === d.headId);
            return (
              <section key={d.id} className={`dept-group${dropOn === d.id ? ' drop-over' : ''}${dragTeam && deptOf(data.teams.find((x) => x.id === dragTeam)!)?.id !== d.id ? ' drop-ok' : ''}`} style={{ '--dept': d.color } as CSSProperties} {...dropProps(d.id, d.id)}>
                <div className="dept-head">
                  <span className="dept-ic">
                    <Icon name="build" />
                  </span>
                  <div className="dept-title">
                    <b>{d.name}</b>
                    <small>
                      {d.teamIds.length} Teams · {new Set(data.teams.filter((t) => d.teamIds.includes(t.id)).flatMap((t) => t.memberIds)).size} Mitglieder
                    </small>
                  </div>
                  <div className="dept-lead">
                    {head ? <Avatar name={head.name} color={d.color} size={28} /> : <span className="pp-none">–</span>}
                    <span>
                      <small>Abteilungsleitung</small>
                      <b className={head ? '' : 'muted'}>{head ? head.name : 'nicht besetzt'}</b>
                    </span>
                  </div>
                  {caps.dept && (
                    <button type="button" className="btn small" onClick={() => setDept(d)}>
                      <Icon name="edit" />
                      Bearbeiten
                    </button>
                  )}
                </div>
                <div className="ta-grid">{ts.length ? ts.map(card) : <div className="empty-note">Dieser Abteilung sind noch keine Teams zugeordnet.</div>}</div>
              </section>
            );
          })}
          {caps.all && (list.some((t) => !deptOf(t)) || (dragTeam && canMove)) && (
            <section className={`dept-group dept-none${dropOn === 'none' ? ' drop-over' : ''}${dragTeam ? ' drop-ok' : ''}`} {...dropProps('none', null)}>
              <div className="dept-head">
                <span className="dept-ic">
                  <Icon name="users" />
                </span>
                <div className="dept-title">
                  <b>Ohne Abteilung</b>
                  <small>{list.filter((t) => !deptOf(t)).length} Teams</small>
                </div>
              </div>
              <div className="ta-grid">{list.filter((t) => !deptOf(t)).map(card)}</div>
            </section>
          )}
        </>
      ) : (
        <>
          {caps.dept && (
            <div className="dept-hint">
              <Icon name="build" />
              <div>
                <b>Abteilungen</b>
                <small>Fasse Teams zu Abteilungen zusammen und bestimme jeweils eine Abteilungsleitung.</small>
              </div>
              <button type="button" className="btn" onClick={() => setDept('new')}>
                <Icon name="plus" />
                Abteilung anlegen
              </button>
            </div>
          )}
          <div className="ta-grid">{list.length ? list.map(card) : <div className="empty-note">Keine Teams gefunden.</div>}</div>
        </>
      )}
      {openTeam && mine.some((t) => t.id === openTeam) && <TeamEditor team={mine.find((t) => t.id === openTeam)!} onClose={() => setOpenTeam(null)} />}
      {dept && <DeptEditor dept={dept === 'new' ? null : dept} onClose={() => setDept(null)} />}
      {create && <CreateTeam onClose={() => setCreate(false)} onCreated={(id) => { setCreate(false); setOpenTeam(id); }} />}
    </>
  );
}

function CreateTeam({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { data, run, teamColor } = useApp();
  const others = data.teams.map((t) => ({ id: t.id, color: teamColor(t), name: t.name }));
  const swatches = freeTeamColors(others);
  const [name, setName] = useState('');
  const [color, setColor] = useState(swatches[0] || '#14a1a9');
  const [dept, setDept] = useState('');
  const dup = data.teams.some((t) => t.name.toLowerCase() === name.trim().toLowerCase());
  return (
    <Modal
      title="Neues Team anlegen"
      sub="Danach legst du Mitglieder, Teamleitung und Stellvertretung fest."
      icon="users"
      headStyle={{ background: color, color: '#fff', boxShadow: `0 6px 16px -6px ${color}` }}
      className="form-dialog nt-modal"
      onClose={onClose}
      onSubmit={async () => {
        const r = await run(createTeam({ name, color, departmentId: dept || undefined }));
        if (r.ok && r.data) onCreated(r.data.id);
      }}
      footer={<ModalActions onCancel={onClose} okLabel="Team anlegen" disabled={!name.trim() || dup} />}
    >
      <div className="wp-field">
        <label className="wp-label" htmlFor="nt-name">
          Teamname
        </label>
        <div className={`nt-input${dup ? ' bad' : ''}`} style={{ '--c': color } as CSSProperties}>
          <span className="nt-input-ic">
            <Icon name="users" />
          </span>
          <input id="nt-name" maxLength={60} autoComplete="off" placeholder="z. B. Team Ost" required value={name} autoFocus onChange={(e) => setName(e.target.value)} />
          <span className="nt-count">{name.length}/60</span>
        </div>
        <small className={`wp-note nt-msg${dup ? ' bad' : ''}`}>{dup ? 'Ein Team mit diesem Namen existiert bereits.' : 'Der Name erscheint im Dienstplan, in der Bereitschaft und in den Filtern.'}</small>
      </div>
      <Field label="Teamfarbe" note="Jede Farbe gibt es nur einmal – angezeigt werden nur freie Farben.">
        <TeamColorChoice value={color} onChange={(c) => setColor(distinctTeamColor(c, others))} swatches={swatches} taken={(c) => colorClash(c, others)?.name || null} />
      </Field>
      {data.departments.length > 0 && (
        <Field label={<>Abteilung <span className="muted">(optional)</span></>}>
          <Picker value={dept} onChange={setDept} noneLabel="Keine Abteilung" options={data.departments.map((d) => ({ value: d.id, label: d.name, sub: `${d.teamIds.length} Teams`, pic: 'icon', icon: 'build', color: d.color }))} />
        </Field>
      )}
      <div className="wp-summary nt-preview">
        <span className="nt-badge" style={{ '--c': color } as CSSProperties}>
          {(name.trim() || 'T').replace(/^Team\s+/i, '').slice(0, 2).toUpperCase() || 'T'}
        </span>
        <div>
          <b>{name.trim() || 'Neues Team'}</b>
          <small>
            0 Mitglieder{dept ? ' · ' + (data.departments.find((x) => x.id === dept)?.name || '') : ''} · {data.teams.length + 1} von 20 Teams
          </small>
        </div>
      </div>
    </Modal>
  );
}

function TeamEditor({ team, onClose }: { team: Team; onClose: () => void }) {
  const { ctx, data, user, run, ask, teamColor } = useApp();
  const caps = adminCaps(ctx);
  const st = teamSettings(team);
  const [tab, setTab] = useState<'general' | 'members' | 'rules' | 'ho'>('general');
  const canHo = hoModelTeams(ctx).some((t) => t.id === team.id);
  const savedHo = data.settings.hoModels || {};
  const [ho, setHo] = useState<Record<string, HoModel | ''>>(() => Object.fromEntries(team.memberIds.map((id) => [id, (savedHo[id] as HoModel) || ''])));
  /* Homeoffice-Modelle speichern (nur geänderte, gruppiert nach Modell) */
  const saveHo = async () => {
    const groups: Record<string, string[]> = {};
    (Object.entries(ho) as [string, HoModel | ''][]).forEach(([id, m]) => {
      if ((savedHo[id] || '') !== m) (groups[m] ||= []).push(id);
    });
    for (const [m, ids] of Object.entries(groups) as [string, string[]][]) {
      const r = await run(setHoModel(ids, (m || null) as HoModel | null), { silent: true });
      if (!r.ok) return false;
    }
    return true;
  };
  const [d, setD] = useState({ name: team.name, color: teamColor(team), memberIds: [...team.memberIds], leaderId: team.leaderId, deputyId: team.deputyId, settings: { ...st } as TeamSettings });
  const [mq, setMq] = useState('');
  /* Mitglieder: nur das Team; „+“ öffnet die Auswahl weiterer Mitarbeiter, ein Klick öffnet den Mitarbeiter (wie in den Kontakten) */
  const [adding, setAdding] = useState(false);
  const [emp, setEmp] = useState<{ person: Person | null; preset: string[] } | null>(null);
  const canEmp = user.role === 'Admin' || canEdit(ctx, 'Kontakte');
  const others = data.teams.map((t) => ({ id: t.id, color: teamColor(t), name: t.name }));
  const mem = data.staff.filter((p) => d.memberIds.includes(p.id)).sort((a, b) => a.name.localeCompare(b.name, 'de'));
  const people = mem.filter((p) => !mq || p.name.toLowerCase().includes(mq.toLowerCase()));
  /* Nach dem Speichern im Mitarbeiter-Dialog die Mitgliedschaft im Entwurf nachziehen, damit „Speichern“ sie nicht überschreibt */
  const afterEmp = (id: string, teamNames: string[]) => {
    const on = teamNames.includes(team.name);
    if (on !== d.memberIds.includes(id)) toggleMember(id, on);
  };
  /* Überblick für „Allgemein“ */
  const ov = (() => {
    const now = new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const mine = data.entries.filter((e) => e.team === team.name);
    const duties = mine.filter((e) => e.kind === 'Dienstplan' && !e.isAbsence && e.date.startsWith(ym)).length;
    const pendingDays = mine.filter((e) => e.approval === 'pending');
    const pendingPeople = new Set(pendingDays.map((e) => e.employee)).size;
    const hoCount = d.memberIds.filter((id) => ho[id]).length;
    const monthName = now.toLocaleDateString('de-AT', { month: 'long' });
    const modeTxt = (m: string, ids: string[]) => (m === 'all' ? 'alle' : m === 'selected' ? `${ids.length} ausgewählt` : 'niemand');
    const rules: [string, string, boolean][] = [
      ['refresh', 'Diensttausch', d.settings.swap],
      ['work', 'Bürotage gesperrt', d.settings.officeLock],
      ['cal', 'Dienste am Wochenende', d.settings.weekendDuty],
      ['clock', d.settings.dutyLabel === 'time' ? 'Anzeige: Uhrzeit' : 'Anzeige: Kürzel', true],
      ['cal', `Dienste selbst: ${modeTxt(d.settings.selfDuty, d.settings.selfDutyIds)}`, d.settings.selfDuty !== 'none'],
      ['moon', `Bereitschaft selbst: ${modeTxt(d.settings.selfStandby, d.settings.selfStandbyIds)}`, d.settings.selfStandby !== 'none'],
      ['travel', `Urlaub ohne Freigabe: ${modeTxt(d.settings.selfVacation, d.settings.selfVacationIds)}`, d.settings.selfVacation !== 'none'],
    ];
    const minSum = (d.settings.minStaff || []).some((n) => n > 0);
    return { duties, pendingPeople, pendingDays: pendingDays.length, hoCount, monthName, rules, minSum };
  })();
  const setS = (patch: Partial<TeamSettings>) => setD({ ...d, settings: { ...d.settings, ...patch } });
  const toggleMember = (id: string, on: boolean) => {
    const p = data.staff.find((x) => x.id === id);
    const memberIds = on ? [...d.memberIds, id] : d.memberIds.filter((x) => x !== id);
    let { leaderId, deputyId } = d;
    if (!on && leaderId === id) leaderId = '';
    if (!on && deputyId === id) deputyId = '';
    if (on && p?.role === 'Teamleiter' && !leaderId) leaderId = id;
    if (on && p?.role === 'Deputy' && !deputyId) deputyId = id;
    setD({ ...d, memberIds, leaderId, deputyId });
  };
  /* Mehrere auf einmal hinzufügen (Teamleiter/Stellvertretung übernehmen ihre Funktion, wenn sie noch frei ist) */
  const addMembers = (ids: string[]) => {
    let { leaderId, deputyId } = d;
    const fresh = ids.filter((id) => !d.memberIds.includes(id));
    fresh.forEach((id) => {
      const role = data.staff.find((x) => x.id === id)?.role;
      if (role === 'Teamleiter' && !leaderId) leaderId = id;
      if (role === 'Deputy' && !deputyId) deputyId = id;
    });
    setD({ ...d, memberIds: [...d.memberIds, ...fresh], leaderId, deputyId });
  };
  const unsaved = (id: string) => !team.memberIds.includes(id);
  return (
    <div className="modal-backdrop app-dialog" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal te-modal te-wide" role="dialog" aria-modal="true" style={{ '--team': d.color } as CSSProperties}>
        <div className="te-head">
          <span className="ta-mark">{mark(d.name)}</span>
          <div>
            <h2>{d.name}</h2>
            <p className="small muted">
              {d.memberIds.length} Mitglieder · Teamleitung: {data.staff.find((p) => p.id === d.leaderId)?.name || '—'}
            </p>
          </div>
          <button className="icon-btn" type="button" aria-label="Schließen" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="te-tabs" role="tablist">
          {(
            [
              ['general', 'Allgemein'],
              ['members', 'Mitglieder'],
              ['rules', 'Teamregeln'],
              ...(canHo ? ([['ho', 'Homeoffice']] as const) : []),
            ] as const
          ).map(([k, l]) => (
            <button key={k} type="button" role="tab" className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>
              {l}
              {k === 'members' && <span className="te-n">{d.memberIds.length}</span>}
            </button>
          ))}
        </div>
        <div className="te-body">
          {tab === 'general' && (
            <div className="te-sec te-general">
              <div className="te-gcol">
              <h4 className="ts-col-h">Team</h4>
              <Field label="Teamname">
                <input value={d.name} maxLength={60} disabled={!caps.structure} onChange={(e) => setD({ ...d, name: e.target.value })} />
              </Field>
              <Field label="Teamfarbe" note="Wird auch für die Bereitschaft verwendet. Jede Farbe gibt es nur einmal.">
                <TeamColorChoice value={d.color} onChange={(color) => setD({ ...d, color })} swatches={freeTeamColors(others, team.id)} taken={(c) => colorClash(c, others, team.id)?.name || null} disabled={!caps.color} />
              </Field>
              </div>
              <div className="te-gcol">
              <h4 className="ts-col-h">Verantwortliche</h4>
              <div className="te-two">
                <Field label="Teamleitung">
                  <Picker value={d.leaderId} onChange={(leaderId) => setD({ ...d, leaderId })} disabled={!caps.structure} noneLabel="Nicht besetzt" options={mem.map((p) => ({ value: p.id, label: p.name, sub: roleLabel(visibleRole(p.role, user.role)), pic: 'person' }))} />
                </Field>
                <Field label="Stellvertretung">
                  <Picker value={d.deputyId} onChange={(deputyId) => setD({ ...d, deputyId })} disabled={!caps.structure} noneLabel="Nicht besetzt" options={mem.filter((p) => p.id !== d.leaderId).map((p) => ({ value: p.id, label: p.name, sub: roleLabel(visibleRole(p.role, user.role)), pic: 'person' }))} />
                </Field>
              </div>
              <small className="muted">{caps.structure ? 'Teamleitung und Stellvertretung werden aus den Mitgliedern gewählt. Wer mit der Rolle „Teamleiter“ bzw. „Stellvertretung“ als Mitglied hinzugefügt wird, übernimmt diese Funktion automatisch.' : 'Name, Verantwortliche und Mitglieder ändert die Administration.'}</small>
              </div>
              <div className="te-ov">
                <h4 className="ts-col-h">Auf einen Blick</h4>
                <div className="te-ov-stats">
                  <button type="button" className="te-stat" onClick={() => setTab('members')}>
                    <span className="te-stat-ic"><Icon name="users" /></span>
                    <b>{d.memberIds.length}</b>
                    <small>Mitglieder</small>
                  </button>
                  <div className="te-stat">
                    <span className="te-stat-ic"><Icon name="cal" /></span>
                    <b>{ov.duties}</b>
                    <small>Dienste im {ov.monthName}</small>
                  </div>
                  <div className={`te-stat${ov.pendingPeople ? ' is-warn' : ''}`}>
                    <span className="te-stat-ic"><Icon name="travel" /></span>
                    <b>{ov.pendingPeople}</b>
                    <small>{ov.pendingPeople === 1 ? 'Urlaubsantrag offen' : 'Urlaubsanträge offen'}</small>
                  </div>
                  {canHo ? (
                    <button type="button" className="te-stat" onClick={() => setTab('ho')}>
                      <span className="te-stat-ic"><Icon name="home" /></span>
                      <b>{ov.hoCount}</b>
                      <small>mit Homeoffice-Modell</small>
                    </button>
                  ) : (
                    <div className="te-stat">
                      <span className="te-stat-ic"><Icon name="shield" /></span>
                      <b>{ov.rules.filter((r) => r[2]).length}</b>
                      <small>aktive Regeln</small>
                    </div>
                  )}
                </div>
                <div className="te-ov-rules">
                  <span className="te-ov-rules-l">Teamregeln</span>
                  <span className="te-rule-chips">
                    {ov.rules.map(([ic, l, on]) => (
                      <span key={l} className={`te-rule-chip${on ? ' on' : ''}`}>
                        <Icon name={ic} />
                        {on || ic === 'clock' ? l : l.replace(/^Dienste am Wochenende$/, 'Kein Wochenende').replace(/^Diensttausch$/, 'Kein Diensttausch').replace(/^Bürotage gesperrt$/, 'Bürotage frei')}
                      </span>
                    ))}
                    {ov.minSum && (
                      <span className="te-rule-chip on">
                        <Icon name="users" />
                        Mindestbesetzung {WEEKDAYS_SHORT.map((w, i) => (d.settings.minStaff?.[i] ? `${w} ${d.settings.minStaff[i]}` : '')).filter(Boolean).slice(0, 3).join(', ')}
                      </span>
                    )}
                  </span>
                  <button type="button" className="btn small" onClick={() => setTab('rules')}>
                    Bearbeiten
                    <Icon name="chev" />
                  </button>
                </div>
              </div>
            </div>
          )}
          {tab === 'members' && (
            <div className="te-sec">
              <div className="te-mhead">
                <label className="team-dd-search">
                  <Icon name="search" />
                  <input type="search" placeholder="Mitglied suchen …" value={mq} onChange={(e) => setMq(e.target.value)} />
                </label>
                <span className="pill teal">{d.memberIds.length} im Team</span>
                {caps.structure && (
                  <button type="button" className="btn small primary" onClick={() => setAdding(true)}>
                    <Icon name="plus" />
                    Hinzufügen
                  </button>
                )}
              </div>
              <div className={`te-table ${caps.structure ? '' : 'te-ro'}`} role="table">
                <div className="te-tr te-th" role="row">
                  <span role="columnheader">Mitglied</span>
                  <span role="columnheader">Rolle</span>
                  <span role="columnheader">Funktion im Team</span>
                  <span role="columnheader">Auch in</span>
                  <span />
                </div>
                {people.map((p) => {
                  const otherTeams = data.teams.filter((o) => o.id !== team.id && o.memberIds.includes(p.id));
                  const role = d.leaderId === p.id ? 'Teamleitung' : d.deputyId === p.id ? 'Stellvertretung' : '';
                  return (
                    <button
                      type="button"
                      role="row"
                      key={p.id}
                      className="te-tr"
                      disabled={!canEmp && !caps.structure}
                      title={canEmp ? 'Mitarbeiter bearbeiten' : caps.structure ? 'Aus dem Team entfernen' : undefined}
                      onClick={async () => {
                        if (canEmp) return setEmp({ person: p, preset: [] });
                        if (caps.structure && (await ask(`${p.name} aus dem Team entfernen? Wird mit „Speichern“ übernommen.`, 'Entfernen'))) toggleMember(p.id, false);
                      }}
                    >
                      <span className="te-td-person">
                        <Avatar name={p.name} color={d.color} size={30} />
                        <b>{p.name}</b>
                        {unsaved(p.id) && <em className="pp-badge is-new" title="Wird mit „Speichern“ übernommen">Neu</em>}
                      </span>
                      <span className="te-td-muted">{roleLabel(p.role)}</span>
                      <span>{role ? <em className={`pp-badge te-fn${role === 'Teamleitung' ? ' is-lead' : ''}`}>{role}</em> : <span className="te-td-muted">Mitglied</span>}</span>
                      <span className="te-td-teams">
                        {otherTeams.length ? otherTeams.map((o) => <span key={o.id} className="te-team-dot" style={{ '--c': teamColor(o) } as CSSProperties}>{o.name}</span>) : <span className="te-td-muted">—</span>}
                      </span>
                      <span className="te-td-go">{canEmp || caps.structure ? <Icon name="chev" /> : null}</span>
                    </button>
                  );
                })}
                {!people.length && <p className="muted small">{mq ? 'Kein Mitglied gefunden.' : 'Noch keine Mitglieder – über „Hinzufügen“ ergänzen.'}</p>}
              </div>
              {!caps.structure && (
                <small className="muted">
                  <Icon name="lock" /> Mitglieder kann nur die Administration (Admin/Abteilungsleitung) ändern.
                </small>
              )}
              {adding &&
                createPortal(
                  <AddMembersDialog
                    team={team.name}
                    color={d.color}
                    memberIds={d.memberIds}
                    onAdd={(ids) => {
                      addMembers(ids);
                      setAdding(false);
                    }}
                    onCreate={
                      canEmp
                        ? () => {
                            setAdding(false);
                            setEmp({ person: null, preset: [team.name] });
                          }
                        : undefined
                    }
                    onClose={() => setAdding(false)}
                  />,
                  document.body,
                )}
              {emp &&
                createPortal(
                  <EmployeeDialog
                    person={emp.person}
                    presetTeams={emp.preset}
                    showRole
                    layer
                    onSaved={afterEmp}
                    onRemoveFromTeam={caps.structure && emp.person && d.memberIds.includes(emp.person.id) ? () => emp.person && toggleMember(emp.person.id, false) : undefined}
                    onClose={() => setEmp(null)}
                  />,
                  document.body,
                )}
            </div>
          )}
          {tab === 'rules' && (
            <div className="te-sec ts-rules">
              <div className="ts-col">
                <h4 className="ts-col-h">Dienstplan</h4>
              <section className="ts-block">
                <div className="ts-block-head">
                  <span className="ts-ic">
                    <Icon name="refresh" />
                  </span>
                  <div>
                    <b>Diensttausch</b>
                    <small>Dienste untereinander tauschen – nach Bestätigung der Kollegin bzw. des Kollegen.</small>
                  </div>
                  <label className="ts-switch">
                    <input type="checkbox" checked={d.settings.swap} disabled={!caps.settings} onChange={(e) => setS({ swap: e.target.checked })} />
                    <span className="ts-track">
                      <span />
                    </span>
                    <b className="sr-only">Diensttausch aktiv</b>
                  </label>
                </div>
              </section>
              <section className="ts-block">
                <div className="ts-block-head">
                  <span className="ts-ic">
                    <Icon name="work" />
                  </span>
                  <div>
                    <b>Bürotage sperren</b>
                    <small>Ab 24 h vor Dienstbeginn nur mit Bestätigung der Teamleitung änderbar.</small>
                  </div>
                  <label className="ts-switch">
                    <input type="checkbox" checked={d.settings.officeLock} disabled={!caps.settings} onChange={(e) => setS({ officeLock: e.target.checked })} />
                    <span className="ts-track">
                      <span />
                    </span>
                    <b className="sr-only">Bürotag-Sperre aktiv</b>
                  </label>
                </div>
              </section>
              <section className="ts-block">
                <div className="ts-block-head">
                  <span className="ts-ic">
                    <Icon name="cal" />
                  </span>
                  <div>
                    <b>Dienste am Wochenende</b>
                    <small>Aus: Sa/So bleiben im Dienstplan frei (Bereitschaften nicht betroffen).</small>
                  </div>
                  <label className="ts-switch">
                    <input type="checkbox" checked={d.settings.weekendDuty} disabled={!caps.settings} onChange={(e) => setS({ weekendDuty: e.target.checked })} />
                    <span className="ts-track">
                      <span />
                    </span>
                    <b className="sr-only">Dienste am Wochenende erlaubt</b>
                  </label>
                </div>
              </section>
              <section className="ts-block">
                <div className="ts-block-head">
                  <span className="ts-ic">
                    <Icon name="clock" />
                  </span>
                  <div>
                    <b>Anzeige der Dienste</b>
                    <small>Kürzel (z. B. „FD“) oder Uhrzeit (z. B. „06:00–14:00“).</small>
                  </div>
                  <div className="ts-seg">
                    <Segmented<'name' | 'time'> value={d.settings.dutyLabel} options={[['name', 'Bezeichnung'], ['time', 'Uhrzeit']]} onChange={(v) => caps.settings && setS({ dutyLabel: v })} />
                  </div>
                </div>
              </section>
              <section className="ts-block">
                <div className="ts-block-head">
                  <span className="ts-ic">
                    <Icon name="users" />
                  </span>
                  <div>
                    <b>Mindestbesetzung</b>
                    <small>Mindestens so viele im Dienst – sonst warnen Dienstplan und Dashboard.</small>
                  </div>
                </div>
                <div className="min-staff-grid">
                  {WEEKDAYS_SHORT.map((wd, i) => (
                    <label key={wd} className="min-staff-day">
                      <span>{wd}</span>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={Math.max(1, d.memberIds.length)}
                        value={d.settings.minStaff?.[i] || 0}
                        disabled={!caps.settings}
                        aria-label={`Mindestbesetzung ${wd}`}
                        onChange={(e) => {
                          const next = [...(d.settings.minStaff || [0, 0, 0, 0, 0, 0, 0])];
                          next[i] = Math.max(0, Math.min(99, Math.round(Number(e.target.value) || 0)));
                          setS({ minStaff: next });
                        }}
                      />
                    </label>
                  ))}
                </div>
              </section>
              </div>
              <div className="ts-col">
                <h4 className="ts-col-h">Selbst eintragen &amp; Urlaub</h4>
              <SelfRule icon="cal" label="Dienste selbst eintragen" desc="Eigene Dienste anlegen und bearbeiten." name="selfDuty" mode={d.settings.selfDuty} ids={d.settings.selfDutyIds} onMode={(selfDuty) => setS({ selfDuty })} onIds={(selfDutyIds) => setS({ selfDutyIds })} mem={mem} color={d.color} editable={caps.settings} />
              <SelfRule icon="moon" label="Bereitschaft selbst eintragen" desc="Eigene Bereitschaften anlegen und bearbeiten." name="selfStandby" mode={d.settings.selfStandby} ids={d.settings.selfStandbyIds} onMode={(selfStandby) => setS({ selfStandby })} onIds={(selfStandbyIds) => setS({ selfStandbyIds })} mem={mem} color={d.color} editable={caps.settings} />
              <SelfRule icon="travel" label="Urlaub selbst eintragen" desc="Ohne Freigabe. Alle anderen tragen „Urlaub?“ ein – geht an Teamleitung/Stellvertretung." name="selfVacation" mode={d.settings.selfVacation} ids={d.settings.selfVacationIds} onMode={(selfVacation) => setS({ selfVacation })} onIds={(selfVacationIds) => setS({ selfVacationIds })} mem={mem} color={d.color} editable={caps.settings} />
              <section className="ts-block">
                <div className="ts-block-head">
                  <span className="ts-ic">
                    <Icon name="check" />
                  </span>
                  <div>
                    <b>Nachricht bei Urlaubsfreigabe</b>
                    <small>Steht nach der Bestätigung beim Urlaub (beim Darüberfahren).</small>
                  </div>
                </div>
                <input className="ts-input" type="text" maxLength={200} value={d.settings.vacationApprovedMsg} disabled={!caps.settings} onChange={(e) => setS({ vacationApprovedMsg: e.target.value })} placeholder="Urlaub bestätigt" />
              </section>
              </div>
            </div>
          )}
          {tab === 'ho' && canHo && <HoModelTab members={mem} value={ho} onChange={setHo} color={d.color} />}
        </div>
        <div className="te-foot">
          {caps.remove ? (
            <button
              type="button"
              className="btn ghost danger-text"
              onClick={async () => {
                if (await ask(`Team „${team.name}“ mit allen Einträgen löschen?`, 'Löschen')) {
                  const r = await run(deleteTeam(team.id));
                  if (r.ok) onClose();
                }
              }}
            >
              <Icon name="trash" />
              Team löschen
            </button>
          ) : (
            <span />
          )}
          <span className="wp-actions-right">
            <button type="button" className="btn" onClick={onClose}>
              Abbrechen
            </button>
            {(caps.settings || canHo) && (
              <button
                type="button"
                className="btn primary"
                onClick={async () => {
                  if (canHo && !(await saveHo())) return;
                  const r = caps.settings ? await run(saveTeam({ id: team.id, ...d })) : { ok: true };
                  if (r.ok) onClose();
                }}
              >
                <Icon name="check" />
                Speichern
              </button>
            )}
          </span>
        </div>
      </div>
    </div>
  );
}

/* ======================= Mitglieder hinzufügen ======================= */
function AddMembersDialog({ team, color, memberIds, onAdd, onCreate, onClose }: { team: string; color: string; memberIds: string[]; onAdd: (ids: string[]) => void; onCreate?: () => void; onClose: () => void }) {
  const { data } = useApp();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string[]>([]);
  const teamsOf = (id: string) => data.teams.filter((t) => t.memberIds.includes(id)).map((t) => t.name);
  const ql = q.trim().toLowerCase();
  /* Wer noch in keinem Team ist, steht oben – danach alphabetisch */
  const list = data.staff
    .filter((p) => !memberIds.includes(p.id))
    .filter((p) => !ql || [p.name, roleLabel(p.role), ...teamsOf(p.id)].join(' ').toLowerCase().includes(ql))
    .sort((a, b) => Number(teamsOf(a.id).length > 0) - Number(teamsOf(b.id).length > 0) || a.name.localeCompare(b.name, 'de'));
  const toggle = (id: string) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  return (
    <Modal
      title="Mitglieder hinzufügen"
      sub={team}
      icon="users"
      className="add-members-modal"
      layer
      onClose={onClose}
      onSubmit={() => {
        if (sel.length) onAdd(sel);
      }}
      footer={
        <ModalActions
          onCancel={onClose}
          okLabel={sel.length ? `${sel.length} hinzufügen` : 'Hinzufügen'}
          disabled={!sel.length}
          left={
            onCreate ? (
              <button type="button" className="btn ghost" onClick={onCreate}>
                <Icon name="plus" />
                Neuer Mitarbeiter
              </button>
            ) : undefined
          }
        />
      }
    >
      <label className="team-dd-search am-search">
        <Icon name="search" />
        <input type="search" autoFocus={finePointer()} placeholder="Name, Rolle oder Team suchen …" value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      <div className="ts-list am-list" style={{ '--team': color } as CSSProperties}>
        {list.map((p) => {
          const teams = teamsOf(p.id);
          return (
            <label className="ts-person am-person" key={p.id}>
              <input type="checkbox" checked={sel.includes(p.id)} onChange={() => toggle(p.id)} />
              <span className="swap-check-box">
                <Icon name="check" />
              </span>
              <Avatar name={p.name} color={color} size={30} />
              <span className="pp-txt">
                <b>{p.name}</b>
                <small>
                  {roleLabel(p.role)} · {teams.length ? teams.join(', ') : 'noch in keinem Team'}
                </small>
              </span>
            </label>
          );
        })}
        {!list.length && <p className="am-empty">{ql ? 'Niemand gefunden.' : 'Alle Mitarbeiter sind bereits in diesem Team.'}</p>}
      </div>
    </Modal>
  );
}

function SelfRule({ icon, label, desc, name, mode, ids, onMode, onIds, mem, color, editable }: { icon: string; label: string; desc: string; name: string; mode: SelfMode; ids: string[]; onMode: (m: SelfMode) => void; onIds: (ids: string[]) => void; mem: { id: string; name: string }[]; color: string; editable: boolean }) {
  return (
    <section className="ts-block">
      <div className="ts-block-head">
        <span className="ts-ic">
          <Icon name={icon} />
        </span>
        <div>
          <b>{label}</b>
          <small>{desc}</small>
        </div>
      </div>
      <div className="seg swap-mode ts-seg" role="radiogroup" aria-label={label}>
        {(
          [
            ['none', 'Niemand'],
            ['all', 'Alle im Team'],
            ['selected', 'Ausgewählte'],
          ] as [SelfMode, string][]
        ).map(([v, l]) => (
          <label key={v}>
            <input type="radio" name={name} value={v} checked={mode === v} disabled={!editable} onChange={() => onMode(v)} />
            <span>{l}</span>
          </label>
        ))}
      </div>
      {mode === 'selected' ? (
        <div className="ts-people">
          <div className="ts-list">
            {mem.length ? (
              mem.map((p) => (
                <label className="ts-person" key={p.id}>
                  <input type="checkbox" checked={ids.includes(p.id)} disabled={!editable} onChange={(e) => onIds(e.target.checked ? [...ids, p.id] : ids.filter((x) => x !== p.id))} />
                  <span className="swap-check-box">
                    <Icon name="check" />
                  </span>
                  <Avatar name={p.name} color={color} size={26} />
                  <span className="pp-txt">
                    <b>{p.name}</b>
                  </span>
                </label>
              ))
            ) : (
              <div className="empty-note">Noch keine Mitglieder.</div>
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}

function DeptEditor({ dept, onClose }: { dept: Department | null; onClose: () => void }) {
  const { data, run, ask, teamColor } = useApp();
  const [d, setD] = useState({ name: dept?.name || '', headId: dept?.headId || '', color: dept?.color || '#0068A8', teamIds: dept ? [...dept.teamIds] : [] });
  const heads = data.staff.filter((p) => p.role === 'Abteilungsleiter' || p.id === d.headId).sort((a, b) => a.name.localeCompare(b.name, 'de'));
  return (
    <Modal
      title={dept ? dept.name || 'Abteilung' : 'Abteilung anlegen'}
      sub={`${d.teamIds.length} ${d.teamIds.length === 1 ? 'Team' : 'Teams'}`}
      icon="build"
      headStyle={{ background: d.color, color: '#fff' }}
      className="form-dialog dept-modal"
      onClose={onClose}
      onSubmit={async () => {
        const r = await run(saveDepartment({ id: dept?.id, ...d }));
        if (r.ok) onClose();
      }}
      footer={
        <ModalActions
          onCancel={onClose}
          okLabel={dept ? 'Speichern' : 'Abteilung anlegen'}
          left={
            dept ? (
              <button
                type="button"
                className="btn ghost danger-text"
                onClick={async () => {
                  if (await ask(`Abteilung „${dept.name}“ löschen? Die Teams bleiben erhalten und sind danach keiner Abteilung zugeordnet.`, 'Löschen')) {
                    const r = await run(deleteDepartment(dept.id));
                    if (r.ok) onClose();
                  }
                }}
              >
                <Icon name="trash" />
                Abteilung löschen
              </button>
            ) : undefined
          }
        />
      }
    >
      <Field label="Name der Abteilung">
        <input value={d.name} maxLength={60} placeholder="z. B. Technik" autoFocus onChange={(e) => setD({ ...d, name: e.target.value })} />
      </Field>
      <Field label="Abteilungsleitung" note={heads.length ? 'Zur Auswahl stehen alle Personen mit der Rolle „Abteilungsleiter“.' : 'Es gibt noch keine Person mit der Rolle „Abteilungsleiter“. Die Rolle vergibst du unter „Kontakte“.'}>
        <Picker value={d.headId} onChange={(headId) => setD({ ...d, headId })} noneLabel="Nicht besetzt" options={heads.map((p) => ({ value: p.id, label: p.name, sub: p.role, pic: 'person', color: d.color }))} />
      </Field>
      <Field label="Farbe">
        <ColorChoice value={d.color} onChange={(color) => setD({ ...d, color })} swatches={['#0068A8', '#14A1A9', '#2f8f5b', '#d4880f', '#c2412d', '#8a4fbf', '#596579']} />
      </Field>
      <Field label={<>Teams dieser Abteilung <span className="pill teal">{d.teamIds.length} ausgewählt</span></>}>
        <div className="ts-list dept-teams">
          {data.teams.map((t) => {
            const other = data.departments.find((x) => x.id !== dept?.id && x.teamIds.includes(t.id));
            return (
              <label className="ts-person" key={t.id}>
                <input type="checkbox" checked={d.teamIds.includes(t.id)} onChange={(e) => setD({ ...d, teamIds: e.target.checked ? [...d.teamIds, t.id] : d.teamIds.filter((x) => x !== t.id) })} />
                <span className="swap-check-box">
                  <Icon name="check" />
                </span>
                <span className="ta-mark sm" style={{ '--team': teamColor(t) } as CSSProperties}>
                  {mark(t.name)}
                </span>
                <span className="pp-txt">
                  <b>{t.name}</b>
                  <small>{other ? `derzeit in ${other.name}` : `${t.memberIds.length} Mitglieder`}</small>
                </span>
              </label>
            );
          })}
        </div>
      </Field>
    </Modal>
  );
}

/* Homeoffice-Modelle der Teammitglieder (groß / klein) mit Monatsstand */
function HoModelTab({ members, value, onChange, color }: { members: { id: string; name: string }[]; value: Record<string, HoModel | ''>; onChange: (v: Record<string, HoModel | ''>) => void; color: string }) {
  const { data } = useApp();
  /* Stand immer für den aktuellen Monat */
  const [mon] = useState(() => {
    const t = new Date();
    return { y: t.getFullYear(), m: t.getMonth() };
  });
  const setAll = (m: HoModel | '') => onChange(Object.fromEntries(members.map((p) => [p.id, m])));
  return (
    <div className="te-sec">
      <section className="ts-block">
        <div className="ts-block-head">
          <span className="ts-ic">
            <Icon name="home" />
          </span>
          <div>
            <b>Homeoffice-Modell</b>
            <small>Groß: max. 16 Homeoffice-Tage und mind. 5 Bürotage im Monat. Klein: umgekehrt – max. 5 bis 7 Homeoffice-Tage. Urlaub/Gleittag: 1 Tag zählt einen Tag weniger, ab 2 Tagen zwei weniger (nie unter 5).</small>
          </div>
        </div>
        <div className="ho-bar">
          <div className="ho-bulk">
            <span>Alle:</span>
            <button type="button" className="btn small" onClick={() => setAll('gross')}>Groß</button>
            <button type="button" className="btn small" onClick={() => setAll('klein')}>Klein</button>
            <button type="button" className="btn small ghost" onClick={() => setAll('')}>Keines</button>
          </div>
        </div>
        <div className="ho-list">
          {members.map((p) => {
            const m = value[p.id] || '';
            const q = m ? hoQuota(data.entries, p.name, mon.y, mon.m, m) : null;
            return (
              <div className="ho-row" key={p.id}>
                <Avatar name={p.name} color={color} size={28} />
                <div className="ho-name">
                  <b>{p.name}</b>
                  <small className={q && hoProblem(q) ? 'ho-warn' : ''}>{q ? hoQuotaText(q) : 'Kein Modell'}</small>
                </div>
                <Segmented<string> value={m || 'none'} options={[['none', 'Keines'], ['gross', 'Groß'], ['klein', 'Klein']]} onChange={(v) => onChange({ ...value, [p.id]: v === 'none' ? '' : (v as HoModel) })} />
              </div>
            );
          })}
          {!members.length && <p className="muted ho-empty">Dieses Team hat noch keine Mitglieder.</p>}
        </div>
        <p className="ts-note">Wird mit „Speichern“ übernommen. Jeder sieht sein Kontingent beim Eintragen von Büro/Homeoffice.</p>
      </section>
    </div>
  );
}
