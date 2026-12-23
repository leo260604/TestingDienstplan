'use client';
/* Einführungs-Tour: beim ersten Login (oder über „Mein Konto → Einführung starten“) die wichtigsten Stellen zeigen */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useApp } from '../AppProvider';
import { Icon } from '../ui';

interface Step {
  /** CSS-Selektoren – der erste sichtbare wird hervorgehoben; leer = Karte in der Mitte */
  sel: string[];
  icon: string;
  title: string;
  text: string;
}

const STEPS: Step[] = [
  { sel: [], icon: 'logo', title: 'Willkommen bei DienstPlan Pro', text: 'In einer Minute zeigen wir dir die wichtigsten Stellen. Du kannst die Tour jederzeit beenden und später unter „Mein Konto“ wieder starten.' },
  { sel: ['#main-nav [data-page="Dashboard"]', '.bottom-nav [data-page="Dashboard"]'], icon: 'grid', title: 'Dashboard', text: 'Deine nächsten Dienste und Bereitschaften, wer heute im Dienst ist und offene Punkte – alles auf einen Blick. Über „Dashboard anpassen“ ordnest du die Bereiche selbst an.' },
  { sel: ['#main-nav [data-page="Dienstplan"]', '.bottom-nav [data-page="Dienstplan"]'], icon: 'cal', title: 'Dienstplan', text: 'Tag, Woche, Monat oder Team-Ansicht. Ein Rechtsklick auf einen Tag zeigt alle Aktionen – z. B. Dienst eintragen, kopieren oder „Wunsch-frei“ markieren.' },
  { sel: ['#main-nav [data-page="Bereitschaft"]', '.bottom-nav [data-page="Bereitschaft"]'], icon: 'moon', title: 'Bereitschaft', text: 'Alle eingetragenen Bereitschaften. Ein Klick auf einen Eintrag zeigt Nummer, Service und Teams-Anruf.' },
  { sel: ['#main-nav [data-page="Jetzt erreichbar"]'], icon: 'phone', title: 'Jetzt erreichbar', text: 'Wer gerade Bereitschaft hat – nach Service sortiert, mit Anruf- und Teams-Knopf. Ideal, wenn es schnell gehen muss.' },
  { sel: ['.top-tools [aria-label="Suche"]', '.side-tools [aria-label="Suche"]'], icon: 'search', title: 'Schnellsuche', text: 'Mit Strg K findest du Personen, Seiten, Einstellungen und einzelne Dienste – auch nach Datum, z. B. „24.12.“.' },
  { sel: ['.top-tools .notification-trigger', '.side-tools .notification-trigger-side'], icon: 'bell', title: 'Benachrichtigungen', text: 'Hier landen neue Einteilungen, Tauschanfragen und Erinnerungen vor deiner Bereitschaft.' },
  { sel: ['.top-tools .top-avatar', '.side-profile'], icon: 'gear', title: 'Mein Konto & Einstellungen', text: 'Profil, Telefonnummer und Einstellungen – dort trägst du auch „Wunsch-frei“-Tage ein und stellst Erinnerungen ein.' },
  { sel: ['.top-tools a[aria-label="Hilfe"]', '.side-tools a[aria-label="Hilfe"]'], icon: 'help', title: 'Hilfe', text: 'Kurze Anleitungen zu allen Bereichen. Viel Spaß mit DienstPlan Pro!' },
];

const visible = (el: Element | null): el is HTMLElement => {
  if (!el) return false;
  const r = (el as HTMLElement).getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth;
};

export function Tour({ onClose }: { onClose: () => void }) {
  const { user } = useApp();
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  /* nur Schritte, deren Ziel gerade sichtbar ist (z. B. am Handy andere Knöpfe) */
  const [steps] = useState(() => STEPS.filter((s) => !s.sel.length || s.sel.some((q) => visible(document.querySelector(q)))));
  const step = steps[i];
  const first = user.name.split(' ')[0];

  const measure = useCallback(() => {
    const el = step?.sel.map((q) => document.querySelector(q)).find(visible);
    setRect(el ? el.getBoundingClientRect() : null);
  }, [step]);
  useLayoutEffect(() => {
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [measure]);
  /* Karte neben dem Ziel platzieren: rechts, sonst darunter, sonst darüber – immer im Fenster */
  useLayoutEffect(() => {
    const c = card.current;
    if (!c) return;
    const w = c.offsetWidth,
      h = c.offsetHeight,
      W = window.innerWidth,
      H = window.innerHeight,
      m = 12;
    if (!rect) return setPos({ left: (W - w) / 2, top: Math.max(m, (H - h) / 2) });
    let left: number, top: number;
    if (rect.right + m + w < W && rect.width < W / 3) {
      left = rect.right + m;
      top = rect.top + rect.height / 2 - h / 2;
    } else if (rect.bottom + m + h < H) {
      left = rect.left + rect.width / 2 - w / 2;
      top = rect.bottom + m;
    } else {
      left = rect.left + rect.width / 2 - w / 2;
      top = rect.top - m - h;
    }
    setPos({ left: Math.min(Math.max(m, left), W - w - m), top: Math.min(Math.max(m, top), H - h - m) });
  }, [rect, i]);
  useEffect(() => {
    card.current?.querySelector<HTMLButtonElement>('.tour-next')?.focus({ preventScroll: true });
  }, [i]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') setI((x) => Math.min(steps.length - 1, x + 1));
      else if (e.key === 'ArrowLeft') setI((x) => Math.max(0, x - 1));
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [onClose, steps.length]);
  if (!step) return null;
  const last = i === steps.length - 1;
  const pad = 6;
  return (
    <div className="tour-layer">
      {rect ? (
        <div className="tour-spot" style={{ left: rect.left - pad, top: rect.top - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 }} aria-hidden="true" />
      ) : (
        <div className="tour-dim" aria-hidden="true" />
      )}
      <div ref={card} className="tour-card" role="dialog" aria-modal="true" aria-labelledby="tour-title" style={pos ? { left: pos.left, top: pos.top } : { visibility: 'hidden' }}>
        <div className="tour-head">
          <span className="tour-ic">
            <Icon name={step.icon} />
          </span>
          <small className="tour-n">
            Schritt {i + 1} von {steps.length}
          </small>
          <button type="button" className="icon-btn" aria-label="Tour beenden" onClick={onClose}>
            ×
          </button>
        </div>
        <h2 id="tour-title">{i === 0 ? `Hallo ${first}! ${step.title}` : step.title}</h2>
        <p>{step.text}</p>
        <div className="tour-dots" aria-hidden="true">
          {steps.map((_, k) => (
            <i key={k} className={k === i ? 'on' : ''} />
          ))}
        </div>
        <div className="tour-actions">
          {i === 0 ? (
            <button type="button" className="btn ghost" onClick={onClose}>
              Überspringen
            </button>
          ) : (
            <button type="button" className="btn ghost" onClick={() => setI(i - 1)}>
              Zurück
            </button>
          )}
          <button type="button" className="btn primary tour-next" onClick={() => (last ? onClose() : setI(i + 1))}>
            {last ? 'Fertig' : i === 0 ? 'Tour starten' : 'Weiter'}
            {!last && <Icon name="chev" className="rot180" />}
          </button>
        </div>
      </div>
    </div>
  );
}
