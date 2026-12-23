'use client';
/* Fehler-Ansicht innerhalb der App: verständlich erklären und einen nächsten Schritt anbieten */
import Link from 'next/link';
import { useEffect } from 'react';

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div className="state-page" role="alert">
      <span className="state-ic is-bad">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <use href="#i-alert" />
        </svg>
      </span>
      <h1>Diese Seite konnte nicht geladen werden</h1>
      <p className="muted">Das passiert z. B. bei einer kurzen Verbindungsunterbrechung. Deine gespeicherten Daten sind nicht betroffen.</p>
      <div className="state-actions">
        <button type="button" className="btn primary" onClick={() => reset()}>
          Erneut versuchen
        </button>
        <Link className="btn" href="/dashboard">
          Zum Dashboard
        </Link>
      </div>
      {error.digest && <small className="muted">Fehlercode: {error.digest}</small>}
    </div>
  );
}
