'use client';
/* Notizen (pro Person und Tag) und Teamnotizen (pro Team und Tag) */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '../AppProvider';
import { Avatar, DateField, Field, Icon, Modal, ModalActions, Picker } from '../ui';
import { day, isoDate } from '@/lib/dates';
import { canChangeTeamNote, canNoteFor, teamNoteTeams, personByName } from '@/lib/access';
import { deleteEntry, deleteTeamNote, saveNote, saveTeamNote } from '@/server/actions/entries';
import type { Entry, TeamNote } from '@/lib/types';

/** Notizen einer Person an einem Tag */
export const noteKey = (a: Pick<Entry, 'employee' | 'date'>) => a.employee + '|' + a.date;

/* Einheitliche Darstellung für Notizen und Teamnotizen: gleiche Karte, gleiche Knöpfe, gleiches „hinzufügen“ und „Schließen“ */
function NoteCard({ text, by, team, date, onEdit, onDelete, kind }: { text: string; by: string; team?: string; date: string; onEdit?: () => void; onDelete?: () => void; kind: string }) {
  return (
    <article className="np-item">
      <p className="np-text">{text}</p>
      <div className="np-meta">
        <small className="np-by">
          <Icon name={team ? 'users' : 'user'} />
          <span>
            {team && (
              <>
                <b>{team}</b> ·{' '}
              </>
            )}
            von <b>{by}</b> · {date}
          </span>
        </small>
        {(onEdit || onDelete) && (
          <span className="np-actions">
            {onEdit && (
              <button type="button" className="btn small" aria-label={`${kind} bearbeiten`} onClick={onEdit}>
                <Icon name="edit" />
                Bearbeiten
              </button>
            )}
            {onDelete && (
              <button type="button" className="btn small ghost danger-text" aria-label={`${kind} löschen`} onClick={onDelete}>
                <Icon name="trash" />
                Löschen
              </button>
            )}
          </span>
        )}
      </div>
    </article>
  );
}

function NotesFooter({ addLabel, onAdd, onClose }: { addLabel: string; onAdd?: () => void; onClose: () => void }) {
  return (
    <>
      {onAdd && (
        <button type="button" className="note-add-field np-add" onClick={onAdd}>
          <Icon name="plus" />
          <span>{addLabel}</span>
        </button>
      )}
      <div className="btn-row modal-actions wp-actions">
        <span />
        <span className="wp-actions-right">
          <button type="button" className="btn primary" onClick={onClose}>
            Schließen
          </button>
        </span>
      </div>
    </>
  );
}

export function NotesPopup({ k, onClose, onEdit, onAdd }: { k: string; onClose: () => void; onEdit: (n: Entry) => void; onAdd: (emp: string, date: string) => void }) {
  const { ctx, data, f, run, ask } = useApp();
  const i = k.lastIndexOf('|'),
    emp = k.slice(0, i),
    date = k.slice(i + 1);
  const list = data.entries.filter((a) => a.kind === 'Notiz' && a.employee === emp && a.date === date);
  const can = canNoteFor(ctx, emp);
  return (
    <Modal title={`Notizen · ${emp}`} sub={f.fmtWithWeekday(day(date))} icon="chat" className="form-dialog np-modal" onClose={onClose}>
      <div className="np-list">
        {list.map((n) => (
          <NoteCard
            key={n.id}
            kind="Notiz"
            text={n.note || ''}
            by={n.author || emp}
            date={f.fmtIsoDate(n.date)}
            onEdit={can ? () => onEdit(n) : undefined}
            onDelete={
              can
                ? async () => {
                    if (await ask(`Notiz von ${emp} am ${f.fmtIsoDate(date)} wirklich löschen?`, 'Löschen')) {
                      await run(deleteEntry(n.id));
                      if (list.length === 1) onClose();
                    }
                  }
                : undefined
            }
          />
        ))}
        {!list.length && <div className="empty-note">Keine Notizen.</div>}
      </div>
      <NotesFooter addLabel={list.length ? 'Weitere Notiz hinzufügen' : 'Notiz hinzufügen'} onAdd={can ? () => onAdd(emp, date) : undefined} onClose={onClose} />
    </Modal>
  );
}

export function NoteDialog({ note, date, forWho, onClose }: { note?: Entry; date?: string; forWho?: string; onClose: () => void }) {
  const { ctx, data, user, run, ask, f } = useApp();
  const targets = data.staff
    .filter((p) => canNoteFor(ctx, p.name))
    .sort((a, b) => (a.id === user.id ? -1 : b.id === user.id ? 1 : 0) || a.name.localeCompare(b.name, 'de'));
  const [who, setWho] = useState(note?.employee || (forWho && targets.some((p) => p.name === forWho) ? forWho : targets.find((p) => p.id === user.id)?.name || targets[0]?.name || ''));
  const [d, setD] = useState(note?.date || date || isoDate(new Date()));
  const [text, setText] = useState(note?.note || '');
  return (
    <Modal
      title={note ? 'Notiz bearbeiten' : 'Notiz hinzufügen'}
      sub="Notizen sehen alle, die diesen Dienstplan sehen."
      icon="edit"
      className="form-dialog"
      onClose={onClose}
      onSubmit={async () => {
        const r = await run(saveNote({ id: note?.id, employee: who, date: d, text }));
        if (r.ok) onClose();
      }}
      footer={
        <ModalActions
          onCancel={onClose}
          okLabel={note ? 'Speichern' : 'Notiz speichern'}
          left={
            note ? (
              <button
                type="button"
                className="btn ghost danger-text note-del"
                onClick={async () => {
                  if (await ask(`Notiz von ${note.employee} am ${f.fmtIsoDate(note.date)} wirklich löschen?`, 'Löschen')) {
                    const r = await run(deleteEntry(note.id));
                    if (r.ok) onClose();
                  }
                }}
              >
                <Icon name="trash" />
                Notiz löschen
              </button>
            ) : undefined
          }
        />
      }
    >
      {targets.length > 1 ? (
        <Field label="Für">
          <Picker value={who} onChange={setWho} options={targets.map((p) => ({ value: p.name, label: p.name + (p.id === user.id ? ' (ich)' : ''), pic: 'person' }))} />
        </Field>
      ) : (
        who && (
          <Field label="Für">
            <div className="note-self">
              <Avatar name={who} color="var(--accent-color)" size={26} />
              <b>{who}</b>
              <small className="muted">nur bei dir selbst</small>
            </div>
          </Field>
        )
      )}
      <Field label="Datum">
        <DateField value={d} required ariaLabel="Datum" onChange={setD} />
      </Field>
      <Field label="Notiz" note="Max. 500 Zeichen">
        <textarea rows={4} maxLength={500} required placeholder="z. B. Arzttermin ab 15 Uhr, Schulung, Übergabe …" value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      {!personByName(ctx, who) && <small className="wp-note">Bitte eine Person wählen.</small>}
    </Modal>
  );
}

export function TeamNotesPopup({ date, shown, onClose, onEdit, onAdd }: { date: string; shown: Set<string>; onClose: () => void; onEdit: (n: TeamNote) => void; onAdd: () => void }) {
  const { ctx, data, f, run, ask } = useApp();
  const list = data.teamNotes.filter((n) => n.date === date && shown.has(n.team)).sort((a, b) => a.team.localeCompare(b.team, 'de'));
  const allowed = teamNoteTeams(ctx);
  return (
    <Modal title="Teamnotizen" sub={f.fmtWithWeekday(day(date))} icon="chat" className="form-dialog np-modal" onClose={onClose}>
      <div className="np-list">
        {list.map((n) => (
          <NoteCard
            key={n.id}
            kind="Teamnotiz"
            text={n.text}
            team={n.team}
            by={n.author || '—'}
            date={f.fmtIsoDate(n.date)}
            onEdit={canChangeTeamNote(ctx, n) ? () => onEdit(n) : undefined}
            onDelete={
              canChangeTeamNote(ctx, n)
                ? async () => {
                    if (await ask(`Teamnotiz für ${n.team} am ${f.fmtIsoDate(n.date)} wirklich löschen?`, 'Löschen')) {
                      await run(deleteTeamNote(n.id));
                      if (list.length === 1) onClose();
                    }
                  }
                : undefined
            }
          />
        ))}
        {!list.length && <div className="empty-note">Keine Teamnotizen.</div>}
      </div>
      <NotesFooter addLabel={list.length ? 'Weitere Teamnotiz hinzufügen' : 'Teamnotiz hinzufügen'} onAdd={allowed.some((t) => shown.has(t)) ? onAdd : undefined} onClose={onClose} />
    </Modal>
  );
}

export function TeamNoteDialog({ note, date, preferTeam, onClose }: { note?: TeamNote; date?: string; preferTeam?: string; onClose: () => void }) {
  const { ctx, run, teamColor } = useApp();
  const allowed = teamNoteTeams(ctx);
  const [team, setTeam] = useState(note?.team || (preferTeam && allowed.includes(preferTeam) ? preferTeam : allowed[0] || ''));
  const [d, setD] = useState(note?.date || date || isoDate(new Date()));
  const [text, setText] = useState(note?.text || '');
  return (
    <Modal
      title={note ? 'Teamnotiz bearbeiten' : 'Teamnotiz hinzufügen'}
      sub="Gilt für das ganze Team und steht im Kalender unter dem Datum."
      icon="chat"
      className="form-dialog"
      onClose={onClose}
      onSubmit={async () => {
        const r = await run(saveTeamNote({ id: note?.id, team, date: d, text }));
        if (r.ok) onClose();
      }}
      footer={<ModalActions onCancel={onClose} okLabel="Speichern" />}
    >
      {allowed.length > 1 && (
        <Field label="Team">
          <Picker value={team} onChange={setTeam} options={allowed.map((t) => ({ value: t, label: t, pic: 'team', color: teamColor(t) }))} search="Team suchen …" />
        </Field>
      )}
      <Field label="Datum">
        <DateField value={d} required ariaLabel="Datum" onChange={setD} />
      </Field>
      <Field label="Notiz" note="Wird im Kalender unter dem Datum angezeigt. Max. 300 Zeichen.">
        <textarea rows={3} maxLength={300} required placeholder="z. B. Teambesprechung 09:00, Wartung ab 14 Uhr …" value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
    </Modal>
  );
}

/** Notiz-Vorschau beim Darüberfahren (nur Maus/Trackpad) – an allem mit data-notes-open="Name|Datum" */
export function NoteTip() {
  const { data } = useApp();
  const [tip, setTip] = useState<{ k: string; x: number; y: number; show: boolean } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const forEl = useRef<Element | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const anchor = useRef<DOMRect | null>(null);
  useEffect(() => {
    const hide = () => {
      clearTimeout(timer.current);
      forEl.current = null;
      setTip(null);
    };
    const over = (e: MouseEvent) => {
      if (!window.matchMedia('(hover: hover)').matches) return;
      const b = (e.target as Element | null)?.closest?.('[data-notes-open]') || null;
      if (b === forEl.current) return;
      hide();
      if (!b) return;
      forEl.current = b;
      timer.current = setTimeout(() => {
        if (forEl.current !== b || !b.isConnected) return;
        anchor.current = b.getBoundingClientRect();
        setTip({ k: b.getAttribute('data-notes-open') || '', x: 0, y: 0, show: false });
      }, 180);
    };
    document.addEventListener('mouseover', over);
    document.addEventListener('mousedown', hide, true);
    window.addEventListener('scroll', hide, true);
    document.addEventListener('keydown', hide, true);
    return () => {
      clearTimeout(timer.current);
      document.removeEventListener('mouseover', over);
      document.removeEventListener('mousedown', hide, true);
      window.removeEventListener('scroll', hide, true);
      document.removeEventListener('keydown', hide, true);
    };
  }, []);
  /* Position über dem Element (oder darunter, wenn oben kein Platz ist) */
  useLayoutEffect(() => {
    if (!tip || tip.show || !ref.current || !anchor.current) return;
    const r = anchor.current,
      w = ref.current.offsetWidth,
      h = ref.current.offsetHeight;
    const x = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8);
    let y = r.top - h - 8;
    if (y < 8) y = r.bottom + 8;
    setTip({ ...tip, x, y, show: true });
  }, [tip]);
  if (!tip) return null;
  const i = tip.k.lastIndexOf('|');
  const emp = tip.k.slice(0, i),
    date = tip.k.slice(i + 1);
  const list = data.entries.filter((a) => a.kind === 'Notiz' && a.employee === emp && a.date === date);
  if (!list.length) return null;
  return createPortal(
    <div ref={ref} className={`note-tip${tip.show ? ' show' : ''}`} role="tooltip" style={{ left: tip.x, top: tip.y }}>
      <div className="note-tip-head">
        <Icon name="chat" />
        <b>{list.length > 1 ? list.length + ' Notizen' : 'Notiz'}</b>
      </div>
      {list.slice(0, 4).map((n) => (
        <div key={n.id} className="note-tip-item">
          <p>{n.note || ''}</p>
          <small>
            <Icon name="user" />
            von {n.author || n.employee || emp}
          </small>
        </div>
      ))}
      {list.length > 4 && <small className="note-tip-more">+{list.length - 4} weitere – klicken zum Öffnen</small>}
    </div>,
    document.body,
  );
}
