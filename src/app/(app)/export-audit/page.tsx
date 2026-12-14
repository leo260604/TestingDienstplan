import { redirect } from 'next/navigation';

/* Das Export-Protokoll ist jetzt Teil des Audit Logs (Aktion „Exportiert“) */
export default function Page() {
  redirect('/audit-log');
}
