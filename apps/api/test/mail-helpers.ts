import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { InvitationIssued } from '@ghr/contracts';
import type { PrismaClient } from '@ghr/database';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { MailRunner } from '../src/modules/notifications/index.js';

/** E-mail lu dans un fichier .eml (mode MAIL_TRANSPORT=file) */
export interface ReadMail {
  file: string;
  to: string;
  subject: string;
  /** Parties texte et HTML décodées, à la suite */
  content: string;
  raw: string;
}

const decodeQuotedPrintable = (s: string) =>
  Buffer.from(
    s
      .replace(/=\r?\n/g, '')
      .replace(/=([0-9A-F]{2})/gi, (_m, h: string) => String.fromCharCode(parseInt(h, 16))),
    'latin1',
  ).toString('utf8');

/** Mot encodé d'en-tête (RFC 2047), ex. =?UTF-8?Q?Caf=C3=A9?= */
const decodeHeader = (s: string) =>
  s.replace(/=\?utf-8\?([QB])\?([^?]*)\?=\s*/gi, (_m, kind: string, text: string) =>
    kind.toUpperCase() === 'B'
      ? Buffer.from(text, 'base64').toString('utf8')
      : decodeQuotedPrintable(text.replace(/_/g, ' ')),
  );

function header(raw: string, name: string): string {
  const match = new RegExp(`^${name}: ((?:.*)(?:\\r?\\n[ \\t].*)*)`, 'im').exec(raw);
  return match ? decodeHeader(match[1]!.replace(/\r?\n[ \t]+/g, ' ')).trim() : '';
}

export function parseMail(file: string): ReadMail {
  const raw = readFileSync(file, 'utf8');
  const parts: string[] = [];
  const re =
    /Content-Transfer-Encoding: (quoted-printable|base64|7bit)\r?\n(?:[^\r\n]+\r?\n)*\r?\n([\s\S]*?)(?=\r?\n--)/gi;
  for (const m of raw.matchAll(re)) {
    const body = m[2]!;
    parts.push(
      m[1]!.toLowerCase() === 'base64'
        ? Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('utf8')
        : m[1]!.toLowerCase() === 'quoted-printable'
          ? decodeQuotedPrintable(body)
          : body,
    );
  }
  return {
    file,
    raw,
    to: header(raw, 'To'),
    subject: header(raw, 'Subject'),
    content: parts.join('\n'),
  };
}

export function mailsIn(dir: string): ReadMail[] {
  let files: string[];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.eml'));
  } catch {
    return []; // dossier pas encore créé : aucun e-mail
  }
  return files.sort().map((f) => parseMail(join(dir, f)));
}

export const mailsTo = (dir: string, address: string) =>
  mailsIn(dir).filter((m) => m.to.toLowerCase().includes(address.toLowerCase()));

/** Lien d'activation ou de réinitialisation contenu dans un e-mail */
export function linkIn(mail: ReadMail, page: 'activation' | 'reset-password'): string {
  const match = new RegExp(
    `https?://[^\\s"<>]+/${page}#tenant=[^\\s"<>&]+&(?:amp;)?token=[\\w-]+`,
  ).exec(mail.content);
  if (!match) throw new Error(`No ${page} link in ${mail.file}`);
  return match[0].replace('&amp;', '&');
}

/**
 * Boîte aux lettres de test (useMailbox) : envoie les e-mails en file du client de
 * l'invitation (adresse `…@<slug>.test`), puis lit le lien dans le dernier e-mail reçu.
 */
export function fileMailbox(app: NestExpressApplication, dir: string, platform: PrismaClient) {
  return async (invitation: InvitationIssued): Promise<string> => {
    const slug = invitation.email.split('@')[1]!.replace(/\.test$/, '');
    const tenant = await platform.tenant.findUniqueOrThrow({
      where: { slug },
      select: { id: true },
    });
    await app.get(MailRunner).processTenant(tenant.id);
    const mail = mailsTo(dir, invitation.email).at(-1);
    if (!mail) throw new Error(`No e-mail sent to ${invitation.email}`);
    return linkIn(mail, /reset-password/.test(mail.content) ? 'reset-password' : 'activation');
  };
}
