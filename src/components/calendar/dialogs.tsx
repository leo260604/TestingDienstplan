'use client';
/* Eingabemasken im Kalender: Dienst/Bereitschaft, Abwesenheit, Arbeitsort, Rotation */
import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { useApp } from '../AppProvider';
import { Avatar, DateRange, Field, Icon, Modal, ModalActions, MultiPick, Picker, Segmented, TimeRange } from '../ui';
import { addDays, day, daysBetween, durationHours, eachDay, isoDate, timeSpan, validDateInput, weekStart } from '@/lib/dates';
import { isHoliday } from '@/lib/holidays';
import {
  ABSENCE_KINDS,
  fullDayAbsent,
  isVariableStandby,
  LUNCH_MIN,
  shiftHexColor,
  shiftMulti,
  standbyDayOk,
  standbyDaysLabel,
  standbyForDay,
  standbyRestricted,
  standbySiblings,
  standbyTimeAllTeams,
  standbyTimeForTeam,
  standbyTimeTeams,
  TIMED_ABSENCES,
  tRange,
  entrySeries,
  sameSeries,
  groupRuns,
} from '@/lib/entries';
import { absenceTeamFor, absenceTeams, canCreateAbsenceFor, workplacePeople, entryTeams, manageableTeams, rotationMembers, selfOnly, standbyRotationMembers, teamSettings, isVacationKind, vacationDirect } from '@/lib/access';
import { createAbsence, deleteEntriesFor, deleteEntryRange, runDutyRotation, runStandbyRotation, saveDuty, saveRotationSettings, saveWorkplace } from '@/server/actions/entries';
import type { Entry } from '@/lib/types';
import { hoProblem, hoQuota, HO_MODEL_LABEL, type HoModel, type HoQuota } from '@/lib/homeoffice';
import { lockedOfficeDays, officeLockEnabled } from '@/lib/officeLock';

const today = () => isoDate(new Date());

/* ======================= Dienst / Bereitschaft einteilen ======================= */
export interface DutyPreset {
  team?: string;
  employee?: string;
  date?: string;
  dateTo?: string;
  /** einzeln ausgewählte Tage (Strg + Klick) */
  only?: string[];
  edit?: Entry;
}

/** Bereitschaft: Zeit je Tag automatisch nach Wochentag (muss zum Server passen) */
const AUTO_SB = '__auto';

export function DutyDialog({ area, preset, onClose, head, modalClass = '' }: { area: 'Dienstplan' | 'Bereitschaft'; preset: DutyPreset; onClose: () => void; head?: ReactNode; modalClass?: string }) {
  const { ctx, data, user, prefs, f, run, ask, teamColor, toast } = useApp();
  const sb = area === 'Bereitschaft';
  const teams = entryTeams(ctx, area);
  const edit = preset.edit;
  const [team, setTeam] = useState(edit?.team || (preset.team && teams.some((t) => t.name === preset.team) ? preset.team : teams[0]?.name || ''));
  const t = data.teams.find((x) => x.name === team);
  const own = !!t && selfOnly(ctx, team, area);
  const people = data.staff.filter((p) => t?.memberIds.includes(p.id) && (!own || p.id === user.id));
  const [employee, setEmployee] = useState(edit?.employee || preset.employee || (own ? user.name : ''));
  const services = sb ? data.standbyTimes.filter((x) => standbyTimeForTeam(x, team, data.teams)) : data.shiftTypes.filter((x) => x.team === team);
  /* Wiederkehrende Eingaben: beim Anlegen ist der zuletzt gewählte Dienst des Teams schon ausgewählt */
  const lastKey = (tm: string) => `dp-last-shift|${area}|${tm}`;
  const lastService = (tm: string, list: typeof services) => {
    try {
      const nm = localStorage.getItem(lastKey(tm));
      return (nm && list.find((s) => s.name === nm)?.id) || (list.length === 1 ? list[0].id : '');
    } catch {
      return '';
    }
  };
  /* Bereitschaft „Automatisch nach Wochentag“: Zeiten mit festen Wochentagen (z. B. Mo–Fr, Sa, Feiertage) – Auswahl nicht nötig, aber möglich */
  const autoListFor = (list: typeof services) => (sb && !edit ? list.filter((x) => 'days' in x && standbyRestricted(x as never) && !isVariableStandby(x as never)) : []);
  const autoList = autoListFor(services);
  const initialService = edit ? services.find((s) => s.name === edit.shift)?.id || '' : autoList.length ? AUTO_SB : lastService(team, services);
  const [serviceId, setServiceId] = useState(initialService);
  const isAuto = serviceId === AUTO_SB && autoList.length > 0;
  const autoFor = (iso: string) => autoList.find((x) => standbyDayOk(x as never, iso));
  const service = services.find((s) => s.id === serviceId);
  const [start, setStart] = useState(edit?.start || service?.start || '');
  const [end, setEnd] = useState(edit?.end || service?.end || '');
  /* Bearbeiten: automatisch der ganze Zeitraum, in dem die Person genau diesen Dienst hat (freie Tage dazwischen zählen mit) */
  const series = useMemo(() => {
    if (!edit) return null;
    const svc = services.find((s) => s.name === edit.shift);
    return entrySeries(data.entries, edit, (iso) =>
      sb ? !!svc && 'days' in svc && standbyRestricted(svc as never) && !standbyDayOk(svc as never, iso) : (day(iso).getDay() + 6) % 7 >= 5 || isHoliday(iso),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [from, setFrom] = useState(series?.from || preset.date || today());
  const [to, setTo] = useState(series?.to || preset.dateTo || preset.date || today());
  const inRange = edit ? data.entries.filter((a) => sameSeries(edit)(a) && a.date >= from && a.date <= (to || from)).sort((a, b) => a.date.localeCompare(b.date)) : [];
  /* Neuer Eintrag über mehrere Tage: vorhandene Dienste der gewählten Person im Zeitraum (zum Löschen) */
  const existing = !edit && employee ? data.entries.filter((a) => a.employee === employee && a.kind === area && !a.isAbsence && a.date >= from && a.date <= (to || from)).sort((a, b) => a.date.localeCompare(b.date)) : [];
  const removeExisting = async () => {
    if (!existing.length) return;
    const what = sb ? (existing.length === 1 ? 'Bereitschaft' : 'Bereitschaften') : existing.length === 1 ? 'Dienst' : 'Dienste';
    const span = `${f.fmtIsoDate(existing[0].date)}${existing.length > 1 ? ' – ' + f.fmtIsoDate(existing[existing.length - 1].date) : ''}`;
    if (!(await ask(`${existing.length} ${what} von ${employee} (${span}) wirklich löschen?`, 'Löschen'))) return;
    const r = await run(deleteEntriesFor({ employee, kind: area, from, to: to || from }), { undo: `${what} von ${employee} gelöscht`, undoHint: true });
    if (r.ok) onClose();
  };
  const removeRange = async () => {
    if (!edit || !inRange.length) return;
    const what = sb ? (inRange.length === 1 ? 'Bereitschaft' : 'Bereitschaften') : inRange.length === 1 ? 'Dienst' : 'Dienste';
    const span = `${f.fmtIsoDate(inRange[0].date)}${inRange.length > 1 ? ' – ' + f.fmtIsoDate(inRange[inRange.length - 1].date) : ''}`;
    if (!(await ask(`${inRange.length} ${what} „${edit.shift}“ von ${edit.employee} (${span}) wirklich löschen?`, 'Löschen'))) return;
    const r = await run(deleteEntryRange({ id: edit.id, from, to: to || from }), { undo: `${edit.employee} · ${edit.shift} gelöscht`, undoHint: true });
    if (r.ok) onClose();
  };

  /* Bereitschaft mit festen Wochentagen: andere Tage sind im Kalender ausgegraut (wie bisher) */
  /* zusammengehörige Bereitschaftszeiten (z. B. Wochentage/Samstag/Feiertag): je Tag wird automatisch die passende eingetragen */
  const sbSibs = sb && service && 'days' in service && !edit ? standbySiblings(services as never[], service as never) : [];
  const auto = sbSibs.length > 1;
  const dayOk = (s: typeof service, iso: string) => (isAuto ? !!autoFor(iso) : !sb || !s || !('days' in s) || (auto ? !!standbyForDay(sbSibs as never[], s as never, iso) : !standbyRestricted(s as never) || standbyDayOk(s as never, iso)));
  const snap = (s: typeof service, iso: string) => {
    let d = iso;
    for (let g = 0; g < 400 && d && !dayOk(s, d); g++) d = isoDate(addDays(day(d), 1));
    return d;
  };
  const pickService = (id: string) => {
    setServiceId(id);
    if (id === AUTO_SB) {
      setStart('');
      setEnd('');
      return;
    }
    const s = services.find((x) => x.id === id);
    setStart(s?.start || '');
    setEnd(s?.end || '');
    if (sb && s) {
      const nf = snap(s, from);
      setFrom(nf);
      const nt = snap(s, to < nf ? nf : to);
      setTo(nt < nf ? nf : nt);
    }
  };

  const summary = useMemo(() => {
    if (employee && isAuto) {
      if (!from || to < from) return { warn: true, title: 'Das Enddatum liegt vor dem Startdatum.', sub: '' };
      let n = 0,
        skip = 0;
      const used = new Set<string>();
      for (const d of eachDay(from, to, 367)) {
        if (preset.only && !preset.only.includes(d)) continue;
        const m = autoFor(d);
        if (m) {
          n++;
          used.add(m.name);
        } else skip++;
      }
      if (!n) return { warn: true, title: 'Für diese Tage ist keine passende Bereitschaftszeit angelegt.', sub: '' };
      return { warn: false, title: `${n} ${n === 1 ? 'Eintrag' : 'Einträge'} · automatisch nach Wochentag`, sub: `${employee} · ${[...used].join(', ')} · ${f.fmtIsoDate(from)}${to !== from ? ' – ' + f.fmtIsoDate(to) : ''}${skip ? ` · ${skip} ${skip === 1 ? 'Tag' : 'Tage'} ohne passende Zeit ausgelassen` : ''}` };
    }
    if (!employee || !service) return { warn: false, title: !employee ? 'Mitarbeiter auswählen' : sb ? 'Bereitschaftszeit auswählen' : 'Dienst auswählen', sub: 'Danach Zeitraum festlegen und speichern.' };
    if (!from || to < from) return { warn: true, title: 'Das Enddatum liegt vor dem Startdatum.', sub: '' };
    let n = 0,
      skip = 0;
    const multi = to !== from;
    /* Teamregel „Dienste am Wochenende“ */
    const weOk = teamSettings(data.teams.find((t) => t.name === team)).weekendDuty;
    for (const d of eachDay(from, to, 367)) {
      const wd = (day(d).getDay() + 6) % 7;
      if (preset.only && !preset.only.includes(d)) continue;
      if (!sb && wd >= 5 && !weOk && !(edit && edit.date === d)) skip++;
      else if (preset.only && !sb && isHoliday(d)) skip++;
      else if (preset.only) n++;
      else if ((!sb && isHoliday(d)) || (sb && !dayOk(service, d))) skip++;
      else n++;
    }
    const st = start || service.start,
      en = end || service.end;
    if (sb && (!st || !en)) return { warn: true, title: 'Uhrzeit eingeben', sub: `${service.name} ist eine variable Bereitschaft – Beginn und Ende sind Pflicht.` };
    const mins = Math.round(durationHours(st, en) * 60) - (sb ? 0 : LUNCH_MIN);
    const net = mins > 0 ? ` · ${Math.floor(mins / 60)} Std.${mins % 60 ? ' ' + (mins % 60) + ' Min.' : ''}${sb ? '' : ' netto'}` : '';
    if (!n) return { warn: true, title: 'Im gewählten Zeitraum liegen keine Arbeitstage.', sub: '' };
    return {
      warn: false,
      title: `${edit ? (n === 1 ? 'Eintrag ändern' : `${n} Einträge ändern`) : `${n} ${n === 1 ? 'Eintrag' : 'Einträge'}`} · ${service.name}`,
      sub: `${employee} · ${st}–${en}${net} · ${f.fmtIsoDate(from)}${multi ? ' – ' + f.fmtIsoDate(to) : ''}${skip ? ` · ${skip} ${skip === 1 ? 'freier Tag' : 'freie Tage'} ausgelassen` : ''}`,
    };
  }, [employee, service, from, to, start, end, sb, prefs.dutyDays, edit, f, team, data.teams, preset.only, isAuto]);

  const submit = async () => {
    if (!employee) return toast('Bitte einen Mitarbeiter auswählen.');
    if (!service && !isAuto) return toast(sb ? 'Für dieses Team ist noch keine Bereitschaftszeit angelegt.' : 'Bitte zuerst unter „Dienstzeiten“ eine Dienstzeit für dieses Team anlegen.');
    if (!validDateInput(from) || !validDateInput(to || from)) return toast('Bitte ein gültiges Datum wählen.');
    // Wunsch-frei: einmal fragen, auch bei mehreren Tagen
    const wishDays = eachDay(from, to || from, 367).filter((d) => (data.unavailable || []).some((u) => u.employee === employee && u.date === d));
    if (wishDays.length) {
      const w = (data.unavailable || []).find((u) => u.employee === employee && u.date === wishDays[0]);
      const list = wishDays.length === 1 ? `am ${f.fmtIsoDate(wishDays[0])}${w?.note ? ` (${w.note})` : ''}` : `an ${wishDays.length} Tagen (ab ${f.fmtIsoDate(wishDays[0])})`;
      if (!(await ask(`${employee} hat sich ${list} „Wunsch-frei“ eingetragen. Trotzdem einteilen?`, 'Einteilen'))) return;
    }
    // Weiche Prüfungen (Bestätigung) wie in der Browser-Version
    for (const date of eachDay(from, to || from, 367)) {
      const others = data.entries.filter((a) => a.employee === employee && a.date === date && a.id !== edit?.id);
      const abs = others.find((a) => a.isAbsence && !['Abwesend untertägig', 'Arztbesuch', 'Urlaub 1/2 Tag'].includes(a.shift));
      if (abs && !(await ask(`${employee} ist am ${f.fmtIsoDate(date)} abwesend (${abs.shift}). Trotzdem einteilen?`, 'Einteilen'))) return;
      if (!sb && service && 'multi' in service && !shiftMulti(service)) {
        const taken = data.entries.find((a) => a.kind === 'Dienstplan' && !a.isAbsence && a.team === team && a.date === date && a.shift === service.name && a.employee !== employee && a.id !== edit?.id);
        if (taken && !(await ask(`${service.name} ist nur einmal pro Tag vorgesehen und am ${f.fmtIsoDate(date)} bereits mit ${taken.employee} besetzt. Trotzdem einteilen?`, 'Einteilen'))) return;
      }
      if (!sb && service) {
        const [ns, ne] = timeSpan({ start: start || service.start, end: end || service.end });
        const near = (o: number) => data.entries.filter((a) => a.employee === employee && a.date === isoDate(addDays(day(date), o)) && a.kind === 'Dienstplan' && !a.isAbsence && a.start && a.end && a.id !== edit?.id);
        const clash = near(-1).find((a) => timeSpan(a)[1] - 1440 > ns) || (ne > 1440 ? near(1).find((a) => timeSpan(a)[0] < ne - 1440) : undefined);
        if (clash && !(await ask(`${employee} hat am ${f.fmtIsoDate(clash.date)} bereits ${clash.shift} (${tRange(clash)}). Die Zeiten überschneiden sich. Trotzdem einteilen?`, 'Einteilen'))) return;
        /* Ruhezeit nach AZG: mind. 11 Stunden zwischen zwei Diensten */
        if (!clash) {
          const REST = 11 * 60;
          const before = near(-1).map((a) => ({ a, gap: ns - (timeSpan(a)[1] - 1440) })).concat(near(0).filter((a) => timeSpan(a)[1] <= ns).map((a) => ({ a, gap: ns - timeSpan(a)[1] })));
          const after = near(1).map((a) => ({ a, gap: timeSpan(a)[0] + 1440 - ne })).concat(near(0).filter((a) => timeSpan(a)[0] >= ne).map((a) => ({ a, gap: timeSpan(a)[0] - ne })));
          const tight = [...before, ...after].filter((x) => x.gap >= 0 && x.gap < REST).sort((x, y) => x.gap - y.gap)[0];
          if (tight && !(await ask(`Zwischen ${tight.a.shift} am ${f.fmtIsoDate(tight.a.date)} (${tRange(tight.a)}) und diesem Dienst liegen nur ${(Math.round((tight.gap / 60) * 10) / 10).toLocaleString('de-AT')} Stunden Ruhezeit – vorgeschrieben sind mindestens 11 Stunden. Trotzdem einteilen?`, 'Einteilen'))) return;
        }
      }
    }
    const r = await run(saveDuty({ area, team, employee, serviceId, from, to: to || from, start, end, editId: edit?.id || null, dutyDays: prefs.dutyDays, only: preset.only }), { undo: edit ? `${employee} bearbeitet` : `${area === 'Bereitschaft' ? 'Bereitschaft' : 'Dienst'} für ${employee}` });
    if (r.ok) {
      try {
        if (!edit && service) localStorage.setItem(lastKey(team), service.name);
      } catch {
        /* privat */
      }
      onClose();
    }
  };

  const variable = sb && service && isVariableStandby(service as never);
  return (
    <Modal
      title={edit ? 'Eintrag bearbeiten' : sb ? 'Bereitschaft einteilen' : 'Neuen Dienst einteilen'}
      sub={sb ? 'Wird an jedem Tag im Zeitraum eingetragen.' : 'Wird an jedem Arbeitstag (Mo–Fr, ohne Feiertage) im Zeitraum eingetragen.'}
      icon={sb ? 'moon' : 'cal'}
      className={`duty-modal ${modalClass}`}
      onClose={onClose}
      onSubmit={submit}
      footer={
        <ModalActions
          onCancel={onClose}
          okLabel={edit ? 'Speichern' : sb ? 'Bereitschaft einteilen' : 'Dienst einteilen'}
          left={
            edit && inRange.length ? (
              <button type="button" className="btn ghost danger-text" onClick={removeRange}>
                <Icon name="trash" />
                {inRange.length === 1 ? 'Löschen' : `${inRange.length} ${sb ? 'Bereitschaften' : 'Dienste'} löschen`}
              </button>
            ) : existing.length ? (
              <button type="button" className="btn ghost danger-text" onClick={removeExisting} title={`Alle ${sb ? 'Bereitschaften' : 'Dienste'} von ${employee} im gewählten Zeitraum löschen`}>
                <Icon name="trash" />
                {existing.length === 1 ? `Vorhandenen ${sb ? 'Eintrag' : 'Dienst'} löschen` : `${existing.length} vorhandene ${sb ? 'Bereitschaften' : 'Dienste'} löschen`}
              </button>
            ) : undefined
          }
        />
      }
    >
      {head}
      <div className="te-two">
        <Field label="Team">
          <Picker
            value={team}
            onChange={(v) => {
              setTeam(v);
              setEmployee('');
              const list = sb ? data.standbyTimes.filter((x) => standbyTimeForTeam(x, v, data.teams)) : data.shiftTypes.filter((x) => x.team === v);
              const id = lastService(v, list);
              const auto2 = autoListFor(list).length > 0;
              setServiceId(auto2 ? AUTO_SB : id);
              const sv = auto2 ? undefined : list.find((x) => x.id === id);
              setStart(sv?.start || '');
              setEnd(sv?.end || '');
            }}
            options={teams.map((x) => ({ value: x.name, label: x.name, sub: `${x.memberIds.length} ${x.memberIds.length === 1 ? 'Mitglied' : 'Mitglieder'}`, pic: 'team', color: teamColor(x) }))}
            empty="Kein Team zugewiesen"
            search="Team suchen …"
          />
        </Field>
        <Field label="Mitarbeiter">
          <Picker value={employee} onChange={setEmployee} options={people.map((p) => ({ value: p.name, label: p.name, sub: p.role, pic: 'person', color: teamColor(t) }))} placeholder="Mitarbeiter auswählen" empty="Keine Mitarbeiter in diesem Team" search="Name suchen …" />
        </Field>
      </div>
      <Field label={sb ? 'Bereitschaftszeit' : 'Dienst'}>
        <Picker
          value={serviceId}
          onChange={pickService}
          placeholder={sb ? 'Bereitschaftszeit auswählen' : 'Dienst auswählen'}
          empty={sb ? 'Für dieses Team ist keine Bereitschaftszeit angelegt' : 'Keine Dienstzeiten für dieses Team angelegt'}
          options={[
            ...(autoList.length ? [{ value: AUTO_SB, label: 'Automatisch nach Wochentag', sub: autoList.map((x) => `${standbyDaysLabel(x as never)} → ${x.name}`).join(' · '), pic: 'icon' as const, icon: 'moon', color: t?.standbyColor || '#159da8' }] : []),
            ...services.map((x) => {
              const m = Math.round(durationHours(x.start, x.end) * 60) - (sb ? 0 : LUNCH_MIN);
              return { value: x.id, label: x.name, sub: tRange(x as never, ' – ') + (sb ? '' : ` · ${Math.floor(m / 60)} Std.${m % 60 ? ' ' + (m % 60) + ' Min.' : ''} netto`), pic: 'icon' as const, icon: sb ? 'moon' : 'clock', color: sb ? t?.standbyColor || '#159da8' : shiftHexColor(x.color) };
            }),
          ]}
        />
      </Field>
      {service && (
        <Field label="Uhrzeit für diesen Eintrag" note={variable ? 'Variable Bereitschaft – bitte Beginn und Ende für diesen Eintrag eingeben.' : 'Die Uhrzeiten gelten nur für diesen Eintrag und ändern die hinterlegte Dienstzeit nicht.'} className={variable ? 'needs-time' : ''}>
          <TimeRange start={start} end={end} onStart={setStart} onEnd={setEnd} />
        </Field>
      )}
      <Field
        label="Zeitraum"
        note={
          edit && series && series.count > 1
            ? `${edit.employee} hat „${edit.shift}“ hier an ${series.count} Tagen (${f.fmtIsoDate(series.from)} – ${f.fmtIsoDate(series.to)}). Speichern ändert, „Löschen“ entfernt alle Einträge im gewählten Zeitraum – für nur einen Tag den Zeitraum verkleinern oder im ⋯-Menü löschen.`
            : isAuto
              ? `Automatisch je Tag: ${autoList.map((x) => `${standbyDaysLabel(x as never)} → ${x.name}`).join(' · ')}`
              : auto
              ? `Automatisch je Tag: ${(sbSibs as { name: string }[]).map((x) => `${standbyDaysLabel(x as never)} → ${x.name}`).join(' · ')}`
              : sb && service && standbyRestricted(service as never)
              ? `„${service.name}“ – eintragbar: ${standbyDaysLabel(service as never)}. Andere Tage sind im Kalender ausgegraut.`
              : undefined
        }
      >
        {preset.only ? <PickedDays dates={preset.only} /> : <DateRange from={from} to={to} onFrom={setFrom} onTo={setTo} allowed={sb && (service || isAuto) ? (iso) => dayOk(service, iso) : undefined} />}
      </Field>
      <div className={`wp-summary ${summary.warn ? 'warn' : ''}`} aria-live="polite">
        <span className="wp-sum-ic">
          <Icon name={summary.warn ? 'alert' : sb ? 'moon' : 'cal'} />
        </span>
        <div>
          <b>{summary.title}</b>
          {summary.sub && <small>{summary.sub}</small>}
        </div>
      </div>
    </Modal>
  );
}

/* ======================= Abwesenheit ======================= */
export function AbsenceDialog({ onClose }: { onClose: () => void }) {
  const { ctx, data, user, f, run, teamColor } = useApp();
  const allowed = absenceTeams(ctx);
  const eligible = data.staff.filter((s) => ['Abteilungsleiter', 'Admin'].includes(user.role) || allowed.some((t) => t.memberIds.includes(s.id)));
  const [employee, setEmployee] = useState(eligible.find((s) => s.id === user.id)?.name || '');
  const [kind, setKind] = useState('');
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [note, setNote] = useState('');
  const timed = TIMED_ABSENCES.includes(kind);
  const t2 = to || from;
  const days = t2 >= from ? daysBetween(from, t2) + 1 : 0;
  /* Konflikt: an diesen Tagen hat die Person schon einen Dienst – vor dem Eintragen je Tag entscheiden */
  const fullDay = !!kind && !timed && kind !== 'Urlaub 1/2 Tag';
  const clashes = fullDay && employee && t2 >= from ? data.entries.filter((a) => a.employee === employee && a.kind === 'Dienstplan' && !a.isAbsence && a.date >= from && a.date <= t2).sort((a, b) => a.date.localeCompare(b.date)) : [];
  const [choices, setChoices] = useState<Record<string, 'duty' | 'absence'> | null>(null);
  const save = async (conflicts?: Record<string, 'duty' | 'absence'>) => {
    const r = await run(createAbsence({ employee, kind, from, to: t2, start, end, note, conflicts }), { undo: `${kind} für ${employee}` });
    if (r.ok) onClose();
  };
  /* Urlaub ohne Freigabe-Recht (Teamregel „Urlaub selbst eintragen“ aus): geht als „Urlaub?“ zur Freigabe, Dienste bleiben */
  const pendingMode = isVacationKind(kind) && !vacationDirect(ctx, data.staff.find((x) => x.name === employee));
  if (choices)
    return (
      <Modal
        title="Konflikt mit Diensten"
        sub={`${employee} hat im gewählten Zeitraum schon ${clashes.length === 1 ? 'einen Dienst' : 'Dienste'}. Was soll gelten?`}
        icon="alert"
        className="abs-clash-modal"
        onClose={() => setChoices(null)}
        onSubmit={() => save(choices)}
        footer={
          <>
            <button type="button" className="btn ghost" onClick={() => setChoices(null)}>
              Zurück
            </button>
            <span className="wp-actions-right">
              <button type="submit" className="btn primary">
                Übernehmen
              </button>
            </span>
          </>
        }
      >
        <div className="clash-span">
          <span className="clash-span-ic">
            <Icon name="travel" />
          </span>
          <div>
            <small>{kind}</small>
            <b>{t2 !== from ? `${f.fmtShortWd(day(from))} – ${f.fmtShortWd(day(t2))}` : f.fmtShortWd(day(from))}</b>
          </div>
        </div>
        <div className="clash-duties">
          <small>Eingetragene Dienste in diesem Zeitraum</small>
          <ul>
            {groupRuns(clashes).map((g) => (
              <li key={g.from}>
                <span>{g.from === g.to ? f.fmtShortWd(day(g.from)) : `${f.fmtShortWd(day(g.from))} – ${f.fmtShortWd(day(g.to))}`}</span>
                <b>{g.label}</b>
                <em>{g.n} {g.n === 1 ? 'Tag' : 'Tage'}</em>
              </li>
            ))}
          </ul>
        </div>
        {(() => {
          const all: 'duty' | 'absence' = clashes.every((a) => choices[a.date] === 'duty') ? 'duty' : 'absence';
          const setAll = (v: 'duty' | 'absence') => setChoices(Object.fromEntries(clashes.map((a) => [a.date, v])));
          return (
            <div className="clash-pick" role="radiogroup" aria-label="Was soll gelten?">
              <button type="button" role="radio" aria-checked={all === 'absence'} className={`clash-opt${all === 'absence' ? ' on' : ''}`} onClick={() => setAll('absence')}>
                <b>{kind} eintragen</b>
                <small>Die Dienste in diesem Zeitraum werden entfernt.</small>
              </button>
              <button type="button" role="radio" aria-checked={all === 'duty'} className={`clash-opt${all === 'duty' ? ' on' : ''}`} onClick={() => setAll('duty')}>
                <b>Dienste behalten</b>
                <small>An Tagen mit Dienst wird kein {kind} eingetragen.</small>
              </button>
            </div>
          );
        })()}
      </Modal>
    );
  return (
    <Modal
      title="Abwesenheit eintragen"
      sub="Wird im Dienstplan beim Mitarbeiter angezeigt."
      icon="travel"
      className="abs-modal"
      onClose={onClose}
      onSubmit={async () => {
        const p = data.staff.find((x) => x.name === employee);
        if (!canCreateAbsenceFor(ctx, p)) return;
        if (clashes.length && !pendingMode) return setChoices(Object.fromEntries(clashes.map((a) => [a.date, 'absence'])));
        await save();
      }}
      footer={<ModalActions onCancel={onClose} okLabel={pendingMode ? 'Zur Freigabe senden' : 'Abwesenheit speichern'} />}
    >
      {pendingMode && (
        <div className="vac-info">
          <Icon name="clock" />
          <span>
            <b>{kind} braucht eine Freigabe.</b> Er wird als „{kind}?“ zusätzlich zu deinen Diensten eingetragen und geht an Teamleitung bzw. Stellvertretung. Bis zur Bestätigung steht beim Darüberfahren „Warten auf Freigabe“.
          </span>
        </div>
      )}
      <Field label="Mitarbeiter">
        <Picker
          value={employee}
          onChange={setEmployee}
          placeholder="Mitarbeiter auswählen"
          search="Name oder Team suchen …"
          options={eligible.map((s) => {
            const tt = absenceTeamFor(ctx, s);
            return { value: s.name, label: s.name, sub: tt?.name || 'Ohne Team', pic: 'person', color: teamColor(tt) };
          })}
        />
      </Field>
      <Field label="Art der Abwesenheit">
        <Picker value={kind} onChange={setKind} placeholder="Art der Abwesenheit wählen" options={ABSENCE_KINDS.map(([v, ic, sub]) => ({ value: v, label: v, sub, pic: 'icon', icon: ic, color: '#d69b38' }))} />
      </Field>
      {timed && (
        <Field label="Uhrzeit">
          <TimeRange start={start} end={end} onStart={setStart} onEnd={setEnd} startLabel="Von" endLabel="Bis" />
        </Field>
      )}
      <Field label="Zeitraum" note="Ohne „Bis“ gilt die Abwesenheit nur für einen Tag.">
        <DateRange from={from} to={to} onFrom={setFrom} onTo={setTo} toLabel="Bis (optional)" toRequired={false} />
      </Field>
      <Field label={<>Bemerkung <span className="muted">(optional)</span></>} note="Die Bemerkung wird beim Mitarbeiter im Dienstplan angezeigt.">
        <textarea rows={2} placeholder="Zusätzliche Information oder Hinweis …" value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <div className={`wp-summary ${kind && employee && !days ? 'warn' : ''}`} aria-live="polite">
        <span className="wp-sum-ic">
          <Icon name="travel" />
        </span>
        {!kind || !employee ? (
          <div>
            <b>{!employee ? 'Mitarbeiter auswählen' : 'Art der Abwesenheit wählen'}</b>
            <small>Danach Zeitraum festlegen und speichern.</small>
          </div>
        ) : !days ? (
          <div>
            <b>Das Enddatum liegt vor dem Startdatum.</b>
          </div>
        ) : (
          <div>
            <b>
              {kind} · {days} {days === 1 ? 'Tag' : 'Tage'}
            </b>
            <small>
              {employee} · {f.fmtIsoDate(from)}
              {days > 1 ? ' – ' + f.fmtIsoDate(t2) : ''}
              {timed && start && end ? ` · ${start}–${end}` : ''}
            </small>
          </div>
        )}
      </div>
    </Modal>
  );
}

/* ======================= Arbeitsort ======================= */
/** mit Strg einzeln ausgewählte Tage als kompakte Liste */
function PickedDays({ dates }: { dates: string[] }) {
  const { f } = useApp();
  return (
    <div className="picked-days" aria-label="Ausgewählte Tage">
      {[...dates].sort().map((d) => (
        <span key={d} className="chip picked-day">
          {f.fmtShortWd(day(d))}
        </span>
      ))}
    </div>
  );
}

export function WorkplaceDialog({ preset, onClose, head, modalClass = '' }: { preset: { from?: string; to?: string; type?: 'Homeoffice' | 'Büro'; employee?: string; only?: string[] }; onClose: () => void; head?: ReactNode; modalClass?: string }) {
  const { ctx, data, user, f, run, ask, teamColor, toast } = useApp();
  /* Arbeitsort anderer Mitarbeiter: Admins für alle, Teamleiter für die Mitarbeiter ihrer Teams */
  const people = useMemo(() => workplacePeople(ctx), [ctx]);
  const manager = people.some((p) => p.name !== user.name);
  const [reason, setReason] = useState('');
  const [employee, setEmployee] = useState(preset.employee || user.name);
  const [type, setType] = useState<'Homeoffice' | 'Büro'>(preset.type || 'Homeoffice');
  const [from, setFrom] = useState(preset.from || today());
  const [to, setTo] = useState(preset.to || preset.from || today());
  const name = manager && people.some((p) => p.name === employee) ? employee : user.name;
  const days = useMemo(() => (validDateInput(from) && validDateInput(to) && to >= from ? eachDay(from, to).filter((d) => ![0, 6].includes(day(d).getDay()) && !isHoliday(d) && (!preset.only || preset.only.includes(d))) : null), [from, to, preset.only]);
  const withDuty = days ? days.filter((x) => data.entries.some((a) => a.kind === 'Dienstplan' && !a.isAbsence && a.employee === name && a.date === x)).length : 0;
  const existing = days ? days.filter((x) => data.entries.some((a) => a.kind === 'Arbeitsort' && a.employee === name && a.date === x)).length : 0;
  /* 24-Stunden-Sperre: eigene Bürotage nur mit Bestätigung von Teamleiter/Stellvertretung ändern */
  const locked = name === user.name && days && officeLockEnabled(data, name) ? lockedOfficeDays(data.entries, name, days) : [];
  const needsReason = (remove: boolean) => locked.length > 0 && (remove || type === 'Homeoffice');
  const [lockAsk, setLockAsk] = useState<null | { remove: boolean }>(null);
  const lockedText = locked.length === 1 ? f.fmtWithWeekday(day(locked[0])) : `${locked.length} Bürotage (${f.fmtShortWd(day(locked[0] || today()))} – ${f.fmtShortWd(day(locked[locked.length - 1] || today()))})`;
  /* Homeoffice-Kontingent je betroffenem Monat (mit der geplanten Eintragung) */
  const hoModel = data.settings.hoModels?.[data.staff.find((p) => p.name === name)?.id || ''] as HoModel | undefined;
  const quotas: { ym: string; label: string; q: HoQuota }[] = useMemo(() => {
    if (!hoModel) return [];
    const list = days && days.length ? days : [from];
    const months: string[] = [...new Set<string>(list.filter(validDateInput).map((d: string) => d.slice(0, 7)))].slice(0, 3);
    const plan = Object.fromEntries((days || []).map((d) => [d, type]));
    return months.map((ym: string) => {
      const [y, m] = ym.split('-').map(Number);
      return { ym, label: new Date(y, m - 1, 1).toLocaleDateString('de-AT', { month: 'long', year: 'numeric' }), q: hoQuota(data.entries, name, y, m - 1, hoModel, plan) };
    });
  }, [hoModel, days, from, type, data.entries, name]);
  const quick = (q: string) => {
    const t = new Date();
    t.setHours(12, 0, 0, 0);
    let a = t,
      z = t;
    if (q === 'tomorrow') {
      a = addDays(t, 1);
      while (a.getDay() === 0 || a.getDay() === 6 || isHoliday(isoDate(a))) a = addDays(a, 1);
      z = a;
    } else if (q === 'week') {
      a = weekStart(t);
      z = addDays(a, 4);
    } else if (q === 'next') {
      a = addDays(weekStart(t), 7);
      z = addDays(a, 4);
    }
    setFrom(isoDate(a));
    setTo(isoDate(z));
  };
  return (
    <>
    <Modal
      title={manager ? 'Arbeitsort eintragen' : 'Meinen Arbeitsort eintragen'}
      sub={manager ? 'Wird beim jeweiligen Dienst als Hinweis angezeigt.' : 'Nur dein eigener Arbeitsort wird geändert · erscheint als Hinweis bei deinem Dienst.'}
      icon={type === 'Homeoffice' ? 'home' : 'work'}
      className={modalClass}
      onClose={onClose}
      onSubmit={async () => {
        const bad = quotas.find((x) => x.q.hoOver > 0);
        if (needsReason(false)) return setLockAsk({ remove: false });
        if (bad && !(await ask(`Damit ${name === user.name ? 'hättest du' : 'hätte ' + name} im ${bad.label} ${bad.q.ho} Homeoffice-Tage – erlaubt sind höchstens ${bad.q.hoMax} (${HO_MODEL_LABEL[bad.q.model]}). Trotzdem speichern?`, 'Trotzdem speichern'))) return;
        const r = await run(saveWorkplace({ employee: name, type, from, to, only: preset.only }), { undo: `${type} für ${name}` });
        if (r.ok) onClose();
      }}
      footer={
        <ModalActions
          onCancel={onClose}
          left={
            <button
              type="button"
              className="btn ghost danger-text"
              disabled={!existing}
              onClick={async () => {
                if (needsReason(true)) return setLockAsk({ remove: true });
                if (!(await ask(`Arbeitsort von ${name} an ${existing} ${existing === 1 ? 'Tag' : 'Tagen'} entfernen?`, 'Entfernen'))) return;
                const r = await run(saveWorkplace({ employee: name, type, from, to, remove: true, only: preset.only }), { undo: `${type} entfernt` });
                if (r.ok) onClose();
              }}
            >
              <Icon name="trash" />
              Im Zeitraum entfernen
            </button>
          }
        />
      }
    >
      {head}
      {manager ? (
        <Field label="Mitarbeiter">
          <Picker
            value={employee}
            onChange={setEmployee}
            search="Name oder Team suchen …"
            options={[...people].sort((a, b) => a.name.localeCompare(b.name, 'de')).map((p) => {
              const ts = data.teams.filter((t) => t.memberIds.includes(p.id));
              return { value: p.name, label: p.name, sub: ts.map((t) => t.name).join(', '), pic: 'person', color: teamColor(ts[0]) };
            })}
          />
        </Field>
      ) : (
        <div className="wp-me">
          <Avatar name={user.name} size={36} />
          <div>
            <b>{user.name}</b>
            <small>Dein Arbeitsort</small>
          </div>
        </div>
      )}
      <Field label="Arbeitsort">
        <div className="wp-types" role="radiogroup" aria-label="Arbeitsort">
          {(
            [
              ['Homeoffice', 'home', 'Arbeiten von zu Hause'],
              ['Büro', 'work', 'Arbeiten vor Ort'],
            ] as const
          ).map(([v, ic, s]) => (
            <label className="wp-type" key={v}>
              <input type="radio" name="wp-type" value={v} checked={type === v} onChange={() => setType(v)} />
              <span className="wp-type-card">
                <span className="wp-type-ic">
                  <Icon name={ic} />
                </span>
                <b>{v}</b>
                <small>{s}</small>
                <i className="wp-type-check">
                  <Icon name="check" />
                </i>
              </span>
            </label>
          ))}
        </div>
      </Field>
      <Field label="Zeitraum" note="Arbeitsorte werden nur von Montag bis Freitag eingetragen – Feiertage werden ausgelassen.">
        {preset.only ? <PickedDays dates={preset.only} /> : <DateRange from={from} to={to} onFrom={setFrom} onTo={setTo} />}
        {!preset.only && <div className="wp-quick">
          {(
            [
              ['today', 'Heute'],
              ['tomorrow', 'Nächster Werktag'],
              ['week', 'Diese Woche'],
              ['next', 'Nächste Woche'],
            ] as const
          ).map(([k, l]) => (
            <button key={k} type="button" className="chip" onClick={() => quick(k)}>
              {l}
            </button>
          ))}
        </div>}
      </Field>
      <div className={`wp-summary ${!days || !days.length ? 'warn' : ''}`} aria-live="polite">
        {!days ? (
          <>
            <Icon name="alert" />
            <span>Bitte einen gültigen Zeitraum wählen („Bis“ darf nicht vor „Von“ liegen).</span>
          </>
        ) : !days.length ? (
          <>
            <Icon name="alert" />
            <span>Am Wochenende und an Feiertagen kann kein Arbeitsort eingetragen werden. Bitte einen Werktag wählen.</span>
          </>
        ) : (
          <>
            <span className="wp-sum-ic">
              <Icon name={type === 'Homeoffice' ? 'home' : 'work'} />
            </span>
            <div>
              <b>
                {type} · {days.length} {days.length === 1 ? 'Tag' : 'Tage'}
              </b>
              <small>{days.length === 1 ? f.fmtWithWeekday(day(days[0])) : `${f.fmtShortWd(day(days[0]))} – ${f.fmtShortWd(day(days[days.length - 1]))}`}</small>
              <small>
                {withDuty ? `Bei ${withDuty} von ${days.length} Tagen als Hinweis beim Dienst sichtbar.` : 'An diesen Tagen ist noch kein Dienst eingetragen.'}
                {existing ? ` ${existing} ${existing === 1 ? 'Tag wird' : 'Tage werden'} überschrieben.` : ''}
              </small>
            </div>
          </>
        )}
      </div>
      {quotas.map(({ ym, label, q }) => (
        <div key={ym} className={`ho-quota ${hoProblem(q) ? 'warn' : ''}`} aria-live="polite">
          <Icon name={hoProblem(q) ? 'alert' : 'home'} />
          <div>
            <b>
              {HO_MODEL_LABEL[q.model]} · {label}
            </b>
            <span>
              Homeoffice {q.ho} von max. {q.hoMax}
              {q.model === 'gross' ? ` · Büro ${q.office} von mind. ${q.officeMin}` : ` · Büro ${q.office}`}
            </span>
            <small>
              {q.workdays} Arbeitstage{q.vacation ? ` · ${q.vacation} ${q.vacation === 1 ? 'Urlaubs-/Gleittag' : 'Urlaubs-/Gleittage'}` : ''}
              {q.hoOver > 0 ? ` · ${q.hoOver} Homeoffice-${q.hoOver === 1 ? 'Tag' : 'Tage'} zu viel` : ''}
              {q.officeUnreachable ? ` · Mindest-Bürotage sind nicht mehr erreichbar` : q.officeMissing ? ` · noch ${q.officeMissing} ${q.officeMissing === 1 ? 'Bürotag' : 'Bürotage'} nötig` : ''}
            </small>
          </div>
        </div>
      ))}
    </Modal>
      {lockAsk && (
        /* Gesperrter Bürotag: Popup nach „Speichern“ – Grund eingeben und beim Teamleiter anfragen */
        <Modal
          title="Arbeitsort-Änderung anfragen"
          icon="build"
          className="office-req-modal"
          onClose={() => setLockAsk(null)}
          onSubmit={async () => {
            if (!reason.trim()) return toast('Bitte einen Grund angeben.');
            const r = await run(saveWorkplace({ employee: name, type, from, to, remove: lockAsk.remove || undefined, reason: reason.trim(), only: preset.only }));
            if (r.ok) {
              setLockAsk(null);
              onClose();
            }
          }}
          footer={<ModalActions onCancel={() => setLockAsk(null)} okLabel="Arbeitsort-Änderung anfragen" disabled={!reason.trim()} />}
        >
          <div className="wp-lock">
            <Icon name="alert" />
            <div>
              <b>{lockedText} gesperrt</b>
              <small>Bürotage können ab 24 Stunden vor Dienstbeginn nicht mehr selbst auf Homeoffice geändert oder entfernt werden. Bei Krankheit oder anderen Gründen muss der Teamleiter bestätigen (ist er abwesend, die Stellvertretung oder die Abteilungsleitung) – bis dahin bleibt der Bürotag bestehen.</small>
              <textarea rows={2} maxLength={300} autoFocus placeholder="Grund, z. B. Krankheit (wird an den Teamleiter gesendet)" value={reason} onChange={(e) => setReason(e.target.value)} />
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}

/* ======================= Rotation: Bereitschaft ======================= */
function defaultRange(current: Date) {
  const from = today();
  let to = isoDate(new Date(current.getFullYear(), current.getMonth() + 1, 0));
  if (to < from) {
    const t = new Date();
    to = isoDate(new Date(t.getFullYear(), t.getMonth() + 1, 0));
  }
  return { from, to };
}

function ModeChoice({ mode, setMode }: { mode: 'week' | 'day'; setMode: (m: 'week' | 'day') => void }) {
  return (
    <Field label="Wechsel">
      <div className="wp-types rot-modes" role="radiogroup" aria-label="Wechsel">
        {(
          [
            ['week', 'cal', 'Wöchentlich', 'Wechsel jeden Montag'],
            ['day', 'refresh', 'Täglich', 'Wechsel jeden Tag'],
          ] as const
        ).map(([v, ic, l, s]) => (
          <label className="wp-type" key={v}>
            <input type="radio" name="mode" checked={mode === v} onChange={() => setMode(v)} />
            <span className="wp-type-card">
              <span className="wp-type-ic">
                <Icon name={ic} />
              </span>
              <b>{l}</b>
              <small>{s}</small>
              <i className="wp-type-check">
                <Icon name="check" />
              </i>
            </span>
          </label>
        ))}
      </div>
    </Field>
  );
}

function KeepChoice({ keep, setKeep }: { keep: boolean; setKeep: (v: boolean) => void }) {
  return (
    <label className="check wp-check">
      <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
      <span>
        <b>Bestehende Einträge behalten</b>
        <small className="muted block">Nur Lücken füllen – bereits geplante Tage bleiben unverändert.</small>
      </span>
    </label>
  );
}

export function StandbyRotationDialog({ current, preTeams, onClose }: { current: Date; preTeams: string[]; onClose: () => void }) {
  const { ctx, data, run, teamColor, toast } = useApp();
  const avail = manageableTeams(ctx, 'Bereitschaft');
  const [teams, setTeams] = useState<string[]>(preTeams.length ? preTeams.filter((n) => avail.some((t) => t.name === n)) : avail.map((t) => t.name));
  const [timeId, setTimeId] = useState(data.standbyTimes[0]?.id || '');
  const r = defaultRange(current);
  const [from, setFrom] = useState(r.from);
  const [to, setTo] = useState(r.to);
  const [mode, setMode] = useState<'week' | 'day'>('week');
  const [keep, setKeep] = useState(true);
  const [vs, setVs] = useState('');
  const [ve, setVe] = useState('');
  const st = data.standbyTimes.find((x) => x.id === timeId);
  const variable = !!st && isVariableStandby(st);
  /* Wer macht Bereitschaft – je Team, wird gespeichert und bei der Rotation berücksichtigt */
  const savedSb = useMemo(() => Object.fromEntries(avail.map((t) => [t.name, standbyRotationMembers(t, data.staff).map((p) => p.id)])), [avail, data.staff]);
  const [sbIds, setSbIds] = useState<Record<string, string[]>>(savedSb);
  const sbChanged = (tn: string) => [...(sbIds[tn] || [])].sort().join() !== [...(savedSb[tn] || [])].sort().join();
  const saveSb = async (only?: string[]) => {
    for (const tn of only || teams) {
      if (!sbChanged(tn)) continue;
      const res = await run(saveRotationSettings({ team: tn, area: 'Bereitschaft', standbyIds: sbIds[tn] || [] }), { silent: !only });
      if (!res.ok) return false;
    }
    return true;
  };
  return (
    <Modal
      title="Rotation automatisch planen"
      sub="Verteilt die Bereitschaft gleichmäßig auf die festgelegten Personen."
      icon="refresh"
      className="form-dialog rot-modal"
      onClose={onClose}
      onSubmit={async () => {
        if (variable && (!vs || !ve)) return toast(`${st!.name} ist eine variable Bereitschaft – bitte Beginn und Ende eingeben.`);
        const empty = teams.find((tn) => !(sbIds[tn] || []).length);
        if (empty) return toast(`Bitte für ${empty} mindestens eine Person auswählen, die Bereitschaft macht.`);
        if (!(await saveSb())) return;
        const res = await run(runStandbyRotation({ teams, timeId, from, to, mode, keep, start: vs, end: ve }), { undo: 'Bereitschafts-Rotation' });
        if (res.ok) onClose();
      }}
      footer={<ModalActions onCancel={onClose} okLabel="Rotation erstellen" />}
    >
      <MultiPick label="Teams" items={avail.map((t) => ({ value: t.name, label: t.name, color: teamColor(t), small: t.memberIds.length }))} selected={teams} onChange={setTeams} allLabel="Alle meine Teams" emptyLabel="Team auswählen …" />
      <RotationPeople
        title="Wer macht Bereitschaft?"
        note="Nur ausgewählte Personen werden eingeteilt (Standard: alle außer der Teamleitung). Die Auswahl wird je Team gespeichert."
        teams={teams}
        render={(tn) => {
          const t = data.teams.find((x) => x.name === tn);
          if (!t) return null;
          const sel = sbIds[tn] || [];
          return data.staff
            .filter((p) => t.memberIds.includes(p.id))
            .map((p) => {
              const on = sel.includes(p.id);
              const lead = p.id === t.leaderId || p.role === 'Teamleiter';
              return (
                <button key={p.id} type="button" className={`rot-chip person ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => setSbIds({ ...sbIds, [tn]: on ? sel.filter((x) => x !== p.id) : [...sel, p.id] })}>
                  {on ? <Icon name="check" /> : <Avatar name={p.name} size={18} />}
                  {p.name}
                  {lead && <small>Teamleitung</small>}
                </button>
              );
            });
        }}
        count={(tn) => `${(sbIds[tn] || []).length} von ${data.teams.find((x) => x.name === tn)?.memberIds.length || 0}`}
        dirty={teams.some(sbChanged)}
        onSave={() => saveSb(teams.filter(sbChanged))}
      />
      <Field label="Bereitschaftszeit">
        <Picker
          value={timeId}
          onChange={setTimeId}
          placeholder="Bereitschaftszeit auswählen"
          options={data.standbyTimes.map((x) => ({ value: x.id, label: x.name, sub: `${tRange(x, ' – ')} · ${standbyTimeAllTeams(x) ? 'Alle Teams' : standbyTimeTeams(x, data.teams).length + ' Teams'}`, pic: 'icon', icon: 'moon', color: x.color }))}
        />
      </Field>
      {variable && (
        <Field label={<>Uhrzeit <span className="muted">(variable Bereitschaft)</span></>} note="Gilt für alle Einträge dieser Rotation.">
          <TimeRange start={vs} end={ve} onStart={setVs} onEnd={setVe} />
        </Field>
      )}
      <Field label="Zeitraum">
        <DateRange from={from} to={to} onFrom={setFrom} onTo={setTo} />
      </Field>
      <ModeChoice mode={mode} setMode={setMode} />
      <KeepChoice keep={keep} setKeep={setKeep} />
      <small className="wp-note rot-note">
        <Icon name="alert" />
        <span>Die Reihenfolge setzt dort fort, wo die letzte Bereitschaft vor dem Zeitraum endete. Ganztägig abwesende Personen werden für diesen Tag automatisch vertreten.</span>
      </small>
    </Modal>
  );
}

/* ======================= Rotation: Dienstplan ======================= */
export function DutyRotationDialog({ current, preTeams, onClose }: { current: Date; preTeams: string[]; onClose: () => void }) {
  const { ctx, data, run, ask, teamColor } = useApp();
  const avail = manageableTeams(ctx, 'Dienstplan').filter((t) => data.shiftTypes.some((s) => s.team === t.name));
  const [teams, setTeams] = useState<string[]>(preTeams.length ? preTeams.filter((n) => avail.some((t) => t.name === n)) : avail.map((t) => t.name));
  const names = [...new Set(data.shiftTypes.filter((s) => avail.some((t) => t.name === s.team)).map((s) => s.name))];
  const [shifts, setShifts] = useState<string[]>(names);
  const r = defaultRange(current);
  const [from, setFrom] = useState(r.from);
  const [to, setTo] = useState(r.to);
  const [mode, setMode] = useState<'week' | 'day'>('week');
  const [keep, setKeep] = useState(true);
  const visibleShift = (n: string) => !teams.length || teams.some((t) => data.shiftTypes.some((s) => s.team === t && s.name === n));
  /* Wunschdienste je Person – je Team gespeichert, die Rotation teilt sie bevorzugt zu */
  const savedFav = useMemo(() => Object.fromEntries(avail.map((t) => [t.name, teamSettings(t).dutyFavorites])), [avail]);
  const [favs, setFavs] = useState<Record<string, Record<string, string[]>>>(savedFav);
  const norm = (o: Record<string, string[]> = {}) =>
    JSON.stringify(
      Object.entries(o)
        .filter(([, l]) => l.length)
        .map(([k, l]) => [k, [...l].sort()])
        .sort(),
    );
  const favChanged = (tn: string) => norm(favs[tn]) !== norm(savedFav[tn]);
  const saveFav = async (only?: string[]) => {
    for (const tn of only || teams) {
      if (!favChanged(tn)) continue;
      const res = await run(saveRotationSettings({ team: tn, area: 'Dienstplan', dutyFavorites: favs[tn] || {} }), { silent: !only });
      if (!res.ok) return false;
    }
    return true;
  };
  const favCount = teams.reduce((n, tn) => n + Object.values((favs[tn] || {}) as Record<string, string[]>).filter((l) => l.length).length, 0);
  return (
    <Modal
      title="Rotation automatisch planen"
      sub="Verteilt die Dienste gleichmäßig im Wechsel auf alle Teammitglieder."
      icon="refresh"
      className="form-dialog rot-modal"
      onClose={onClose}
      onSubmit={async () => {
        const removing = keep ? 0 : data.entries.filter((a) => a.kind === 'Dienstplan' && !a.isAbsence && a.date >= from && a.date <= to && teams.includes(a.team)).length;
        if (removing && !(await ask(`${removing} bestehende Dienste im Zeitraum werden ersetzt. Fortfahren?`, 'Ersetzen'))) return;
        if (!(await saveFav())) return;
        const res = await run(runDutyRotation({ teams, shifts: shifts.filter(visibleShift), from, to, mode, keep }), { undo: 'Dienst-Rotation' });
        if (res.ok) onClose();
      }}
      footer={<ModalActions onCancel={onClose} okLabel="Rotation erstellen" />}
    >
      <MultiPick label="Teams" items={avail.map((t) => ({ value: t.name, label: t.name, color: teamColor(t), small: t.memberIds.length }))} selected={teams} onChange={setTeams} allLabel="Alle meine Teams" emptyLabel="Team auswählen …" />
      <MultiPick
        label={<>Dienste im Wechsel <span className="muted">(in dieser Reihenfolge)</span></>}
        icon="clock"
        items={names.map((n) => {
          const x = data.shiftTypes.find((s) => s.name === n && avail.some((t) => t.name === s.team));
          return { value: n, label: n, color: shiftHexColor(x?.color), small: x ? `${tRange(x)}${shiftMulti(x) ? '' : ' · 1×/Tag'}` : '', hidden: !visibleShift(n) };
        })}
        selected={shifts}
        onChange={setShifts}
        allLabel="Alle Dienste"
        emptyLabel="Dienste auswählen …"
      />
      <RotationPeople
        title={<>Dienste je Person {favCount ? <span className="pill teal">{favCount} festgelegt</span> : <span className="muted">(optional)</span>}</>}
        note="Ist bei einer Person etwas markiert, bekommt sie nur diese Dienste. Ohne Markierung bekommt sie alle Dienste im Wechsel. Ein Dienst, den niemand bekommen darf, bleibt unbesetzt."
        collapsible
        teams={teams}
        render={(tn) => {
          const t = data.teams.find((x) => x.name === tn);
          if (!t) return null;
          const tShifts = data.shiftTypes.filter((s) => s.team === tn && shifts.includes(s.name));
          if (!tShifts.length) return <small className="muted">Keine Dienste für dieses Team ausgewählt.</small>;
          const f = favs[tn] || {};
          const people = rotationMembers(t, data.staff);
          // Hinweise: Einzeldienst (1×/Tag) von mehreren ausgewählt / Dienst, den niemand bekommen darf
          const sel = (p: { id: string }) => f[p.id] || [];
          const crowded = tShifts
            .filter((sh) => !shiftMulti(sh))
            .map((sh) => ({ sh, who: people.filter((p) => sel(p).includes(sh.name)).map((p) => p.name.split(' ')[0]) }))
            .filter((x) => x.who.length > 1);
          const nobody = people.length && people.every((p) => sel(p).length) ? tShifts.filter((sh) => !people.some((p) => sel(p).includes(sh.name))) : [];
          const and = (l: string[]) => l.join(', ').replace(/, ([^,]*)$/, ' und $1');
          const hint =
            crowded.length || nobody.length ? (
              <small key="hint" className="wp-note rot-fav-hint">
                <Icon name="alert" />
                <span>
                  {[
                    ...crowded.map((x) => `${x.sh.name} gibt es nur 1× pro Tag – ${and(x.who)} wechseln sich ab; wer nicht dran ist und nichts anderes ausgewählt hat, hat an dem Tag keinen Dienst`),
                    ...(nobody.length ? [`${and(nobody.map((sh) => sh.name))} hat niemand ausgewählt – ${nobody.length === 1 ? 'bleibt' : 'bleiben'} unbesetzt`] : []),
                  ].join('. ')}
                  .
                </span>
              </small>
            ) : null;
          return [hint, ...people.map((p) => (
            <div key={p.id} className="rot-fav-row">
              <span className="rot-fav-name">
                <Avatar name={p.name} size={20} />
                {p.name}
              </span>
              <span className="rot-fav-chips">
                {tShifts.map((sh) => {
                  const on = (f[p.id] || []).includes(sh.name);
                  return (
                    <button
                      key={sh.name}
                      type="button"
                      className={`rot-chip ${on ? 'on' : ''}`}
                      style={{ '--c': shiftHexColor(sh.color) } as CSSProperties}
                      aria-pressed={on}
                      title={`${sh.name} · ${tRange(sh)}`}
                      onClick={() => {
                        const cur = f[p.id] || [];
                        setFavs({ ...favs, [tn]: { ...f, [p.id]: on ? cur.filter((x) => x !== sh.name) : [...cur, sh.name] } });
                      }}
                    >
                      {on && <Icon name="check" />}
                      {sh.name}
                    </button>
                  );
                })}
              </span>
            </div>
          ))];
        }}
        dirty={teams.some(favChanged)}
        onSave={() => saveFav(teams.filter(favChanged))}
      />
      <Field label="Zeitraum">
        <DateRange from={from} to={to} onFrom={setFrom} onTo={setTo} />
      </Field>
      <ModeChoice mode={mode} setMode={setMode} />
      <KeepChoice keep={keep} setKeep={setKeep} />
      <details className="rot-help">
        <summary>
          <Icon name="alert" />
          So funktioniert die Rotation
        </summary>
        <p>
          Jedes Teammitglied bekommt an jedem Arbeitstag (Mo–Fr) einen Dienst. Ist bei „Dienste je Person“ etwas markiert, bekommt die Person nur diese Dienste. Die übrigen Dienste wechseln fair im Kreis: Ein Dienst, den pro Tag nur eine Person hat, kommt bei derselben Person erst wieder, wenn alle anderen im Team ihn hatten. Teamleiter werden nicht eingeteilt. Bei Urlaub, Gleittag,
          Sonderurlaub, Berufsschule oder „Abwesend“ bekommt die Person keinen Dienst, und die Dienste dieses Tages werden unter den Anwesenden neu verteilt. Feiertage werden ausgelassen. Tage, an denen jemand schon einen Dienst hat, bleiben unverändert.
        </p>
      </details>
    </Modal>
  );
}

/* Abschnitt im Rotations-Dialog: je ausgewähltem Team eine Liste von Personen (Wunschdienste bzw. Bereitschaft) */
function RotationPeople({
  title,
  note,
  teams,
  render,
  count,
  dirty,
  onSave,
  collapsible,
}: {
  title: ReactNode;
  note: string;
  teams: string[];
  render: (team: string) => ReactNode;
  count?: (team: string) => string;
  dirty: boolean;
  onSave: () => Promise<boolean>;
  collapsible?: boolean;
}) {
  const { data, teamColor } = useApp();
  const [open, setOpen] = useState(!collapsible);
  const [busy, setBusy] = useState(false);
  return (
    <section className={`rot-people ${open ? 'open' : ''}`}>
      <button type="button" className="rot-people-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name={collapsible ? 'clock' : 'users'} />
        <b>{title}</b>
        <Icon name="down" className="rot-people-chev" />
      </button>
      {open && (
        <div className="rot-people-body">
          <small className="muted">{note}</small>
          {teams.length ? (
            teams.map((tn) => {
              const t = data.teams.find((x) => x.name === tn);
              return (
                <div key={tn} className="rot-people-team">
                  <div className="rot-people-team-head">
                    <span className="dot" style={{ background: t ? teamColor(t) : undefined }} />
                    <b>{tn}</b>
                    {count && <small className="muted">{count(tn)}</small>}
                  </div>
                  <div className="rot-people-list">{render(tn)}</div>
                </div>
              );
            })
          ) : (
            <small className="muted">Bitte zuerst ein Team auswählen.</small>
          )}
          {dirty && (
            <div className="rot-people-save">
              <small className="muted">Wird beim Erstellen der Rotation automatisch gespeichert.</small>
              <button
                type="button"
                className="btn small"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  await onSave();
                  setBusy(false);
                }}
              >
                <Icon name="check" />
                Jetzt speichern
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export { fullDayAbsent };
