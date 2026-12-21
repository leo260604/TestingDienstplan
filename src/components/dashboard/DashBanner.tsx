'use client';
/* Dashboard-Banner: eine oder mehrere Folien, wischen, Pfeile, automatisches Weiterblättern */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '../ui';
import { BANNER_THEMES, type BannerSettings, type BannerSlide, type BannerTheme } from '@/lib/banner';
import { day, WD_SHORT, weekdayIndex } from '@/lib/dates';

export function DashBanner({ settings, slides, editHref, preview = false }: { settings: BannerSettings; slides: BannerSlide[]; editHref?: string; preview?: boolean }) {
  const router = useRouter();
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const [drag, setDrag] = useState(0);
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  const n = slides.length;
  const cur = n ? Math.min(i, n - 1) : 0;
  const go = useCallback((d: number) => setI((v) => (Math.min(v, n - 1) + d + n) % n), [n]);
  const [reduce, setReduce] = useState(false);
  useEffect(() => setReduce(!!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches), []);
  const auto = settings.autoplay && n > 1 && !paused && !reduce;
  useEffect(() => {
    if (!auto) return;
    const t = window.setTimeout(() => {
      if (document.visibilityState === 'visible') go(1);
    }, settings.interval * 1000);
    return () => window.clearTimeout(t);
  }, [auto, cur, settings.interval, go]);
  if (!n) return null;
  const open = (s: BannerSlide) => {
    if (!s.link || preview) return;
    if (s.link.startsWith('/')) router.push(s.link);
    else window.open(s.link, '_blank', 'noopener,noreferrer');
  };
  return (
    <section
      className={`dbn${n > 1 ? ' multi' : ''}${preview ? ' is-preview' : ''}`}
      aria-roledescription="Karussell"
      aria-label="Hinweise"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
      onKeyDown={(e) => {
        if (n < 2) return;
        if (e.key === 'ArrowLeft') (e.preventDefault(), go(-1));
        if (e.key === 'ArrowRight') (e.preventDefault(), go(1));
      }}
      onPointerDown={(e) => {
        if (n < 2 || e.pointerType === 'mouse') return;
        start.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
      }}
      onPointerMove={(e) => {
        const s = start.current;
        if (!s || s.id !== e.pointerId) return;
        const dx = e.clientX - s.x;
        if (Math.abs(dx) > Math.abs(e.clientY - s.y)) setDrag(dx);
      }}
      onPointerUp={() => {
        if (!start.current) return;
        if (drag < -50) go(1);
        else if (drag > 50) go(-1);
        start.current = null;
        setDrag(0);
      }}
      onPointerCancel={() => {
        start.current = null;
        setDrag(0);
      }}
    >
      <div className="dbn-track" style={{ transform: `translateX(calc(${-cur * 100}% + ${drag}px))`, transition: drag ? 'none' : undefined }}>
        {slides.map((s, k) => (
          <div className={`dbn-slide t-${s.theme}${s.cta && s.link ? ' has-cta' : ''}`} key={s.id} role="group" aria-roledescription="Folie" aria-label={`${k + 1} von ${n}`} aria-hidden={k !== cur} inert={k !== cur ? true : undefined}>
            <BannerArt theme={s.theme} />
            <BannerTile s={s} />
            <div className="dbn-txt">
              {s.badge && <span className="dbn-badge">{s.badge}</span>}
              <b className="dbn-title">{s.title}</b>
              {s.text && <span className="dbn-text">{s.text}</span>}
            </div>
            {s.cta && s.link && (
              <button type="button" className="dbn-cta" onClick={() => open(s)} tabIndex={preview ? -1 : undefined}>
                {s.cta}
                <span aria-hidden="true">→</span>
              </button>
            )}
          </div>
        ))}
      </div>
      {n > 1 && (
        <>
          <button type="button" className="dbn-arrow l" aria-label="Vorheriger Hinweis" onClick={() => go(-1)}>
            <Icon name="chev" />
          </button>
          <button type="button" className="dbn-arrow r" aria-label="Nächster Hinweis" onClick={() => go(1)}>
            <Icon name="chev" />
          </button>
          <div className="dbn-dots" role="tablist" aria-label="Hinweis wählen">
            {slides.map((s, k) => (
              <button
                type="button"
                key={s.id}
                role="tab"
                aria-selected={k === cur}
                aria-label={`Hinweis ${k + 1}: ${s.title}`}
                className={`dbn-dot${k === cur ? ' on' : ''}${k === cur && auto ? ' run' : ''}`}
                style={k === cur ? { ['--dur' as string]: `${settings.interval}s` } : undefined}
                onClick={() => setI(k)}
              >
                <i />
              </button>
            ))}
          </div>
        </>
      )}
      {editHref && !preview && (
        <a className="dbn-edit" href={editHref} title="Banner bearbeiten" aria-label="Banner bearbeiten">
          <Icon name="edit" />
        </a>
      )}
    </section>
  );
}

function BannerTile({ s }: { s: BannerSlide }) {
  if (s.date && (s.theme === 'feiertag' || s.theme === 'event' || s.theme === 'personal')) {
    const d = day(s.date);
    return (
      <span className="dbn-cal" aria-hidden="true">
        <em>{WD_SHORT[weekdayIndex(d)]}</em>
        <b>{d.getDate()}</b>
      </span>
    );
  }
  return (
    <span className="dbn-ic" aria-hidden="true">
      {s.theme === 'geburtstag' ? <CakeIcon /> : <Icon name={BANNER_THEMES[s.theme].icon} />}
    </span>
  );
}

const CakeIcon = () => (
  <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 20h16M5 20v-6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v6" />
    <path d="M5 16c1.2 0 1.2 1 2.4 1s1.2-1 2.4-1 1.2 1 2.4 1 1.2-1 2.4-1 1.2 1 2.4 1 1.2-1 1.4-1" />
    <path d="M8 12V9M12 12V9M16 12V9" />
    <path d="M8 6.5c.6-.7.6-1.5 0-2.5-.6 1-.6 1.8 0 2.5zM12 6.5c.6-.7.6-1.5 0-2.5-.6 1-.6 1.8 0 2.5zM16 6.5c.6-.7.6-1.5 0-2.5-.6 1-.6 1.8 0 2.5z" fill="currentColor" stroke="none" />
  </svg>
);

/* Eigene, ruhige Illustrationen je Thema (rechts im Hintergrund) */
function BannerArt({ theme }: { theme: BannerTheme }) {
  const W = (c: ReactNode) => (
    <svg className="dbn-art" viewBox="0 0 360 140" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">
      {c}
    </svg>
  );
  const stars = (pts: [number, number, number][]) => pts.map(([x, y, r], k) => <circle key={k} cx={x} cy={y} r={r} fill="#fff" opacity={0.35 + (k % 3) * 0.2} />);
  switch (theme) {
    case 'feiertag':
      return W(
        <>
          {stars([[40, 22, 1.2], [92, 40, 1], [130, 16, 1.4], [196, 30, 1], [250, 14, 1.2], [300, 36, 1], [338, 20, 1.3], [168, 54, 0.9]])}
          <circle cx="292" cy="34" r="13" fill="#fff" opacity="0.85" />
          <circle cx="298" cy="30" r="12" fill="var(--dbn-c2)" />
          <path d="M0 140V108c60-22 120-26 180-12s120 8 180-14v58z" fill="#fff" opacity="0.10" />
          <path d="M120 140v-18c50-20 110-22 160-6s60 4 80-4v28z" fill="#fff" opacity="0.18" />
          {[[150, 112, 16], [176, 116, 12], [330, 108, 15], [312, 114, 10]].map(([x, y, h], k) => (
            <path key={k} d={`M${x} ${y - h * 2}l${h * 0.7} ${h * 2}h-${h * 1.4}z`} fill="#fff" opacity="0.32" />
          ))}
          <path d="M226 118v-22l18-14 18 14v22z" fill="#fff" opacity="0.38" />
          <path d="M238 106h12v12h-12z" fill="#ffd27a" opacity="0.95" />
          <path d="M244 82v-10M240 76h8" stroke="#fff" strokeOpacity="0.5" strokeWidth="2" />
        </>,
      );
    case 'geburtstag':
      return W(
        <>
          {[[60, 20, '#ffd27a', 20], [110, 46, '#ff9db5', -30], [170, 18, '#9fe3d8', 45], [214, 54, '#ffd27a', 10], [330, 22, '#ff9db5', -15], [150, 100, '#fff', 30], [96, 112, '#9fe3d8', -40]].map(([x, y, c, r], k) => (
            <rect key={k} x={x as number} y={y as number} width="10" height="4" rx="2" fill={c as string} opacity="0.75" transform={`rotate(${r} ${x} ${y})`} />
          ))}
          <rect x="246" y="86" width="84" height="40" rx="8" fill="#fff" opacity="0.30" />
          <rect x="256" y="64" width="64" height="26" rx="7" fill="#fff" opacity="0.42" />
          <path d="M246 100c8 6 14 6 21 0s14-6 21 0 14 6 21 0 14-6 21 0" stroke="#ff9db5" strokeWidth="4" fill="none" opacity="0.8" />
          {[272, 288, 304].map((x) => (
            <g key={x}>
              <rect x={x - 2} y="46" width="4" height="18" rx="2" fill="#fff" opacity="0.8" />
              <path d={`M${x} 34c4 5 4 9 0 11-4-2-4-6 0-11z`} fill="#ffd27a" />
            </g>
          ))}
        </>,
      );
    case 'urlaub':
      return W(
        <>
          <circle cx="300" cy="38" r="18" fill="#ffd27a" opacity="0.85" />
          <path d="M0 122c30-8 60-8 90 0s60 8 90 0 60-8 90 0 60 8 90 0v18H0z" fill="#fff" opacity="0.18" />
          <path d="M120 132c30-6 60-6 90 0s60 6 90 0 40-6 60-3v11H120z" fill="#fff" opacity="0.28" />
          <path d="M246 124c2-30 6-52 18-72" stroke="#fff" strokeOpacity="0.55" strokeWidth="5" fill="none" strokeLinecap="round" />
          <path d="M264 52c-14-10-34-8-44 4 14-2 28 0 44-4zM264 52c4-16 20-24 36-20-12 4-24 10-36 20zM264 52c14-6 32 0 40 12-14-6-26-8-40-12zM264 52c-6-14-22-20-36-16 12 4 26 8 36 16z" fill="#fff" opacity="0.5" />
          <path d="M150 44l26 8-8 4 6 14-6 2-8-13-8 4z" fill="#fff" opacity="0.4" />
        </>,
      );
    case 'info':
      return W(
        <>
          <path d="M290 22l54 96H236z" fill="#fff" opacity="0.16" />
          <path d="M290 50v34M290 96v4" stroke="#fff" strokeOpacity="0.45" strokeWidth="7" strokeLinecap="round" />
          {[0, 1, 2].map((k) => (
            <circle key={k} cx="290" cy="76" r={70 + k * 26} fill="none" stroke="#fff" strokeOpacity={0.08 - k * 0.02} strokeWidth="2" />
          ))}
        </>,
      );
    case 'event':
      return W(
        <>
          <rect x="226" y="34" width="96" height="62" rx="8" fill="#fff" opacity="0.22" />
          <rect x="214" y="98" width="120" height="8" rx="4" fill="#fff" opacity="0.3" />
          <circle cx="274" cy="58" r="10" fill="#fff" opacity="0.55" />
          <path d="M256 86c3-10 10-14 18-14s15 4 18 14" fill="#fff" opacity="0.55" />
          <rect x="156" y="24" width="46" height="24" rx="10" fill="#fff" opacity="0.18" />
          <path d="M168 48l-6 8 14-8" fill="#fff" opacity="0.18" />
          <rect x="166" y="33" width="26" height="3" rx="1.5" fill="#fff" opacity="0.5" />
        </>,
      );
    case 'personal':
      return W(
        <>
          <g transform="rotate(-8 286 74)">
            <rect x="236" y="30" width="100" height="88" rx="10" fill="#fff" opacity="0.2" />
            <rect x="236" y="30" width="100" height="18" rx="9" fill="#fff" opacity="0.3" />
            {Array.from({ length: 12 }, (_, k) => (
              <rect key={k} x={246 + (k % 4) * 22} y={56 + Math.floor(k / 4) * 20} width="14" height="12" rx="3" fill="#fff" opacity={[2, 7, 9].includes(k) ? 0.85 : 0.22} />
            ))}
          </g>
        </>,
      );
    case 'system':
      return W(
        <>
          <circle cx="292" cy="72" r="34" fill="none" stroke="#fff" strokeOpacity="0.28" strokeWidth="14" strokeDasharray="12 9" />
          <circle cx="292" cy="72" r="20" fill="none" stroke="#fff" strokeOpacity="0.28" strokeWidth="8" />
          <circle cx="226" cy="40" r="16" fill="none" stroke="#fff" strokeOpacity="0.18" strokeWidth="8" strokeDasharray="7 6" />
        </>,
      );
  }
}
