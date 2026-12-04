/* NextAuth (Auth.js v5) – Anmeldung
   1. Microsoft Entra ID (Firmen-SSO) – eingerichtet unter Einstellungen → Microsoft 365
      oder über die Umgebungsvariablen AUTH_MICROSOFT_ENTRA_ID_ID / _SECRET / _ISSUER
   2. E-Mail + Passwort (für Personen mit hinterlegtem Passwort-Hash)
   3. Demo-Anmeldung „Benutzer wählen“ – nur mit AUTH_DEMO_LOGIN=true
   Die Rolle wird nie im Token gespeichert, sondern bei jeder Anfrage frisch aus der Datenbank gelesen
   (siehe src/server/session.ts) – Rollenänderungen wirken damit sofort. */
import NextAuth, { CredentialsSignin } from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import MicrosoftEntraID from 'next-auth/providers/microsoft-entra-id';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { authConfig } from './auth.config';
import { prisma } from './server/db';
import { azureConfig, configComplete } from './server/graph';

export const demoLoginEnabled = () => process.env.AUTH_DEMO_LOGIN === 'true';

/** Zugangsdaten für „Mit Microsoft anmelden“: zuerst aus Einstellungen → Microsoft 365, sonst aus Umgebungsvariablen */
async function entraLogin(): Promise<{ clientId: string; clientSecret: string; issuer?: string } | null> {
  try {
    const cfg = await azureConfig();
    if (cfg.integ.login.enabled && configComplete(cfg)) return { clientId: cfg.clientId, clientSecret: cfg.secret, issuer: `https://login.microsoftonline.com/${cfg.tenantId}/v2.0` };
  } catch (e) {
    console.error('Microsoft-Anmeldung: Einstellungen nicht lesbar', e);
  }
  if (process.env.AUTH_MICROSOFT_ENTRA_ID_ID && process.env.AUTH_MICROSOFT_ENTRA_ID_SECRET)
    return { clientId: process.env.AUTH_MICROSOFT_ENTRA_ID_ID, clientSecret: process.env.AUTH_MICROSOFT_ENTRA_ID_SECRET, issuer: process.env.AUTH_MICROSOFT_ENTRA_ID_ISSUER };
  return null;
}
export const entraEnabled = async () => !!(await entraLogin());

class InactiveUser extends CredentialsSignin {
  code = 'inactive';
}

const baseProviders = [
  Credentials({
    id: 'password',
    name: 'E-Mail & Passwort',
    credentials: { email: { label: 'E-Mail' }, password: { label: 'Passwort', type: 'password' } },
    async authorize(raw) {
      const parsed = z.object({ email: z.string().email(), password: z.string().min(1) }).safeParse(raw);
      if (!parsed.success) return null;
      const emp = await prisma.employee.findUnique({ where: { email: parsed.data.email.toLowerCase() } });
      if (!emp?.passwordHash) return null;
      if (!emp.active) throw new InactiveUser();
      const ok = await bcrypt.compare(parsed.data.password, emp.passwordHash);
      return ok ? { id: emp.id, name: emp.name, email: emp.email } : null;
    },
  }),
  Credentials({
    id: 'demo',
    name: 'Demo-Anmeldung',
    credentials: { employeeId: { label: 'Benutzer' } },
    async authorize(raw) {
      if (!demoLoginEnabled()) return null;
      const id = typeof raw?.employeeId === 'string' ? raw.employeeId : '';
      const emp = id ? await prisma.employee.findUnique({ where: { id } }) : null;
      if (!emp || !emp.active) return null;
      return { id: emp.id, name: emp.name, email: emp.email };
    },
  }),
];


export const { handlers, auth, signIn, signOut } = NextAuth(async () => {
  const entra = await entraLogin();
  return {
    ...authConfig,
    providers: [...baseProviders, ...(entra ? [MicrosoftEntraID({ ...entra, authorization: { params: { scope: 'openid profile email User.Read' } } })] : [])],
    callbacks: {
      ...authConfig.callbacks,
      /** SSO: nur Personen, die als Mitarbeiter angelegt sind – Zuordnung über die Entra-Objekt-ID, sonst über die E-Mail */
      async signIn({ user, account, profile }) {
        if (account?.provider !== 'microsoft-entra-id') return true;
        const p = (profile || {}) as { oid?: string; preferred_username?: string; upn?: string; email?: string };
        const oid = typeof p.oid === 'string' ? p.oid : '';
        const mails = [user.email, p.email, p.preferred_username, p.upn].filter((x): x is string => typeof x === 'string' && x.includes('@')).map((x) => x.toLowerCase());
        const emp = (oid ? await prisma.employee.findUnique({ where: { azureId: oid } }) : null) || (mails.length ? await prisma.employee.findFirst({ where: { email: { in: mails } } }) : null);
        if (!emp || !emp.active) return '/login?error=unknown-account';
        if (oid && emp.azureId !== oid) await prisma.employee.update({ where: { id: emp.id }, data: { azureId: oid } }).catch(() => undefined);
        user.id = emp.id;
        return true;
      },
    },
  };
});
