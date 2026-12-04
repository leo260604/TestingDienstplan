import 'server-only';
/* Versand externer Benachrichtigungen (E-Mail / Microsoft Teams) über Microsoft Graph.
   Wird überall dort aufgerufen, wo auch In-App-Benachrichtigungen entstehen.
   Solange die Microsoft-365-Anbindung nicht eingerichtet ist (Einstellungen → Microsoft 365), passiert hier nichts. */
import { prisma } from './db';
import { channelLive, normalizeExternalNotify, normalizeIntegrations, wantsExternal, type ExternalNotifyPrefs, type IntegrationSettings, type NotifyChannel, type NotifyEvent } from '@/lib/notifications';
import { appOrigin, sendMail, sendTeamsActivity } from './graph';

export interface ExternalMessage {
  recipientId: string;
  event: NotifyEvent;
  title: string;
  message: string;
  /** Seite in der App, z. B. "/dienstplan?date=2026-11-18" */
  link?: string;
}

interface Recipient {
  id: string;
  name: string;
  email: string | null;
  azureId: string | null;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

/** Schlichte, in Outlook gut lesbare HTML-Mail */
export function mailHtml(name: string, title: string, message: string, url: string): string {
  return `<!doctype html><html><body style="margin:0;background:#f4f6f8;font-family:Segoe UI,Arial,sans-serif;color:#1f2933">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6f8;padding:24px 0"><tr><td align="center">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e3e8ee">
<tr><td style="background:#14A1A9;color:#fff;padding:16px 24px;font-size:16px;font-weight:700">DienstPlan Pro</td></tr>
<tr><td style="padding:24px">
<p style="margin:0 0 12px;font-size:14px;color:#52606d">Hallo ${esc(name.split(' ')[0])},</p>
<h1 style="margin:0 0 8px;font-size:19px;line-height:1.3">${esc(title)}</h1>
<p style="margin:0 0 20px;font-size:15px;line-height:1.5">${esc(message)}</p>
${url ? `<a href="${esc(url)}" style="display:inline-block;background:#14A1A9;color:#fff;text-decoration:none;font-weight:600;padding:10px 18px;border-radius:8px;font-size:14px">In DienstPlan öffnen</a>` : ''}
</td></tr>
<tr><td style="padding:14px 24px;border-top:1px solid #eef1f4;font-size:12px;color:#7b8794">Du erhältst diese Nachricht, weil du sie in DienstPlan unter Einstellungen → Benachrichtigungen aktiviert hast.</td></tr>
</table></td></tr></table></body></html>`;
}

/* ---------- Kanäle (Microsoft Graph) ---------- */
const SENDERS: Record<NotifyChannel, (to: Recipient, msg: ExternalMessage, integ: IntegrationSettings, url: string) => Promise<void>> = {
  mail: async (to, msg, integ, url) => {
    if (!to.email || !integ.mail.sender) return;
    await sendMail({ from: integ.mail.sender, to: to.email, subject: msg.title, html: mailHtml(to.name, msg.title, msg.message, url) });
  },
  teams: async (to, msg, _integ, url) => {
    if (!to.azureId) return; // Person ist (noch) nicht mit Entra ID verknüpft
    await sendTeamsActivity(to.azureId, msg.title, msg.message, url);
  },
};

/** Externe Benachrichtigungen verschicken – berücksichtigt die persönliche Auswahl jedes Empfängers.
    Der Versand läuft im Hintergrund, damit Aktionen nicht auf Microsoft warten. Fehler brechen die Aktion nie ab. */
export async function dispatchExternal(items: ExternalMessage[]): Promise<void> {
  if (!items.length) return;
  try {
    const row = await prisma.appSetting.findUnique({ where: { key: 'integrations' } });
    const integ = normalizeIntegrations(row?.value as never);
    const channels = (['mail', 'teams'] as const).filter((ch) => channelLive(integ, ch));
    if (!channels.length) return; // Microsoft 365 noch nicht angebunden bzw. Kanal nicht freigeschaltet
    const origin = await appOrigin(); // noch innerhalb der Anfrage ermitteln
    void deliver(items, integ, channels, origin);
  } catch (e) {
    console.error('Externe Benachrichtigungen konnten nicht verschickt werden', e);
  }
}

async function deliver(items: ExternalMessage[], integ: IntegrationSettings, channels: NotifyChannel[], origin: string): Promise<void> {
  try {
    const ids = [...new Set(items.map((i) => i.recipientId))];
    const [prefs, people] = await Promise.all([
      prisma.userPreference.findMany({ where: { employeeId: { in: ids } } }),
      prisma.employee.findMany({ where: { id: { in: ids }, active: true }, select: { id: true, name: true, email: true, azureId: true } }),
    ]);
    const prefOf = new Map<string, ExternalNotifyPrefs>(prefs.map((p) => [p.employeeId, normalizeExternalNotify((p.data as { notifyExternal?: never })?.notifyExternal)]));
    for (const msg of items) {
      const to = people.find((p) => p.id === msg.recipientId);
      if (!to) continue;
      const p = prefOf.get(to.id) || normalizeExternalNotify();
      for (const ch of channels) {
        if (!wantsExternal(p, msg.event, ch)) continue;
        try {
          const url = msg.link ? (msg.link.startsWith('http') ? msg.link : origin + msg.link) : origin;
          await SENDERS[ch](to, msg, integ, url);
        } catch (e) {
          console.error(`Benachrichtigung per ${ch} an ${to.name} fehlgeschlagen`, e);
        }
      }
    }
  } catch (e) {
    console.error('Externe Benachrichtigungen konnten nicht verschickt werden', e);
  }
}
