'use client';
/* Diensttausch: Anfrage-Dialog mit Kalender und Übersicht (offene Anfragen & Verlauf) */
import { useMemo, useState, type CSSProperties } from 'react';
import { useApp } from '../AppProvider';
import { Avatar, Field, Icon, InfoDialog, Modal, ModalActions } from '../ui';
import { addDays, day, isoDate } from '@/lib/dates';
import { assignmentColor, shiftCode, shiftHexColor, tRange } from '@/lib/entries';
import { canRequestSwap, swapColleagues, swapOpenFor, swapProblems, swapRange, swapSnap, swapsIncoming, swapsOutgoing, swapTeamsOf } from '@/lib/swaps';
import { decideSwap, requestSwap, withdrawSwap } from '@/server/actions/swaps';
import type { Entry, SwapRequest, SwapSnap } from '@/lib/types';

export function SwapRequestDialog({ entryId, onClose, onOpenCenter }: { entryId?: string; onClose: () => void; onOpenCenter: () => void }) {
  const { ctx, data, user, f, run, teamColor, toast } = useApp();
  const me = user.name;
  const today = isoDate(new Date());
  const myTeams = swapTeamsOf(ctx, me);
  const cols = swapColleagues(ctx);
  const pre = entryId ? data.entries.find((e) => e.id === entryId) : undefined;
  const duties = (name: string) => data.entries.filter((x) => x.kind === 'Dienstplan' && !x.isAbsence && x.employee === name);
  const startDate =
    pre?.date ||
    duties(me)
      .filter((x) => x.date >= today && myTeams.includes(x.team) && !swapOpenFor(data.swaps, x.id))
      .sort((a, b) => a.date.localeCompare(b.date))[0]?.date ||
    today;
  const first = cols.find((p) => duties(p.name).some((x) => x.date === startDate)) || cols[0];
  const [to, setTo] = useState(first?.name || '');
  const [dates, setDates] = useState<string[]>([startDate]);
  const [note, setNote] = useState('');
  const [month, setMonth] = useState(() => {
    const d = day(startDate);
    return new Date(d.getFullYear(), d.getMonth(), 1, 12);
  });
  const shared = (other: string) => myTeams.filter((t) => swapTeamsOf(ctx, other).includes(t));
  const mineOn = (date: string) => duties(me).filter((x) => x.date === date && shared(to).includes(x.team));
  const theirsOn = (date: string) => duties(to).filter((x) => x.date === date && shared(to).includes(x.team));
  /* Kurze Zeit für die kompakte Liste: 06:00–14:00 → 6–14, 06:00–14:12 → 6–14:12 */
  const shortT = (t?: string) => (t ? t.replace(/^0(\d)/, '$1').replace(/:00$/, '') : '');
  const shortRange = (x: Entry) => (x.start ? `${shortT(x.start)}–${shortT(x.end)}` : tRange(x));
  const theirsOnFor = (name: string, date: string) => duties(name).filter((x) => x.date === date && shared(name).includes(x.team));
  const give: Entry[] = dates.flatMap((d) => (d >= today ? mineOn(d) : []));
  const take: Entry[] = dates.flatMap((d) => (d >= today ? theirsOn(d) : []));

  const problems = useMemo(() => {
    const pr: string[] = [];
    if (!dates.length) pr.push('Bitte im Kalender mindestens einen Tag auswählen.');
    const none = dates.filter((d) => d >= today && !mineOn(d).length);
    if (none.length) pr.push(`Du hast am ${none.map((d) => f.fmtIsoDate(d)).join(', ')} keinen Dienst, den du tauschen kannst.`);
    if ([...give, ...take].some((x) => swapOpenFor(data.swaps, x.id))) pr.push('Für einen der Dienste läuft bereits eine Tauschanfrage.');
    return pr.length ? pr : swapProblems(ctx, give.map(swapSnap), take.map(swapSnap), me, to);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dates, to, data]);

  if (!canRequestSwap(ctx) || !cols.length) {
    return (
      <InfoDialog title="Diensttausch anfragen" onClose={onClose}>
        <div className="empty-note">{canRequestSwap(ctx) ? 'In deinen Teams gibt es niemanden, mit dem du tauschen kannst.' : 'Der Diensttausch ist für dich nicht verfügbar.'}</div>
      </InfoDialog>
    );
  }

  const y = month.getFullYear(),
    m = month.getMonth(),
    lead = (new Date(y, m, 1, 12).getDay() + 6) % 7,
    days = new Date(y, m + 1, 0).getDate();
  const maxDay = isoDate(addDays(new Date(), 180));
  const prefix = `${y}-${String(m + 1).padStart(2, '0')}`;
  const pendIn = swapsIncoming(ctx).length;
  return (
    <Modal
      title="Diensttausch anfragen"
      className="form-dialog swap-modal"
      icon="refresh"
      sub={
        <>
          In drei Schritten: Person wählen, Tage antippen, absenden.
          <button type="button" className="link-btn swap-center-link" onClick={onOpenCenter}>
            {pendIn ? `${pendIn} ${pendIn === 1 ? 'Anfrage wartet' : 'Anfragen warten'} auf dich` : 'Anfragen & Verlauf ansehen'}
          </button>
        </>
      }
      onClose={onClose}
      onSubmit={async () => {
        if (problems.length) return toast(problems[0]);
        const r = await run(requestSwap({ to, giveIds: give.map((x) => x.id), takeIds: take.map((x) => x.id), note }));
        if (r.ok) onClose();
      }}
      footer={<ModalActions onCancel={onClose} okLabel="Anfrage senden" disabled={problems.length > 0} />}
    >
      <div className="swap-req">
        <div className="swap-step">
          <span className="swap-step-h">
            <i>1</i>Mit wem möchtest du tauschen?
          </span>
          <div className="swap-people" role="radiogroup" aria-label="Kollegin oder Kollege">
            {cols.map((p) => {
              const on = p.name === to;
              const free = dates.length > 0 && dates.every((d) => !theirsOnFor(p.name, d).length);
              return (
                <button key={p.id} type="button" role="radio" aria-checked={on} className={`swap-person${on ? ' on' : ''}`} onClick={() => setTo(p.name)} title={`${p.name} · ${shared(p.name).join(', ')}`}>
                  <Avatar name={p.name} color={teamColor(data.teams.find((t) => t.memberIds.includes(p.id)))} size={36} />
                  <span>{p.name.split(' ')[0]}</span>
                  <small>{dates.length ? (free ? 'frei' : 'hat Dienst') : shared(p.name)[0] || ''}</small>
                  {on && (
                    <em className="swap-person-check" aria-hidden="true">
                      <Icon name="check" />
                    </em>
                  )}
                </button>
              );
            })}
          </div>
        </div>
        <div className="swap-cols">
          <Field label={<span className="swap-step-h"><i>2</i>Welche Tage? <small className="muted">Tage mit deinem Dienst antippen</small></span>}>
            <div className="scal">
              <div className="scal-head">
                <button type="button" className="icon-btn" aria-label="Voriger Monat" onClick={() => setMonth(new Date(y, m - 1, 1, 12))}>
                  <Icon name="chev" />
                </button>
                <b>{f.monthName(month)}</b>
                <button type="button" className="icon-btn scal-next" aria-label="Nächster Monat" onClick={() => setMonth(new Date(y, m + 1, 1, 12))}>
                  <Icon name="chev" />
                </button>
              </div>
              <div className="scal-grid">
                {['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((w) => (
                  <span className="scal-wd" key={w}>
                    {w}
                  </span>
                ))}
                {Array.from({ length: lead }, (_, i) => (
                  <span className="scal-blank" key={'b' + i} />
                ))}
                {Array.from({ length: days }, (_, i) => {
                  const iso = `${prefix}-${String(i + 1).padStart(2, '0')}`;
                  const mine = duties(me).find((x) => x.date === iso && myTeams.includes(x.team));
                  const sel = dates.includes(iso);
                  const busy = mine && swapOpenFor(data.swaps, mine.id);
                  const ok = !!mine && iso >= today && !busy && iso <= maxDay;
                  const theirs = duties(to).some((x) => x.date === iso);
                  return (
                    <button
                      key={iso}
                      type="button"
                      className={`scal-day ${sel ? 'on' : ''} ${ok ? 'has' : ''} ${iso === today ? 'today' : ''} ${busy ? 'busy' : ''}`}
                      disabled={!ok && !sel}
                      aria-pressed={sel}
                      title={`${f.fmtWithWeekday(day(iso))}${mine ? ` · ${mine.shift} ${tRange(mine)}` : ' · kein Dienst'}${busy ? ' · bereits angefragt' : ''}`}
                      onClick={() => {
                        if (sel) setDates(dates.filter((d) => d !== iso));
                        else if (dates.length >= 14) toast('Höchstens 14 Tage pro Anfrage.');
                        else setDates([...dates, iso].sort());
                      }}
                    >
                      <span className="scal-n">{i + 1}</span>
                      {mine && (
                        <span className="scal-shift" style={{ '--c': shiftHexColor(assignmentColor(mine, data.teams)) } as CSSProperties}>
                          {shiftCode(mine.shift)}
                        </span>
                      )}
                      {theirs && ok && <i className="scal-them" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
              <div className="scal-legend">
                <span>
                  <i className="scal-shift lg">FD</i>Dein Dienst
                </span>
                <span>
                  <i className="scal-them lg" />
                  {to.split(' ')[0]} hat Dienst
                </span>
                <span>
                  <i className="scal-sel lg" />
                  Ausgewählt
                </span>
              </div>
            </div>
          </Field>
          <Field label={<span className="swap-step-h swap-step-h2">Dein Tausch {dates.length ? <small className="muted">· {dates.length} {dates.length === 1 ? 'Tag' : 'Tage'}</small> : null}</span>} className="swap-right">
            <div className={`swap-dates swap-compact${dates.length > 4 ? ' is-two' : ''}`}>
              {dates.length ? (
                <>
                  <div className="swap-crow swap-chead" aria-hidden="true">
                    <span>Tag</span>
                    <span className="c-give">Du gibst ab</span>
                    <span />
                    <span className="c-take">Du übernimmst</span>
                    <span />
                  </div>
                  {dates.map((d) => {
                    const mm = d >= today ? mineOn(d) : [],
                      tt = d >= today ? theirsOn(d) : [];
                    const dayBusy = [...mm, ...tt].some((x) => swapOpenFor(data.swaps, x.id));
                    const one = (l: Entry[], none: string) =>
                      l.length ? (
                        l.map((x) => (
                          <span key={x.id} className="swap-mini" title={`${x.shift} ${tRange(x)}`}>
                            <i className="swap-code" style={{ '--c': shiftHexColor(assignmentColor(x, data.teams)) } as CSSProperties}>
                              {shiftCode(x.shift)}
                            </i>
                            <small>{shortRange(x)}</small>
                          </span>
                        ))
                      ) : (
                        <em>{none}</em>
                      );
                    return (
                      <div className={`swap-crow${dayBusy ? ' is-busy' : ''}`} key={d} title={dayBusy ? 'Für diesen Tag läuft bereits eine Anfrage' : undefined}>
                        <b className="c-date">
                          {dayBusy && <Icon name="alert" />}
                          {f.fmtShortWd(day(d))}
                        </b>
                        <span className="c-cell c-give">{one(mm, 'kein Dienst')}</span>
                        <span className="c-arrow" aria-hidden="true">
                          ⇄
                        </span>
                        <span className="c-cell c-take">{one(tt, 'frei')}</span>
                        <button type="button" className="swap-x" aria-label={`${f.fmtShortWd(day(d))} entfernen`} onClick={() => setDates(dates.filter((x) => x !== d))}>
                          ×
                        </button>
                      </div>
                    );
                  })}
                </>
              ) : (
                <div className="swap-empty">
                  <Icon name="cal" />
                  Tippe im Kalender auf einen Tag mit deinem Dienst – er erscheint dann hier.
                </div>
              )}
            </div>
          </Field>
        </div>
        <Field label={<span className="swap-step-h"><i>3</i>Nachricht <small className="muted">optional</small></span>}>
          <input maxLength={200} placeholder="z. B. Grund für den Tausch" autoComplete="off" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <div className={`wp-summary swap-sum-wide ${problems.length ? 'warn' : ''}`} aria-live="polite">
          {problems.length ? (
            <>
              <Icon name="alert" />
              <div>
                {problems.slice(0, 4).map((p) => (
                  <span className="block" key={p}>
                    {p}
                  </span>
                ))}
              </div>
            </>
          ) : (
            <>
              <span className="wp-sum-ic">
                <Icon name="refresh" />
              </span>
              <div>
                <b>{take.length ? `Tausch mit ${to}` : `${to} übernimmt deinen Dienst`}</b>
                <small>
                  Du gibst {give.length} {give.length === 1 ? 'Dienst' : 'Dienste'} ab{take.length ? ` und übernimmst ${take.length}` : ''}. Getauscht wird erst, wenn {to.split(' ')[0]} bestätigt.
                </small>
              </div>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}

export function SwapCenter({ focusId, onClose, onNew }: { focusId?: string; onClose: () => void; onNew: () => void }) {
  const { ctx, data, user, f, run, ask, teamColor } = useApp();
  const me = user.name;
  const focus = focusId ? data.swaps.find((x) => x.id === focusId) : undefined;
  const [tab, setTab] = useState<'open' | 'hist'>(focus && focus.status !== 'offen' ? 'hist' : 'open');
  const inc = swapsIncoming(ctx),
    out = swapsOutgoing(ctx);
  const hist = data.swaps.filter((x) => x.status !== 'offen' && (x.from === me || x.to === me)).sort((a, b) => (b.decidedAt || b.createdAt) - (a.decidedAt || a.createdAt));
  const first = (n: string) => n.split(' ')[0];
  /* Dienste einer Seite: Kürzel in Dienstfarbe, Name, Tag und Uhrzeit */
  const shifts = (list: SwapSnap[], none: string) =>
    list.length ? (
      list.map((x) => {
        const c = data.shiftTypes.find((st) => st.team === x.team && st.name === x.shift);
        return (
          <span key={x.id} className="swap-shift">
            <i className="swap-code" style={{ '--c': shiftHexColor(c?.color || 'blue') } as CSSProperties}>
              {shiftCode(x.shift)}
            </i>
            <b>{x.shift}</b>
            <small>
              {f.fmtShortWd(day(x.date))}
              {x.start ? ` · ${x.start}–${x.end}` : ''}
            </small>
          </span>
        );
      })
    ) : (
      <em>{none}</em>
    );
  const rows = (giveList: SwapSnap[], takeList: SwapSnap[], giveLbl: string, takeLbl: string, other: string) => (
    <div className="swap-rows">
      <div className="swap-row">
        <span className="swap-lbl">{giveLbl}</span>
        <span className="swap-give">{shifts(giveList, '—')}</span>
      </div>
      <div className="swap-row">
        <span className="swap-lbl">{takeLbl}</span>
        <span className="swap-take">{shifts(takeList, `Nichts – ${first(other)} gibt nur ab`)}</span>
      </div>
    </div>
  );
  const card = (sw: SwapRequest, mode: 'in' | 'out') => {
    const other = mode === 'in' ? sw.from : sw.to;
    const giveList = mode === 'in' ? sw.take : sw.give,
      takeList = mode === 'in' ? sw.give : sw.take;
    return (
      <article className={`swap-card ${sw.id === focusId ? 'is-focus' : ''}`} key={sw.id}>
        <header className="swap-card-head">
          <Avatar name={other} color={teamColor(sw.give[0]?.team)} size={34} />
          <div>
            <b>{mode === 'in' ? `${other} möchte mit dir tauschen` : `Deine Anfrage an ${other}`}</b>
            <small>Gesendet {f.fmtDateTime(sw.createdAt)}</small>
          </div>
          <span className={`swap-status ${mode === 'in' ? 's-open' : 's-wait'}`}>{mode === 'in' ? 'Wartet auf dich' : `Wartet auf ${first(other)}`}</span>
        </header>
        {rows(giveList, takeList, 'Du gibst ab', 'Du übernimmst', other)}
        {sw.note && (
          <p className="swap-note">
            <Icon name="chat" />
            {sw.note}
          </p>
        )}
        <div className="swap-actions">
          {mode === 'in' ? (
            <>
              <button type="button" className="btn" onClick={async () => (await ask('Anfrage wirklich ablehnen?', 'Ablehnen')) && run(decideSwap(sw.id, false))}>
                Ablehnen
              </button>
              <button type="button" className="btn primary" onClick={() => run(decideSwap(sw.id, true))}>
                <Icon name="check" />
                Annehmen &amp; tauschen
              </button>
            </>
          ) : (
            <button type="button" className="btn ghost" onClick={async () => (await ask('Anfrage zurückziehen?', 'Zurückziehen')) && run(withdrawSwap(sw.id))}>
              Anfrage zurückziehen
            </button>
          )}
        </div>
      </article>
    );
  };
  const STATUS: Record<string, string> = { angenommen: 'Getauscht', abgelehnt: 'Abgelehnt', zurückgezogen: 'Zurückgezogen', ungültig: 'Nicht mehr möglich' };
  const empty = (title: string, text: string, action?: boolean) => (
    <div className="swap-empty-state">
      <span className="swap-empty-ic">
        <Icon name="refresh" />
      </span>
      <b>{title}</b>
      <p>{text}</p>
      {action && canRequestSwap(ctx) && (
        <button type="button" className="btn primary" onClick={onNew}>
          <Icon name="plus" />
          Tausch anfragen
        </button>
      )}
    </div>
  );
  return (
    <InfoDialog title="Diensttausch" sub="Getauscht wird erst, wenn die andere Person zustimmt." onClose={onClose} className="swap-center">
      <div className="swap-toolbar">
        <div className="segmented swap-seg" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'open'} className={tab === 'open' ? 'active' : ''} onClick={() => setTab('open')}>
            Offen <span className="te-n">{inc.length + out.length}</span>
          </button>
          <button type="button" role="tab" aria-selected={tab === 'hist'} className={tab === 'hist' ? 'active' : ''} onClick={() => setTab('hist')}>
            Verlauf <span className="te-n">{hist.length}</span>
          </button>
        </div>
        {canRequestSwap(ctx) && (inc.length + out.length > 0 || tab === 'hist') && (
          <button type="button" className="btn primary small swap-new-btn" onClick={onNew}>
            <Icon name="plus" />
            Neue Anfrage
          </button>
        )}
      </div>
      {tab === 'hist' ? (
        hist.length ? (
          <div className="swap-hist">
            {hist.slice(0, 40).map((sw) => {
              const mineOut = sw.from === me,
                other = mineOut ? sw.to : sw.from;
              return (
                <details className={`swap-hrow ${sw.id === focusId ? 'is-focus' : ''}`} key={sw.id} open={sw.id === focusId}>
                  <summary>
                    <Avatar name={other} color={teamColor(sw.give[0]?.team)} size={30} />
                    <span className="swap-hmain">
                      <b>{mineOut ? `Du → ${other}` : `${other} → dich`}</b>
                      <small>
                        {sw.take.length ? `${sw.give.length} ⇄ ${sw.take.length} Dienste` : `${sw.give.length} ${sw.give.length === 1 ? 'Dienst' : 'Dienste'} übernommen`} · {swapRange([...sw.give, ...sw.take])}
                      </small>
                    </span>
                    <span className={`swap-status ${sw.status === 'angenommen' ? 's-ok' : 's-no'}`}>{STATUS[sw.status]}</span>
                  </summary>
                  <div className="swap-hdetail">
                    {rows(mineOut ? sw.give : sw.take, mineOut ? sw.take : sw.give, 'Du gabst ab', 'Du bekamst', other)}
                    {sw.note && (
                      <p className="swap-note">
                        <Icon name="chat" />
                        {sw.note}
                      </p>
                    )}
                  </div>
                </details>
              );
            })}
          </div>
        ) : (
          empty('Noch kein Verlauf', 'Angenommene, abgelehnte und zurückgezogene Tauschanfragen erscheinen hier.')
        )
      ) : inc.length + out.length === 0 ? (
        empty('Keine offenen Tauschanfragen', 'Wenn dich jemand um einen Tausch bittet, siehst du es hier – und kannst es direkt annehmen.', true)
      ) : (
        <>
          {inc.length > 0 && (
            <section className="swap-sec">
              <h3>
                Warten auf deine Antwort <span className="te-n">{inc.length}</span>
              </h3>
              {inc.map((x) => card(x, 'in'))}
            </section>
          )}
          {out.length > 0 && (
            <section className="swap-sec">
              <h3>
                Von dir gesendet <span className="te-n">{out.length}</span>
              </h3>
              {out.map((x) => card(x, 'out'))}
            </section>
          )}
        </>
      )}
    </InfoDialog>
  );
}
