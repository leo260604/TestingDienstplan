/* Geplante Aufträge dürfen nur mit dem Job-Schlüssel des Servers (Header „Ample-Job-Token“) laufen */
import { timingSafeEqual } from 'node:crypto';

export function jobAllowed(req: Request): boolean {
  const want = process.env.AMPLE_JOB_TOKEN || process.env.JOB_TOKEN || '';
  const got = req.headers.get('ample-job-token') || '';
  if (!want || !got || want.length !== got.length) return false;
  return timingSafeEqual(Buffer.from(want), Buffer.from(got));
}
