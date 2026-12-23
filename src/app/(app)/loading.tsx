/* Lade-Ansicht beim Seitenwechsel: ruhiges Skeleton im Aufbau der Seiten (Überschrift, Kennzahlen, Inhalt) */
export default function Loading() {
  return (
    <div className="page-skel" role="status" aria-live="polite" aria-label="Seite wird geladen">
      <div className="sk sk-title" />
      <div className="sk-row">
        {[0, 1, 2, 3].map((i) => (
          <div className="sk sk-tile" key={i} />
        ))}
      </div>
      <div className="sk-cols">
        <div className="sk sk-panel" />
        <div className="sk sk-panel" />
      </div>
      <span className="sr-only">Wird geladen …</span>
    </div>
  );
}
