/* Seite nicht gefunden: freundlich zurück zur App führen */
import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="state-page is-full">
      <span className="state-ic">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <use href="#i-search" />
        </svg>
      </span>
      <h1>Seite nicht gefunden</h1>
      <p className="muted">Die Adresse gibt es nicht (mehr). Vielleicht wurde der Link verkürzt oder die Seite verschoben.</p>
      <div className="state-actions">
        <Link className="btn primary" href="/dashboard">
          Zum Dashboard
        </Link>
        <Link className="btn" href="/dienstplan">
          Zum Dienstplan
        </Link>
      </div>
    </div>
  );
}
