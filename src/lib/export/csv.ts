/* CSV-Erzeugung (Semikolon, UTF-8 mit BOM – öffnet sich direkt in Excel) */
import type { Cell } from './formats';

/** Zellen, die Excel als Formel ausführen würde (=, @, +/- mit Text), bekommen ein ' vorangestellt.
    Telefonnummern wie +43 … bleiben unverändert. */
export function csvSafe(v: unknown): string {
  const s = String(v ?? '');
  return /^[=@\t\r]/.test(s) || (/^[+-]/.test(s) && /[^0-9\s.,:/()+-]/.test(s)) ? "'" + s : s;
}

/** CSV aufgeräumt: Strichpunkt, Komma als Dezimalzeichen, Anführungszeichen nur wenn nötig,
    Dezimalspalten einheitlich mit 2 Nachkommastellen, Ganzzahlspalten ohne, Text ohne überflüssige Leerzeichen. */
/** Zellwerte genau so, wie sie in der CSV stehen (für Datei und Vorschau) */
export function csvCells(rows: Cell[][], decimalComma = true, opts: { numCols?: number[]; intCols?: number[] } = {}): string[][] {
  const num = new Set(opts.numCols || []),
    ints = new Set(opts.intCols || []);
  const fmt = (v: Cell, ci: number, header: boolean) => {
    if (typeof v === 'number' && !header) {
      const t = ints.has(ci) ? String(Math.round(v)) : num.has(ci) ? v.toFixed(2) : String(v);
      return decimalComma ? t.replace('.', ',') : t;
    }
    return csvSafe(String(v ?? '').replace(/\s+/g, ' ').trim());
  };
  return rows.map((line, ri) => line.map((v, ci) => fmt(v, ci, ri === 0)));
}

export function toCsv(rows: Cell[][], decimalComma = true, opts: { numCols?: number[]; intCols?: number[] } = {}): string {
  const quote = (t: string) => (/[;"\r\n]/.test(t) || /^\s|\s$/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t);
  return '\uFEFF' + csvCells(rows, decimalComma, opts).map((line) => line.map(quote).join(';')).join('\r\n') + '\r\n';
}

export function safeFileName(name: string): string {
  return (name || 'report')
    .toLowerCase()
    .replace(/[^a-z0-9äöüß]+/gi, '-')
    .replace(/^-|-$/g, '');
}

/** Datei im Browser speichern */
export function saveFile(filename: string, data: string | Blob, mime = 'application/octet-stream'): number {
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 500);
  return blob.size;
}

export const downloadCsv = (rows: Cell[][], fileName: string) => saveFile(fileName, toCsv(rows), 'text/csv;charset=utf-8;');
