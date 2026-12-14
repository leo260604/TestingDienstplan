'use client';
/* Export-Popup mit Formatwahl (PDF / Excel / CSV) – gleich wie beim Audit Log */
import { useEffect, useState } from 'react';
import { Icon } from './index';

export type ExportFmt = 'PDF' | 'XLSX' | 'CSV';

export function ExportFormatButton({ label, title, sub, onExport, className = 'btn' }: { label: string; title: string; sub: string; onExport: (fmt: ExportFmt) => void; className?: string }) {
  const [open, setOpen] = useState(false);
  const [fmt, setFmt] = useState<ExportFmt>('PDF');
  /* Esc schließt das Popup */
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [open]);
  const go = (f: ExportFmt) => {
    setOpen(false);
    onExport(f);
  };
  return (
    <>
      <button className={className} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Icon name="download" />
        {label}
      </button>
      {open && (
        <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && setOpen(false)}>
          <div className="modal export-modal log-export" role="dialog" aria-modal="true" aria-labelledby="fmt-export-title">
            <div className="export-head">
              <span className="export-head-ic">
                <Icon name="download" />
              </span>
              <div>
                <h2 id="fmt-export-title">{title}</h2>
                <small>{sub}</small>
              </div>
              <button type="button" className="icon-btn" aria-label="Schließen" onClick={() => setOpen(false)}>
                ×
              </button>
            </div>
            <div className="export-body">
              <div className="export-label">In welchem Format?</div>
              <div className="export-formats" role="radiogroup">
                {(
                  [
                    ['PDF', 'PDF', 'file', 'Zum Lesen & Drucken'],
                    ['XLSX', 'Excel', 'grid', 'Formatiert, mit Filter'],
                    ['CSV', 'CSV', 'download', 'Rohdaten für Importe'],
                  ] as const
                ).map(([v, l, ic, s]) => (
                  <button key={v} type="button" role="radio" aria-checked={fmt === v} className={`export-fmt ${fmt === v ? 'on' : ''}`} onClick={() => setFmt(v)} onDoubleClick={() => go(v)}>
                    <Icon name={ic} />
                    <b>{l}</b>
                    <small>{s}</small>
                  </button>
                ))}
              </div>
            </div>
            <div className="export-actions">
              <button type="button" className="btn ghost" onClick={() => setOpen(false)}>
                Abbrechen
              </button>
              <button type="button" className="btn primary" onClick={() => go(fmt)}>
                <Icon name="download" />
                Als {fmt === 'XLSX' ? 'Excel' : fmt} exportieren
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
