'use client';
/* Rahmen der App: Seitenleiste, Kopfzeile, Benachrichtigungen, Mein Konto, Suche, Neuigkeiten */
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useApp } from '../AppProvider';
import { Avatar, FocusButton, Icon, Modal, PickerPop, Toggle, resizeImage, useClientDate, useOutside } from '../ui';
import { SwapCenter, SwapRequestDialog } from '../calendar/Swap';
import { MobileTables, PageTopButton } from './PageExtras';
import { PAGE_ROUTES, pageFromPath, roleLabel, visibleRole } from '@/lib/permissions';
import { currentUserTeamNames, pagesFor } from '@/lib/access';
import { day, isoDate, isoWeek } from '@/lib/dates';
import { CHANGELOG, APP_VERSION } from '@/lib/changelog';
import { deleteNotifications, markNotificationsRead, saveMyBirthday, updateMyAccount } from '@/server/actions/account';
import { forgetDevice, PwaClient } from '../PwaClient';
import { logout } from '@/server/actions/auth';
import { standbyTimeByName, tRange } from '@/lib/entries';
import { canDecideWorkplaceRequest } from '@/lib/officeLock';
import { decideWorkplaceRequest } from '@/server/actions/workplaceRequests';
import type { Page } from '@/lib/types';
import { Tour } from './Tour';
import { featureOn } from '@/lib/features';

const NAV: { page: Page; icon: string; group: 'work' | 'admin' }[] = [
  { page: 'Dashboard', icon: 'grid', group: 'work' },
  { page: 'Dienstplan', icon: 'cal', group: 'work' },
  { page: 'Bereitschaft', icon: 'moon', group: 'work' },
  { page: 'Jetzt erreichbar', icon: 'phone', group: 'work' },
  { page: 'Dienstzeiten', icon: 'clock', group: 'work' },
  { page: 'Kontakte', icon: 'users', group: 'work' },
  { page: 'Berichte / Export', icon: 'chart', group: 'work' },
  { page: 'Administration', icon: 'build', group: 'admin' },
  { page: 'Bereitschaft verwalten', icon: 'sliders', group: 'admin' },
  { page: 'Team Berechtigungen', icon: 'shield', group: 'admin' },
  { page: 'Audit Log', icon: 'history', group: 'admin' },
];

interface ShellApi {
  openSwapCenter: (focusId?: string) => void;
  openSwapRequest: (entryId?: string) => void;
  go: (page: Page, query?: Record<string, string>) => void;
}
const ShellContext = createContext<ShellApi | null>(null);
export const useShell = () => useContext(ShellContext)!;

export function AppShell({ children }: { children: ReactNode }) {
  const { ctx, prefs, setPrefs, f, user, toast } = useApp();
  const pathname = usePathname();
  const router = useRouter();
  const page = pageFromPath(pathname) || 'Dashboard';
  /* Aufklapp-Menüs (Filter, Regeln, Auswahlen) immer vollständig im sichtbaren Bereich halten */
  useEffect(() => {
    const SEL = '.dz-dd,.ad-rp';
    const fit = (el: HTMLElement) => {
      el.style.transform = '';
      el.style.left = '';
      el.style.right = '';
      const pad = 8;
      /* Grenzen: der Inhaltsbereich neben der Seitenleiste (nie über die Seitenleiste legen) */
      const main = document.querySelector<HTMLElement>('main.main');
      const mb = main ? main.getBoundingClientRect() : null;
      const minX = Math.max(pad, (mb?.left ?? 0) + pad);
      const maxX = Math.min(window.innerWidth - pad, (mb?.right ?? window.innerWidth) - pad);
      const fixed = getComputedStyle(el).position === 'fixed';
      let r = el.getBoundingClientRect();
      if (!fixed) {
        /* zuerst an die Seite des Knopfs mit mehr Platz anlehnen */
        if (r.left < minX) {
          el.style.left = '0';
          el.style.right = 'auto';
          r = el.getBoundingClientRect();
        } else if (r.right > maxX) {
          el.style.left = 'auto';
          el.style.right = '0';
          r = el.getBoundingClientRect();
        }
      }
      let dx = 0;
      if (r.right > maxX) dx = maxX - r.right;
      if (r.left + dx < minX) dx = minX - r.left;
      if (dx) el.style.transform = `translateX(${Math.round(dx)}px)`;
      /* zu hoch: scrollbarer Inhalt, damit die Knöpfe unten sichtbar bleiben */
      const body = el.querySelector<HTMLElement>('.ad-rp-body') || (el.classList.contains('dz-dd') ? el : null);
      if (body) {
        body.style.maxHeight = '';
        const r2 = el.getBoundingClientRect();
        const over = r2.bottom - (window.innerHeight - pad);
        if (over > 0) body.style.maxHeight = `${Math.max(180, body.getBoundingClientRect().height - over)}px`;
      }
      /* reicht der Platz unten trotzdem nicht: Seite so weit scrollen, dass alles sichtbar ist */
      const r3 = el.getBoundingClientRect();
      if (r3.bottom > window.innerHeight - pad) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    };
    const scan = (n: Node) => {
      if (!(n instanceof HTMLElement)) return;
      if (n.matches(SEL)) fit(n);
      n.querySelectorAll<HTMLElement>(SEL).forEach(fit);
    };
    const mo = new MutationObserver((list) => list.forEach((m) => m.addedNodes.forEach(scan)));
    mo.observe(document.body, { childList: true, subtree: true });
    const onResize = () => document.querySelectorAll<HTMLElement>(SEL).forEach(fit);
    window.addEventListener('resize', onResize);
    return () => {
      mo.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, []);
  /* „Zurück“ in den Einstellungen führt zur Seite, von der man gekommen ist */
  const [backTo, setBackTo] = useState<{ path: string; page: Page }>({ path: '/dashboard', page: 'Dashboard' });
  useEffect(() => {
    if (page !== 'Einstellungen') {
      const v = { path: pathname + (window.location.search || ''), page };
      setBackTo(v);
      try {
        sessionStorage.setItem('dp-back', JSON.stringify(v));
      } catch {}
    } else {
      try {
        const v = JSON.parse(sessionStorage.getItem('dp-back') || 'null');
        if (v?.path && v?.page) setBackTo(v);
      } catch {}
    }
  }, [page, pathname]);
  const allowed = pagesFor(ctx);
  const [openOn, setOpenOn] = useState<string | null>(null);
  const mobileOpen = openOn === pathname;
  /* Handy: Hintergrund nicht scrollbar, solange das Menü offen ist */
  useEffect(() => {
    if (!mobileOpen) return;
    const html = document.documentElement;
    html.classList.add('nav-locked');
    return () => html.classList.remove('nav-locked');
  }, [mobileOpen]);
  const setMobileOpen = (fn: (o: boolean) => boolean) => setOpenOn(fn(mobileOpen) ? pathname : null);
  const [collapsed, setCollapsed] = useState(() => prefs.sidebarCollapsed || (typeof window !== 'undefined' && window.innerWidth > 700 && window.innerWidth <= 1180));
  /* Seitenleiste ganz ausblenden (am PC); optional erscheint sie wieder, wenn die Maus den linken Rand erreicht */
  const [hidden, setHidden] = useState(prefs.sidebarHidden);
  const [peek, setPeek] = useState(false);
  const peekTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [focus, setFocus] = useState(false);
  const focusInit = useRef(false);
  const [search, setSearch] = useState(false);
  /* Einführungs-Tour: beim allerersten Öffnen automatisch, sonst über „Mein Konto → Einführung starten“ */
  const [tour, setTour] = useState(false);
  useEffect(() => {
    const start = () => setTour(true);
    window.addEventListener('dp-tour', start);
    let t: ReturnType<typeof setTimeout> | undefined;
    if (!prefs.tourDone && !prefs.seenVersion && featureOn(ctx.data.settings, 'tour')) t = setTimeout(() => !document.querySelector('.modal-backdrop') && setTour(true), 1200);
    return () => {
      window.removeEventListener('dp-tour', start);
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [whatsNew, setWhatsNew] = useState(false);
  const [swapCenter, setSwapCenter] = useState<{ focus?: string } | null>(null);
  const [swapReq, setSwapReq] = useState<{ entryId?: string } | null>(null);
  const now = useClientDate();

  /* Änderungen aus den Einstellungen übernehmen (nicht beim ersten Laden – dort gilt die Fensterbreite) */
  const prefsSeen = useRef(false);
  useEffect(() => {
    if (!prefsSeen.current) {
      prefsSeen.current = true;
      return;
    }
    setHidden(prefs.sidebarHidden);
    setCollapsed(prefs.sidebarCollapsed);
  }, [prefs.sidebarHidden, prefs.sidebarCollapsed]);
  const toggleHidden = useCallback(() => {
    setHidden((h) => {
      setPrefs({ sidebarHidden: !h });
      return !h;
    });
    setPeek(false);
    setTimeout(() => window.dispatchEvent(new Event('resize')), 260);
  }, [setPrefs]);

  /* Strg/⌘ B: Seitenleiste ein-/ausklappen – genau wie der kleine Pfeil (nicht Fokusmodus) */
  const toggleCollapsed = useCallback(() => {
    setCollapsed((c) => {
      setPrefs({ sidebarCollapsed: !c });
      return !c;
    });
    setTimeout(() => window.dispatchEvent(new Event('resize')), 260);
  }, [setPrefs]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.closest('input,textarea,select,[contenteditable]');
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearch(true);
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b' && !typing) {
        e.preventDefault();
        toggleCollapsed();
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && !typing && !document.querySelector('.modal-backdrop,.ctx-menu')) {
        /* Fokusmodus auf jeder Seite: F schaltet um, Esc beendet (außer der Kalender braucht Esc gerade selbst) */
        if (e.key === '?') {
          e.preventDefault();
          setKeys(true);
        } else if (e.key === 'f' || e.key === 'F') {
          e.preventDefault();
          window.dispatchEvent(new CustomEvent('dp-focus', { detail: !document.body.classList.contains('focus-mode') }));
        } else if (e.key === 'Escape' && !e.defaultPrevented && document.body.classList.contains('focus-mode') && !document.querySelector('.ca-selected,.is-selected')) {
          window.dispatchEvent(new CustomEvent('dp-focus', { detail: false }));
        }
      }
    };
    // am Fenster, damit Tastenkürzel des Kalenders (z. B. Esc zum Abwählen) vorher drankommen
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [toggleCollapsed]);
  useEffect(() => {
    document.body.classList.toggle('settings-mode', page === 'Einstellungen');
  }, [page]);
  /* Fokusmodus (wird vom Kalender über ein Ereignis ein- und ausgeschaltet) */
  useEffect(() => {
    const on = (e: Event) => {
      const v = !!(e as CustomEvent<boolean>).detail;
      document.body.classList.toggle('focus-mode', v); // sofort, damit der Kalender richtig einpasst
      setFocus(v);
      try {
        sessionStorage.setItem('dp-focus', v ? '1' : '0');
      } catch {}
      setTimeout(() => window.dispatchEvent(new Event('resize')), 60);
    };
    window.addEventListener('dp-focus', on);
    return () => window.removeEventListener('dp-focus', on);
  }, []);
  /* Beim Öffnen (auch nach Neuladen) gilt immer die Einstellung „Fokusmodus als Standard“.
     Beim Seitenwechsel bleibt der aktuelle Zustand erhalten (die Seitenleiste wird dabei nicht neu geladen). */
  useEffect(() => {
    if (focusInit.current) return;
    focusInit.current = true;
    if (prefs.focusDefault) window.dispatchEvent(new CustomEvent('dp-focus', { detail: true }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    document.body.classList.toggle('focus-mode', focus);
    return () => document.body.classList.remove('focus-mode');
  }, [focus]);
  useEffect(() => {
    /* Zeilen-/Spaltengröße ist fest auf „M“ (Normal) – keine Einstellung mehr */
    document.body.classList.remove('cal-size-xl', 'cal-size-large');
  }, []);

  const go = useCallback(
    (p: Page, query?: Record<string, string>) => {
      if (!allowed.includes(p)) {
        toast('Dieser Navigationspunkt ist für deine Benutzergruppe nicht freigegeben.');
        return;
      }
      const qs = query ? '?' + new URLSearchParams(query).toString() : '';
      router.push(PAGE_ROUTES[p] + qs);
    },
    [allowed, router, toast],
  );
  const api = useMemo<ShellApi>(() => ({ openSwapCenter: (focus) => setSwapCenter({ focus }), openSwapRequest: (entryId) => setSwapReq({ entryId }), go }), [go]);

  const show = (g: string) => NAV.some((n) => n.group === g && allowed.includes(n.page));
  const sbHidden = hidden || focus;
  const edge = sbHidden && (prefs.sidebarEdge || focus);
  const leave = () => {
    clearTimeout(peekTimer.current);
    peekTimer.current = setTimeout(() => setPeek(false), 350);
  };
  const enter = () => clearTimeout(peekTimer.current);
  const openWhatsNew = () => setWhatsNew(true);
  const [keys, setKeys] = useState(false);

  return (
    <ShellContext.Provider value={api}>
      <PwaClient />
      <a className="skip-link" href="#content">Zum Inhalt springen</a>
      <div className={`app-shell${sbHidden ? ' sb-hidden' : ''}${peek ? ' sb-peek' : ''}`}>
        {edge && !peek && <div className="sidebar-edge" aria-hidden="true" onMouseEnter={() => { enter(); setPeek(true); }} />}
        {/* Handy: abgedunkelter Hintergrund hinter dem Menü – Tippen schließt es */}
        {mobileOpen && <div className="mobile-nav-backdrop" aria-hidden="true" onClick={() => setMobileOpen(() => false)} />}
        <aside className={`sidebar ${collapsed && !peek ? 'collapsed' : ''} ${mobileOpen ? 'open' : ''}`} id="sidebar" onMouseEnter={enter} onMouseLeave={() => peek && leave()}>
          {/* Logo führt zum Dashboard – außer in den Einstellungen, dort gibt es den Zurück-Button */}
          {page === 'Einstellungen' ? (
            <div className="brand">
              <div className="brand-mark">
                <Icon name="logo" />
              </div>
              <div>
                <strong>
                  DienstPlan <span>Pro</span>
                </strong>
              </div>
            </div>
          ) : (
            <Link className="brand brand-link" href="/dashboard" title="Zum Dashboard" aria-label="DienstPlan Pro – zum Dashboard">
              <div className="brand-mark">
                <Icon name="logo" />
              </div>
              <div>
                <strong>
                  DienstPlan <span>Pro</span>
                </strong>
              </div>
            </Link>
          )}
          {!sbHidden && (
            <button
              className="sidebar-collapse"
              type="button"
              aria-label={collapsed ? 'Menü ausklappen' : 'Menü einklappen'}
              title={collapsed ? 'Menü ausklappen' : 'Menü einklappen'}
              onClick={() => {
                setCollapsed(!collapsed);
                setPrefs({ sidebarCollapsed: !collapsed });
              }}
            >
              <Icon name="chev" />
            </button>
          )}
          {show('work') && <div className="workspace-label">ARBEITSBEREICH</div>}
          <nav id="main-nav" aria-label="Hauptnavigation">
            {NAV.map((n, i) => (
              <span key={n.page} style={{ display: 'contents' }}>
                {n.group === 'admin' && NAV[i - 1].group !== 'admin' && show('admin') && <div className="workspace-label admin-label">VERWALTUNG</div>}
                {allowed.includes(n.page) && (
                  <Link href={PAGE_ROUTES[n.page]} className={`nav-item ${page === n.page ? 'active' : ''}`} title={n.page} aria-label={n.page} data-page={n.page}>
                    <Icon name={n.icon} />
                    <em>{n.page}</em>
                  </Link>
                )}
              </span>
            ))}
          </nav>
          {/* Werkzeuge: Suche, Benachrichtigungen, Hilfe, Darstellung, Neuigkeiten, Profil */}
          <div className="side-tools">
            <button type="button" className="nav-item side-tool" title="Suche (Strg K)" aria-label="Suche" onClick={() => setSearch(true)}>
              <Icon name="search" />
              <em>Suche</em>
              <kbd className="side-kbd">Strg K</kbd>
            </button>
            <Notifications place="side" />
            {allowed.includes('Hilfe') && (
              <Link href={PAGE_ROUTES['Hilfe']} className={`nav-item side-tool ${page === 'Hilfe' ? 'active' : ''}`} title="Hilfe" aria-label="Hilfe">
                <Icon name="help" />
                <em>Hilfe</em>
              </Link>
            )}
            <button type="button" className="nav-item side-tool" title="Neuigkeiten" aria-label="Neuigkeiten der aktuellen Version" onClick={openWhatsNew}>
              <span className="side-ic-wrap">
                <Icon name="news" />
                {prefs.seenVersion !== APP_VERSION && <span className="whatsnew-dot" />}
              </span>
              <em>Neuigkeiten</em>
            </button>
            <button
              type="button"
              className="nav-item side-tool"
              title="Hell/Dunkel umschalten"
              aria-label="Hell/Dunkel umschalten"
              onClick={() => setPrefs({ theme: document.body.classList.contains('dark-mode') ? 'light' : 'dark' })}
            >
              <Icon name={prefs.theme === 'dark' ? 'sun' : 'moon'} />
              <em>{prefs.theme === 'dark' ? 'Heller Modus' : 'Dunkler Modus'}</em>
            </button>
            <AccountMenu place="side" />
            {/* Handy: Suchleiste statt Lupe – dort, wo am PC das Profil steht (Profil + Benachrichtigungen sind oben rechts) */}
            <button
              type="button"
              className="side-search"
              onClick={() => {
                setMobileOpen(() => false);
                setSearch(true);
              }}
            >
              <Icon name="search" />
              <span>Suchen …</span>
            </button>
          </div>
          <div className="sidebar-bottom side-info">
            <span className="side-ver">Version {APP_VERSION}</span>
          </div>
        </aside>

        <main className="main">
          {/* Am PC: Suche, Benachrichtigungen, Hilfe, Neuigkeiten, Hell/Dunkel und Profil oben rechts */}
          <span className="top-tools">
            <FocusButton top />
            <button type="button" className="top-icon-btn" title="Suche (Strg K)" aria-label="Suche" onClick={() => setSearch(true)}>
              <Icon name="search" />
            </button>
            <Notifications place="top" />
            <UndoHistory />
            <button type="button" className="top-icon-btn" title="Tastenkürzel (?)" aria-label="Tastenkürzel anzeigen" onClick={() => setKeys(true)}>
              <Icon name="keyboard" />
            </button>
            {allowed.includes('Hilfe') && (
              <Link href={PAGE_ROUTES['Hilfe']} className={`top-icon-btn ${page === 'Hilfe' ? 'active' : ''}`} title="Hilfe" aria-label="Hilfe">
                <Icon name="help" />
              </Link>
            )}
            <button type="button" className="top-icon-btn" title="Neuigkeiten" aria-label="Neuigkeiten der aktuellen Version" onClick={openWhatsNew}>
              <Icon name="news" />
              {prefs.seenVersion !== APP_VERSION && <span className="whatsnew-dot" />}
            </button>
            <button
              type="button"
              className="top-icon-btn"
              title={prefs.theme === 'dark' ? 'Heller Modus' : 'Dunkler Modus'}
              aria-label="Hell/Dunkel umschalten"
              onClick={() => setPrefs({ theme: document.body.classList.contains('dark-mode') ? 'light' : 'dark' })}
            >
              <Icon name={prefs.theme === 'dark' ? 'sun' : 'moon'} />
            </button>
            <AccountMenu place="top" />
          </span>
          {keys && <ShortcutsDialog onClose={() => setKeys(false)} />}
          <header className="topbar" data-page={page}>
            <Link className="btn back-dashboard" href={backTo.path} aria-label={`Zurück ${BACK_LABEL[backTo.page] || 'zum ' + backTo.page}`}>
              <Icon name="chev" />
              <span className="bd-long">Zurück {BACK_LABEL[backTo.page] || 'zum ' + backTo.page}</span>
              <span className="bd-short">Zurück</span>
            </Link>
            <button className="mobile-menu" aria-label="Menü öffnen" aria-expanded={mobileOpen} onClick={() => setMobileOpen((o) => !o)}>
              <Icon name="menu" />
            </button>
            {/* Nur als Rückweg, wenn die Seitenleiste ausgeblendet ist und nicht am Rand erscheint */}
            {hidden && !focus && !prefs.sidebarEdge && (
              <button type="button" className="top-icon-btn sb-toggle" title="Seitenleiste einblenden" aria-label="Seitenleiste einblenden" onClick={toggleHidden}>
                <Icon name="sidebar" />
              </button>
            )}
            <div className="breadcrumbs">
              <b id="crumb">{page}</b>
            </div>
            <div className="top-actions">
              <span className="top-date" suppressHydrationWarning>
                {now ? `${f.fmtShortWd(now)} · KW ${isoWeek(now)}` : ''}
              </span>
              <span className="top-mobile-only">
                <Notifications place="top" />
                <AccountMenu place="top" />
              </span>

            </div>
          </header>
          <div className="content" id="content" tabIndex={-1}>
            {allowed.includes(page) ? (
              children
            ) : (
              <div className="page-heading">
                <div>
                  <h1>Zugriff nicht möglich</h1>
                  <p className="muted">Diese Seite ist für deine Rolle ({user.role}) nicht freigegeben.</p>
                </div>
              </div>
            )}
          </div>
        </main>
      </div>
      {/* Handy: untere Navigationsleiste – die wichtigsten Bereiche mit dem Daumen erreichbar, „Mehr“ öffnet das Menü */}
      {!focus && (
        <nav className="bottom-nav" aria-label="Schnellnavigation">
          {(['Dashboard', 'Dienstplan', 'Bereitschaft', 'Kontakte'] as Page[])
            .filter((p) => allowed.includes(p))
            .map((p) => {
              const n = NAV.find((x) => x.page === p)!;
              return (
                <Link key={p} href={PAGE_ROUTES[p]} data-page={p} className={`bn-item${page === p ? ' active' : ''}`} aria-current={page === p ? 'page' : undefined}>
                  <Icon name={n.icon} />
                  <span>{p === 'Dashboard' ? 'Start' : p}</span>
                </Link>
              );
            })}
          <button type="button" className={`bn-item${mobileOpen ? ' active' : ''}`} aria-label="Weitere Bereiche" aria-expanded={mobileOpen} onClick={() => setMobileOpen((o) => !o)}>
            <Icon name="menu" />
            <span>Mehr</span>
          </button>
        </nav>
      )}
      <PageTopButton page={page} isAdmin={user.role === 'Admin'} />
      <MobileTables page={page} />
      {search && <GlobalSearch onClose={() => setSearch(false)} />}
      {tour && (
        <Tour
          onClose={() => {
            setTour(false);
            if (!prefs.tourDone) setPrefs({ tourDone: true });
          }}
        />
      )}
      {whatsNew && (
        <WhatsNew
          onClose={() => {
            setWhatsNew(false);
            if (prefs.seenVersion !== APP_VERSION) setPrefs({ seenVersion: APP_VERSION });
          }}
        />
      )}
      {swapCenter && <SwapCenter focusId={swapCenter.focus} onClose={() => setSwapCenter(null)} onNew={() => { setSwapCenter(null); setSwapReq({}); }} />}
      {swapReq && <SwapRequestDialog entryId={swapReq.entryId} onClose={() => setSwapReq(null)} onOpenCenter={() => { setSwapReq(null); setSwapCenter({}); }} />}
    </ShellContext.Provider>
  );
}

/** Panel neben einem Auslöser in der Seitenleiste platzieren (fixiert, damit es nicht abgeschnitten wird) */
function useSidePanel(open: boolean, place: 'side' | 'top', trigger: React.RefObject<HTMLElement | null>) {
  const [pos, setPos] = useState<React.CSSProperties | undefined>(undefined);
  useLayoutEffect(() => {
    /* Handy: Panel über die ganze Breite (CSS), nicht neben der Seitenleiste */
    if (!open || place !== 'side' || !trigger.current || window.matchMedia('(max-width:700px)').matches) return setPos(undefined);
    const r = trigger.current.getBoundingClientRect();
    setPos({ position: 'fixed', left: r.right + 10, bottom: Math.max(10, window.innerHeight - r.bottom - 8), top: 'auto', right: 'auto' });
  }, [open, place, trigger]);
  return pos;
}

/* ---------------- Verlauf: Rückgängig / Wiederherstellen ---------------- */
function UndoHistory() {
  const { history, undo, redo, undoMany, busy, data } = useApp();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useOutside(open, ref, () => setOpen(false));
  const n = history.undo.length + history.redo.length;
  if (!n || !featureOn(data.settings, 'undoHistory')) return null;
  const ago = (t: number) => {
    const m = Math.round((Date.now() - t) / 60000);
    return m < 1 ? 'gerade eben' : m === 1 ? 'vor 1 Min.' : m < 60 ? `vor ${m} Min.` : new Date(t).toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' }) + ' Uhr';
  };
  return (
    <div className="notification-wrap place-top undo-wrap" ref={ref}>
      <button type="button" className="top-icon-btn" title="Verlauf: Rückgängig (Strg Z) / Wiederherstellen (Strg Y)" aria-label="Verlauf der Änderungen" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon name="undo" />
        {history.undo.length > 0 && <span className="undo-count">{history.undo.length}</span>}
      </button>
      {open && (
        <section className="notification-panel undo-panel" aria-label="Verlauf der Änderungen">
          <div className="notification-panel-head">
            <div>
              <b>Verlauf</b>
              <small>Deine letzten Änderungen in dieser Sitzung</small>
            </div>
            <div className="notification-head-actions">
              <button type="button" className="notification-read-all" disabled={busy || !history.undo.length} onClick={() => undo()} title="Strg Z">
                Rückgängig
              </button>
              <button type="button" className="notification-read-all" disabled={busy || !history.redo.length} onClick={() => redo()} title="Strg Y">
                Wiederherstellen
              </button>
            </div>
          </div>
          <ol className="undo-list">
            {history.redo
              .slice()
              .reverse()
              .map((h, i) => (
                <li key={'r' + i} className="is-undone">
                  <span className="undo-dot" aria-hidden="true" />
                  <span>
                    <b>{h.label}</b>
                    <small>zurückgenommen · {ago(h.at)}</small>
                  </span>
                </li>
              ))}
            {history.undo.map((h, i) => (
              <li key={'u' + i}>
                <span className="undo-dot" aria-hidden="true" />
                <span>
                  <b>{h.label}</b>
                  <small>{ago(h.at)}</small>
                </span>
                <button type="button" className="btn ghost small" disabled={busy} onClick={() => undoMany(i + 1)} title={i === 0 ? 'Diesen Schritt zurücknehmen' : `Diesen und ${i} neuere Schritte zurücknehmen`}>
                  <Icon name="undo" />
                  {i === 0 ? 'Rückgängig' : `Bis hier (${i + 1})`}
                </button>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}

/* ---------------- Benachrichtigungen ---------------- */
function Notifications({ place }: { place: 'side' | 'top' }) {
  const { data, user, f, run, ask } = useApp();
  const shell = useShell();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const trig = useRef<HTMLButtonElement>(null);
  useOutside(open, ref, () => setOpen(false));
  const pos = useSidePanel(open, place, trig);
  const items = data.notifications;
  const unread = items.filter((n) => !n.read).length;
  const openItem = (id: string) => {
    const n = items.find((x) => x.id === id);
    if (!n) return;
    if (!n.read) void markNotificationsRead([n.id]);
    setOpen(false);
    if (n.swapId) return shell.openSwapCenter(n.swapId);
    const page = n.targetPage === 'Bereitschaft' ? '/bereitschaft' : '/dienstplan';
    router.push(page + (n.targetDate ? `?date=${n.targetDate}` : ''));
  };
  return (
    <div className={`notification-wrap place-${place}`} ref={ref}>
      <button ref={trig} className={place === 'side' ? 'nav-item side-tool notification-trigger-side' : 'notification-trigger'} type="button" title="Benachrichtigungen" aria-label="Benachrichtigungen öffnen" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="side-ic-wrap">
          <Icon name="bell" />
          {unread > 0 && <span className="notification-count">{unread > 99 ? '99+' : unread}</span>}
        </span>
        {place === 'side' && <em>Benachrichtigungen</em>}
      </button>
      {open && (
        <section className={`notification-panel ${place === 'side' ? 'panel-side' : ''}`} style={pos} aria-label="Benachrichtigungen">
          <div className="notification-panel-head">
            <div>
              <b>Benachrichtigungen</b>
              <small>{unread ? `${unread} ungelesen` : 'Keine ungelesenen Meldungen'}</small>
            </div>
            <div className="notification-head-actions">
              <button type="button" className="notification-read-all" disabled={!unread} onClick={() => run(markNotificationsRead(), { silent: true })}>
                Alle gelesen
              </button>
              <button
                type="button"
                className="notification-read-all notification-delete-all"
                disabled={!items.length}
                onClick={async () => {
                  if (await ask(`Alle ${items.length} Benachrichtigungen löschen?`, 'Löschen')) await run(deleteNotifications());
                }}
              >
                Alle löschen
              </button>
            </div>
          </div>
          <div className="notification-list">
            {items.length ? (
              items.map((n) => {
                const target = n.targetPage === 'Bereitschaft' ? 'Bereitschaft' : 'Dienstplan';
                return (
                  <article key={n.id} className={`notification-item ${n.read ? 'is-read' : 'is-unread'}`} role="button" tabIndex={0} onClick={() => openItem(n.id)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && openItem(n.id)}>
                    <span className="notification-dot" aria-hidden="true" />
                    <div className="notification-copy">
                      <b>{n.title}</b>
                      <p>{n.message}</p>
                      <small>
                        {f.fmtDateTime(n.createdAt)} · {n.swapId ? 'Diensttausch öffnen' : 'Zum Eintrag in ' + target}
                      </small>
                      {(() => {
                        /* Bürotag-Sperre: Teamleiter/Stellvertretung bestätigen direkt hier */
                        const r = n.requestId ? data.workplaceRequests.find((x) => x.id === n.requestId) : undefined;
                        if (!r || !canDecideWorkplaceRequest(data, user.id, r)) return null;
                        return (
                          <span className="notification-decide" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                            <button type="button" className="btn small danger-text" onClick={async () => (await ask(`Anfrage von ${r.employee} ablehnen? Der Bürotag bleibt bestehen.`, 'Ablehnen')) && run(decideWorkplaceRequest(r.id, false))}>
                              Ablehnen
                            </button>
                            <button type="button" className="btn small primary" onClick={() => run(decideWorkplaceRequest(r.id, true))}>
                              <Icon name="check" />
                              Bestätigen
                            </button>
                          </span>
                        );
                      })()}
                    </div>
                    <span className="notification-actions">
                      {!n.read && (
                        <button type="button" className="notification-mark-read" aria-label="Als gelesen markieren" title="Als gelesen markieren" onClick={(e) => { e.stopPropagation(); void run(markNotificationsRead([n.id]), { silent: true }); }}>
                          ✓
                        </button>
                      )}
                      <button type="button" className="notification-delete" aria-label="Benachrichtigung löschen" title="Benachrichtigung löschen" onClick={(e) => { e.stopPropagation(); void run(deleteNotifications([n.id])); }}>
                        <Icon name="trash" />
                      </button>
                    </span>
                  </article>
                );
              })
            ) : (
              <div className="notification-empty">Du hast noch keine Benachrichtigungen.</div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

/* ---------------- Mein Konto ---------------- */
function AccountMenu({ place }: { place: 'side' | 'top' }) {
  const { data, user, ctx, prefs, setPrefs, run, teamColor, toast } = useApp();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'konto' | 'notify'>('konto');
  const ref = useRef<HTMLDivElement>(null);
  const trig = useRef<HTMLButtonElement>(null);
  useOutside(open, ref, () => setOpen(false));
  const pos = useSidePanel(open, place, trig);
  const me = data.staff.find((p) => p.id === user.id);
  const teamsTxt = currentUserTeamNames(ctx).join(', ') || 'Ohne Team';
  const np = prefs.notify;
  return (
    <div className={`account-wrap place-${place}`} ref={ref}>
      {place === 'side' ? (
        <button ref={trig} type="button" className="side-profile" aria-label="Mein Konto" aria-haspopup="dialog" aria-expanded={open} title="Mein Konto" onClick={() => setOpen((o) => !o)}>
          <span className="top-avatar">{me?.photo ? <img src={me.photo} alt="" /> : me?.initials}</span>
          <span className="side-profile-copy">
            <b>{me?.name}</b>
            <small>{roleLabel(visibleRole(user.role, user.role))}</small>
          </span>
          <Icon name="gear" className="side-profile-gear" />
        </button>
      ) : (
        <button ref={trig} type="button" className="top-avatar" aria-label="Mein Konto" aria-haspopup="dialog" aria-expanded={open} title="Mein Konto" onClick={() => setOpen((o) => !o)}>
          {me?.photo ? <img src={me.photo} alt="" /> : me?.initials}
        </button>
      )}
      {open && me && (
        <section className={`account-panel ${place === 'side' ? 'panel-side' : ''}`} style={pos} aria-label="Mein Konto">
          <div className="acc-head">
            <div className="acc-photo">
              <Avatar name={me.name} color={teamColor(currentUserTeamNames(ctx)[0])} size={64} />
              <label className="acc-photo-btn" title="Profilbild ändern" aria-label="Profilbild ändern">
                <Icon name="upload" />
                <input
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    if (!file.type.startsWith('image/')) return toast('Bitte eine Bilddatei wählen.');
                    try {
                      await run(updateMyAccount({ photo: await resizeImage(file) }));
                    } catch {
                      toast('Das Bild konnte nicht gelesen werden.');
                    }
                  }}
                />
              </label>
            </div>
            <div className="acc-id">
              <b>{me.name}</b>
              <small>
                {roleLabel(visibleRole(user.role, user.role))} · {teamsTxt}
              </small>
              {me.photo && (
                <button type="button" className="link-btn" onClick={() => run(updateMyAccount({ photo: null }))}>
                  Profilbild entfernen
                </button>
              )}
            </div>
            <button type="button" className="icon-btn acc-close" aria-label="Schließen" onClick={() => setOpen(false)}>
              ×
            </button>
          </div>
          <div className="segmented acc-tabs" role="tablist">
            <button type="button" role="tab" className={tab === 'konto' ? 'active' : ''} onClick={() => setTab('konto')}>
              <Icon name="users" />
              Konto
            </button>
            <button type="button" role="tab" className={tab === 'notify' ? 'active' : ''} onClick={() => setTab('notify')}>
              <Icon name="bell" />
              Benachrichtigungen
            </button>
          </div>
          <div className="acc-body">
            {tab === 'konto' ? (
              <>
                {featureOn(data.settings, 'birthdays') && <BirthdayField value={me.birthday || ''} onSave={(v) => run(saveMyBirthday(v))} />}
                <AccountForm email={me.email} phone={me.phone} teamsPhone={me.teamsPhone} onSave={(v) => run(updateMyAccount(v))} />
              </>
            ) : (
              <>
                {(
                  [
                    ['own', 'Neue Einteilungen für mich', 'Dienste und Bereitschaften, die für dich angelegt werden'],
                    ['team', 'Neue Dienste in meinen Teams', 'Nur für Teamleiter und Stellvertretungen'],
                    ['absence', 'Abwesenheiten in meinen Teams', 'Urlaub, Arztbesuch, Berufsschule …'],
                  ] as const
                ).map(([k, t, s]) => (
                  <div className="setting-row" key={k}>
                    <div>
                      <b>{t}</b>
                      <small>{s}</small>
                    </div>
                    <Toggle
                      on={np[k]}
                      label={t}
                      onChange={(v) => {
                        setPrefs({ notify: { ...np, [k]: v } });
                        toast('Einstellungen gespeichert.');
                      }}
                    />
                  </div>
                ))}
              </>
            )}
          </div>
          <div className="acc-foot">
            <Link className="btn ghost" href="/einstellungen" onClick={() => setOpen(false)}>
              <Icon name="gear" />
              Einstellungen
            </Link>
            {featureOn(data.settings, 'tour') && (
              <button
                type="button"
                className="btn ghost"
                onClick={() => {
                  setOpen(false);
                  window.dispatchEvent(new Event('dp-tour'));
                }}
              >
                <Icon name="spark" />
                Einführung
              </button>
            )}
            <button type="button" className="btn" onClick={async () => {
                await forgetDevice();
                void logout();
              }}>
              <Icon name="refresh" />
              Abmelden
            </button>
          </div>
        </section>
      )}
    </div>
  );
}

function AccountForm(props: { email: string; phone: string; teamsPhone: string; onSave: (v: { email: string; phone: string; teamsPhone: string }) => void }) {
  const [form, setForm] = useState({ email: props.email, phone: props.phone, teamsPhone: props.teamsPhone });
  return (
    <>
      <label className="field">
        E-Mail
        <input type="email" value={form.email} autoComplete="email" onChange={(e) => setForm({ ...form, email: e.target.value })} />
      </label>
      <label className="field">
        Bereitschaftsnummer
        <input type="text" inputMode="tel" value={form.phone} autoComplete="tel" onChange={(e) => setForm({ ...form, phone: e.target.value })} />
      </label>
      <label className="field">
        Teams-Telefonnummer
        <input type="text" inputMode="tel" value={form.teamsPhone} placeholder="+43 …" onChange={(e) => setForm({ ...form, teamsPhone: e.target.value })} />
      </label>
      <button className="btn primary acc-save" onClick={() => props.onSave(form)}>
        Kontaktdaten speichern
      </button>
    </>
  );
}

/* ---------------- Geburtstag (Tag + Monat, ohne Jahr) ---------------- */
const BD_MONTHS = ['Jänner', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const BD_MAX = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const BD_SHORT = ['Jän', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
function BirthdayField({ value, onSave }: { value: string; onSave: (v: { day: number; month: number } | null) => void }) {
  const [m0, d0] = /^\d\d-\d\d$/.test(value) ? value.split('-').map(Number) : [0, 0];
  const [month, setMonth] = useState(m0);
  const [dayN, setDayN] = useState(d0);
  const [open, setOpen] = useState<'' | 'day' | 'month'>('');
  const dayBtn = useRef<HTMLButtonElement>(null);
  const monBtn = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(''), []);
  const save = (d: number, m: number) => {
    if (d && m) onSave({ day: d, month: m });
    else if (!d && !m && value) onSave(null);
  };
  const maxDay = month ? BD_MAX[month - 1] : 31;
  return (
    <div className="field acc-birthday">
      <span>
        Geburtstag <span className="muted">(freiwillig)</span>
      </span>
      <div className="acc-bd-row">
        <button ref={dayBtn} type="button" className={`dpk-btn acc-bd-btn${open === 'day' ? ' open' : ''}`} aria-haspopup="dialog" aria-label="Tag auswählen" onClick={() => setOpen(open === 'day' ? '' : 'day')}>
          <span className={dayN ? '' : 'ph'}>{dayN ? `${dayN}.` : 'Tag'}</span>
        </button>
        <button ref={monBtn} type="button" className={`dpk-btn acc-bd-btn${open === 'month' ? ' open' : ''}`} aria-haspopup="dialog" aria-label="Monat auswählen" onClick={() => setOpen(open === 'month' ? '' : 'month')}>
          <span className={month ? '' : 'ph'}>{month ? BD_MONTHS[month - 1] : 'Monat'}</span>
        </button>
        {(dayN || month) > 0 && (
          <button
            type="button"
            className="dpk-link acc-bd-clear danger-text"
            onClick={() => {
              setDayN(0);
              setMonth(0);
              save(0, 0);
            }}
          >
            Entfernen
          </button>
        )}
      </div>
      {open === 'day' && (
        <PickerPop anchor={dayBtn.current} onClose={close} ariaLabel="Tag auswählen" title={<b>Tag</b>} className="acc-bd-pop">
          <div className="acc-bd-days">
            {Array.from({ length: maxDay }, (_, i) => i + 1).map((d) => (
              <button
                key={d}
                type="button"
                className={`dpk-day${d === dayN ? ' on' : ''}`}
                aria-pressed={d === dayN}
                onClick={() => {
                  setDayN(d);
                  close();
                  save(d, month);
                  if (!month) setTimeout(() => setOpen('month'), 0);
                }}
              >
                <span>{d}</span>
              </button>
            ))}
          </div>
        </PickerPop>
      )}
      {open === 'month' && (
        <PickerPop anchor={monBtn.current} onClose={close} ariaLabel="Monat auswählen" title={<b>Monat</b>} className="dpk-months">
          <div className="dpk-mgrid">
            {BD_MONTHS.map((n, i) => (
              <button
                key={n}
                type="button"
                className={`dpk-mon${i + 1 === month ? ' on' : ''}`}
                aria-label={n}
                onClick={() => {
                  const m = i + 1;
                  const d = dayN > BD_MAX[i] ? BD_MAX[i] : dayN;
                  setMonth(m);
                  setDayN(d);
                  close();
                  save(d, m);
                  if (!d) setTimeout(() => setOpen('day'), 0);
                }}
              >
                {BD_SHORT[i]}
              </button>
            ))}
          </div>
        </PickerPop>
      )}
    </div>
  );
}

/* ---------------- Globale Suche (Strg K) ---------------- */
/* Einstellungen als Suchtreffer (Sprung direkt in den richtigen Bereich) */
const SETTINGS_HITS: [string, string, string, string, boolean][] = [
  ['set-cal', 'Kalender', 'Ansichten, Wochenende, Monatsansicht', 'cal', false],
  ['set-abo', 'Kalender-Abo', 'Dienste in Outlook, iPhone oder Google Kalender', 'refresh', false],
  ['set-look', 'Darstellung', 'Hell/Dunkel, Farbe, Schriftgröße, Fokus', 'sun', false],
  ['set-lang', 'Sprache & Datum', 'Sprache, Datumsformat', 'grid', false],
  ['set-notify', 'Benachrichtigungen', 'E-Mail, Teams, Erinnerung vor Bereitschaft', 'bell', false],
  ['set-app', 'App & Push', 'App installieren, Push-Benachrichtigungen', 'phone', false],
  ['set-m365', 'Microsoft 365', 'Anmeldung, Teams, Azure-Sync', 'build', true],
  ['set-banner', 'Dashboard-Banner', 'Hinweise oben im Dashboard', 'star', true],
  ['set-feat', 'Funktionen', 'Buttons im Dienstplan', 'spark', true],
  ['set-digest', 'Teams-Wochenplan', 'Bereitschaften montags in einen Teams-Kanal posten', 'chat', true],
  ['set-data', 'Daten & Sicherung', 'Automatische Sicherung, Backup herunterladen, Archiv', 'download', true],
];
const norm = (x: string) => x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

function GlobalSearch({ onClose }: { onClose: () => void }) {
  const { data, ctx, user, setCal, f } = useApp();
  const shell = useShell();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const allowed = pagesFor(ctx);
  const items = useMemo(() => {
    const s = q.trim().toLowerCase();
    const out: { group: string; label: string; sub: string; ic: string; run: () => void }[] = [];
    allowed.forEach((p) => {
      if (!s || p.toLowerCase().includes(s)) out.push({ group: 'Seiten', label: p, sub: 'Seite öffnen', ic: 'grid', run: () => shell.go(p) });
    });
    if (s) {
      data.staff
        .filter((p) => p.name.toLowerCase().includes(s) || p.email.toLowerCase().includes(s))
        .slice(0, 8)
        .forEach((p) => {
          const t = data.teams.find((t) => t.memberIds.includes(p.id));
          out.push({
            group: 'Mitarbeiter',
            label: p.name,
            sub: `${roleLabel(visibleRole(p.role, user.role))} · ${t?.name || 'Ohne Team'}${p.phone ? ' · ' + p.phone : ''}`,
            ic: 'users',
            run: () => {
              if (allowed.includes('Dienstplan')) {
                setCal('Dienstplan', { teams: t ? [t.name] : [], member: p.name });
                shell.go('Dienstplan');
              } else shell.go('Kontakte');
            },
          });
        });
      data.teams
        .filter((t) => t.name.toLowerCase().includes(s))
        .forEach((t) =>
          out.push({
            group: 'Teams',
            label: t.name,
            sub: `${t.memberIds.length} Mitarbeiter · im Dienstplan anzeigen`,
            ic: 'build',
            run: () => {
              setCal('Dienstplan', { teams: [t.name], member: 'Alle Mitarbeiter' });
              shell.go(allowed.includes('Dienstplan') ? 'Dienstplan' : 'Kontakte');
            },
          }),
        );
      data.shiftTypes
        .filter((x) => x.name.toLowerCase().includes(s))
        .slice(0, 6)
        .forEach((x) => out.push({ group: 'Dienstzeiten', label: `${x.name} (${tRange(x)})`, sub: x.team, ic: 'clock', run: () => shell.go(allowed.includes('Dienstzeiten') ? 'Dienstzeiten' : 'Dienstplan') }));
      /* Dienste & Bereitschaften: nach Person, Dienst, Service oder Datum (z. B. „24.12“) – kommende zuerst */
      if (s.length >= 2) {
        const today = isoDate(new Date());
        const dm = s.match(/^(\d{1,2})\.(\d{1,2})\.?(\d{2,4})?$/);
        const dateQ = dm ? `-${dm[2].padStart(2, '0')}-${dm[1].padStart(2, '0')}` : '';
        const ns = norm(s);
        const hits = data.entries
          .filter((a) => (a.kind === 'Dienstplan' || a.kind === 'Bereitschaft') && !a.isAbsence)
          .filter((a) => (a.kind === 'Bereitschaft' ? allowed.includes('Bereitschaft') : allowed.includes('Dienstplan')))
          .map((a) => ({ a, svc: a.kind === 'Bereitschaft' ? standbyTimeByName(data.standbyTimes, data.teams, a.shift, a.team)?.service || '' : '' }))
          .filter(({ a, svc }) => (dateQ ? a.date.endsWith(dateQ) : norm(`${a.employee} ${a.shift} ${svc}`).includes(ns)))
          .sort((x, y) => (x.a.date >= today) === (y.a.date >= today) ? (x.a.date >= today ? x.a.date.localeCompare(y.a.date) : y.a.date.localeCompare(x.a.date)) : x.a.date >= today ? -1 : 1)
          .slice(0, 8);
        hits.forEach(({ a, svc }) => {
          const sb = a.kind === 'Bereitschaft';
          out.push({
            group: 'Dienste & Bereitschaften',
            label: `${a.employee} · ${a.shift}`,
            sub: `${sb ? 'Bereitschaft' : 'Dienst'} · ${f.fmtWithWeekday(day(a.date))}${a.start && a.end ? ' · ' + tRange(a) : ''} · ${a.team}${svc ? ' · Service: ' + svc : ''}`,
            ic: sb ? 'moon' : 'cal',
            run: () => {
              const area = sb ? 'Bereitschaft' : 'Dienstplan';
              setCal(area, { date: a.date, mobileDate: a.date, view: 'Woche' });
              shell.go(area);
            },
          });
        });
      }
    }
    /* Einstellungen */
    SETTINGS_HITS.filter(([, l, sub, , adm]) => (!adm || user.role === 'Admin') && s && norm(`${l} ${sub}`).includes(norm(s))).forEach(([id, l, sub, ic]) =>
      out.push({ group: 'Einstellungen', label: l, sub, ic, run: () => window.location.assign(`/einstellungen#${id}`) }),
    );
    return out.slice(0, 30);
  }, [q, allowed, data, user.role, shell, setCal, f]);
  const choose = (i: number) => {
    const it = items[i];
    if (!it) return;
    onClose();
    it.run();
  };
  let last = '';
  return (
    <div className="modal-backdrop search-layer" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="search-box" role="dialog" aria-modal="true" aria-label="Suche">
        <label className="search-input">
          <Icon name="search" />
          <input
            type="search"
            autoFocus
            placeholder="Person, Team, Dienst, Datum (z. B. 24.12.) oder Einstellung …"
            autoComplete="off"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setSel(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSel((s) => (s + 1) % Math.max(1, items.length));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSel((s) => (s - 1 + items.length) % Math.max(1, items.length));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                choose(sel);
              }
            }}
          />
          <kbd>Esc</kbd>
        </label>
        <div className="search-results">
          {items.length ? (
            items.map((it, i) => {
              const head = it.group !== last;
              last = it.group;
              return (
                <span key={it.group + it.label + i} style={{ display: 'contents' }}>
                  {head && <div className="search-group">{it.group}</div>}
                  <button type="button" className={`search-item ${i === sel ? 'active' : ''}`} onClick={() => choose(i)}>
                    <Icon name={it.ic} />
                    <span>
                      <b>{it.label}</b>
                      <small>{it.sub}</small>
                    </span>
                  </button>
                </span>
              );
            })
          ) : (
            <div className="empty-note search-empty">
              <b>Keine Treffer für „{q}“</b>
              <small>Suche nach einem Namen, einem Team, einem Dienst, einem Service, einem Datum wie „24.12.“ oder einer Einstellung.</small>
            </div>
          )}
        </div>
        <div className="search-foot">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> auswählen
          </span>
          <span>
            <kbd>Enter</kbd> öffnen
          </span>
        </div>
      </div>
    </div>
  );
}

/* ---------------- Neuigkeiten ---------------- */
const WN_IC: Record<string, string> = { Kalender: 'cal', Bereitschaft: 'moon', Kontakte: 'users', Dashboard: 'grid', Anmeldung: 'lock', Oberfläche: 'sliders', Einstellungen: 'gear', Notizen: 'chat', Team: 'users' };
function WhatsNew({ onClose }: { onClose: () => void }) {
  const { prefs } = useApp();
  const [filter, setFilter] = useState<'all' | 'neu' | 'verbessert'>('all');
  /* Unten links: frühere Versionen auswählen */
  const [sel, setSel] = useState(0);
  const cur = CHANGELOG[sel] || CHANGELOG[0];
  /* Eigene Versionsauswahl (statt Browser-Dropdown) */
  const verBtn = useRef<HTMLButtonElement>(null);
  const [verPos, setVerPos] = useState<{ top: number; left: number } | null>(null);
  const openVer = () => {
    const r = verBtn.current?.getBoundingClientRect();
    if (!r) return;
    const w = Math.min(380, window.innerWidth - 16);
    setVerPos({ top: r.bottom + 8, left: Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) });
  };
  const pickVer = (i: number) => {
    setSel(i);
    setFilter('all');
    setVerPos(null);
    (verBtn.current?.closest('.wn-modal')?.querySelector('.wn-body') as HTMLElement | null)?.scrollTo({ top: 0, behavior: 'smooth' });
  };
  useEffect(() => {
    if (!verPos) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setVerPos(null);
      }
    };
    const close = () => setVerPos(null);
    document.addEventListener('keydown', key, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('keydown', key, true);
      window.removeEventListener('resize', close);
    };
  }, [verPos]);
  const cnt = (r: (typeof CHANGELOG)[0], t: string) => r.items.filter((x) => x[0] === t).length;
  const item = (x: (typeof cur.items)[0], i: number) =>
    filter !== 'all' && x[0] !== filter ? null : (
      <li className="wn-item" key={i}>
        <span className={`wn-ic wn-${x[0]}`}>
          <Icon name={WN_IC[x[1]] || 'spark'} />
        </span>
        <div className="wn-item-main">
          <div className="wn-item-top">
            <b>{x[2]}</b>
            <span className={`wn-tag wn-${x[0]}`}>{x[0] === 'neu' ? 'Neu' : 'Verbessert'}</span>
          </div>
          <p>{x[3]}</p>
          <small>{x[1]}</small>
        </div>
      </li>
    );
  return (
    <div className="modal-backdrop app-dialog" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal form-dialog wp-modal wn-modal" role="dialog" aria-modal="true" aria-label="Neuigkeiten">
        <div className="wp-head">
          <span className="wp-head-icon">
            <Icon name="news" />
          </span>
          <div>
            <h2>Neuigkeiten</h2>
          </div>
          <button type="button" className="icon-btn" aria-label="Schließen" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="wp-form">
          <div className="wn-body">
            <div className="wn-hero">
              <div className="wn-hero-top">
                <span className="wn-hero-badge">{sel > 0 ? 'Frühere Version' : prefs.seenVersion === APP_VERSION ? 'Aktuelle Version' : 'Neu für dich'}</span>
                <span className="wn-hero-date">{cur.date}</span>
              </div>
              {/* Version direkt hier auswählen – zeigt die Änderungen früherer Versionen */}
              <button ref={verBtn} type="button" className={`wn-hero-ver wn-ver-btn${verPos ? ' open' : ''}`} aria-haspopup="listbox" aria-expanded={!!verPos} onClick={() => (verPos ? setVerPos(null) : openVer())}>
                <span>Version {cur.v}</span>
                <span className="wn-ver-chev">
                  <Icon name="down" />
                </span>
              </button>
              {verPos &&
                createPortal(
                  <div className="wn-ver-layer" onClick={() => setVerPos(null)}>
                    <div className="wn-ver-menu" role="listbox" aria-label="Version auswählen" style={{ top: verPos.top, left: verPos.left }} onClick={(e) => e.stopPropagation()}>
                      <div className="wn-ver-menu-head">Alle Versionen</div>
                      {CHANGELOG.map((r, i) => (
                        <button key={r.v} type="button" role="option" aria-selected={i === sel} className={`wn-ver-opt${i === sel ? ' active' : ''}`} onClick={() => pickVer(i)}>
                          <span className="wn-ver-opt-dot" aria-hidden="true">
                            {i === sel ? <Icon name="check" /> : null}
                          </span>
                          <span className="wn-ver-opt-main">
                            <span className="wn-ver-opt-top">
                              <b>Version {r.v}</b>
                              {i === 0 && <span className="wn-ver-cur">Aktuell</span>}
                              <small>{r.date}</small>
                            </span>
                            <span className="wn-ver-opt-title">{r.title}</span>
                            <span className="wn-ver-opt-stats">
                              <span className="wn-neu">{cnt(r, 'neu')} neu</span>
                              <span className="wn-verbessert">{cnt(r, 'verbessert')} verbessert</span>
                            </span>
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>,
                  document.body,
                )}
              <div className="wn-hero-title">{cur.title}</div>
              <div className="wn-hero-stats">
                <span>
                  <b>{cnt(cur, 'neu')}</b> neu
                </span>
                <span>
                  <b>{cnt(cur, 'verbessert')}</b> verbessert
                </span>
              </div>
            </div>
            <div className="wn-filter" role="tablist">
              {(['all', 'neu', 'verbessert'] as const).map((k) => (
                <button key={k} type="button" className={filter === k ? 'active' : ''} onClick={() => setFilter(k)}>
                  {k === 'all' ? 'Alle' : k === 'neu' ? 'Neu' : 'Verbessert'}
                </button>
              ))}
            </div>
            <ul className="wn-items wn-current">{cur.items.map(item)}</ul>
          </div>
          <div className="btn-row modal-actions wp-actions">
            <span />
            <span className="wp-actions-right">
              <button type="button" className="btn primary" onClick={onClose}>
                Alles klar
              </button>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}


/* ======================= Tastenkürzel-Übersicht ======================= */
function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
  const M = mac ? '⌘' : 'Strg';
  const groups: { title: string; icon: string; rows: [string[], string][] }[] = [
    {
      title: 'Überall',
      icon: 'grid',
      rows: [
        [[M, 'K'], 'Suche öffnen'],
        [[M, 'B'], 'Seitenleiste ein-/ausklappen'],
        [['F'], 'Fokusmodus ein/aus'],
        [['Esc'], 'Fenster, Menüs, Fokusmodus schließen'],
        [['?'], 'Diese Übersicht'],
      ],
    },
    {
      title: 'Markieren',
      icon: 'week',
      rows: [
        [['Klick'], 'Zelle markieren'],
        [['⇧', 'Klick'], 'Bereich bis hierher markieren'],
        [[M, 'Klick'], 'Einzelne Zellen dazu / weg'],
        [['←', '→', '↑', '↓'], 'Markierung bewegen'],
        [['⇧', '←', '→'], 'Markierung erweitern'],
        [['Esc'], 'Markierung aufheben'],
      ],
    },
    {
      title: 'Kopieren & Einfügen',
      icon: 'copy',
      rows: [
        [[M, 'C'], 'Markierung kopieren (Laufrahmen)'],
        [[M, 'X'], 'Ausschneiden – beim Einfügen verschieben'],
        [[M, 'V'], 'Ab markierter Zelle einfügen'],
        [[M, '⇧', 'C'], 'Woche der Person kopieren'],
        [[M, '⇧', 'V'], 'Dienst für die ganze Woche einfügen'],
        [[M, 'D'], 'Auf nächsten Arbeitstag duplizieren'],
        [['Entf'], 'Dienste der Markierung löschen'],
        [[M, 'Z'], 'Rückgängig'],
        [['Esc'], 'Kopieren aufheben'],
      ],
    },
    {
      title: 'Dienste eintragen',
      icon: 'cal',
      rows: [
        [['Rechtsklick'], '„Dienst eintragen für …“'],
        [['Ziehen'], 'Mehrere Tage am Stück eintragen'],
        [[M, 'Klick'], 'Einzelne Tage, dann Strg loslassen'],
      ],
    },
    {
      title: 'Listen & Felder',
      icon: 'sliders',
      rows: [
        [['↑', '↓'], 'Treffer in der Suche'],
        [['Enter'], 'Treffer bzw. Auswahl öffnen'],
        [['Alt', '↑', '↓'], 'Reihenfolge verschieben'],
        [['←', '→'], 'Farbe im Farbwähler einstellen'],
      ],
    },
  ];
  const [tab, setTab] = useState(0);
  const g = groups[tab];
  return (
    <Modal title="Tastenkürzel" sub={mac ? 'Auf dem Mac mit ⌘ (Befehlstaste)' : 'Unter Windows mit Strg'} icon="keyboard" className="keys-modal keys-v2" onClose={onClose}>
      <div className="kx">
        <nav className="kx-nav" role="tablist" aria-label="Bereiche">
          {groups.map((x, i) => (
            <button key={x.title} type="button" role="tab" aria-selected={tab === i} className={`kx-tab${tab === i ? ' on' : ''}`} onClick={() => setTab(i)}>
              <span className="kx-tab-ic">
                <Icon name={x.icon} />
              </span>
              <span className="kx-tab-txt">{x.title}</span>
              <em>{x.rows.length}</em>
            </button>
          ))}
        </nav>
        <section className="kx-list" role="tabpanel" aria-label={g.title}>
          {g.rows.map(([k, label]) => (
            <div key={label} className="kx-row">
              <span className="kx-label">{label}</span>
              <span className="kx-keys">
                {k.map((x, i) => (
                  <kbd key={i} className={x.length > 3 ? 'wide' : ''}>
                    {x}
                  </kbd>
                ))}
              </span>
            </div>
          ))}
        </section>
      </div>
    </Modal>
  );
}

/** Grammatik für den Zurück-Button in den Einstellungen */
const BACK_LABEL: Partial<Record<Page, string>> = {
  Dashboard: 'zum Dashboard',
  Dienstplan: 'zum Dienstplan',
  Bereitschaft: 'zur Bereitschaft',
  Dienstzeiten: 'zu den Dienstzeiten',
  Kontakte: 'zu den Kontakten',
  'Berichte / Export': 'zu Berichte & Export',
  Administration: 'zur Administration',
  'Bereitschaft verwalten': 'zu „Bereitschaft verwalten“',
  'Team Berechtigungen': 'zu den Team-Berechtigungen',
  'Audit Log': 'zum Audit Log',
  Hilfe: 'zur Hilfe',
};
