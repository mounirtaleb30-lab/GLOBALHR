import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { rootCertificates } from 'node:tls';
import type { MailServerSecurity, MailServerTestFailure } from '@ghr/contracts';
import { isPrivateAddress } from '../../core/security/private-address.js';

/** Serveur d'envoi d'un client, mot de passe déchiffré (en mémoire le temps d'un lot) */
export interface TenantSmtpServer {
  host: string;
  port: number;
  security: MailServerSecurity;
  username: string | null;
  password: string | null;
  fromAddress: string;
  fromName: string | null;
  replyTo: string | null;
}

/** Échec qualifié (adresse refusée, introuvable) avant toute connexion */
export class MailServerFailure extends Error {
  constructor(
    readonly failure: MailServerTestFailure,
    detail: string,
  ) {
    super(detail);
    this.name = 'MailServerFailure';
  }
}

export type HostLookup = (host: string) => Promise<{ address: string }[]>;

const systemLookup: HostLookup = (host) => dnsLookup(host, { all: true, verbatim: true });

/**
 * Adresse IP à joindre. Le nom est résolu UNE fois et la connexion vise l'adresse contrôlée
 * (le certificat reste vérifié pour le nom) : un DNS qui changerait de réponse entre le
 * contrôle et la connexion ne mène pas au réseau interne.
 */
export async function resolveSmtpHost(
  host: string,
  allowPrivate: boolean,
  lookup: HostLookup = systemLookup,
): Promise<string> {
  let addresses: { address: string }[];
  if (isIP(host)) addresses = [{ address: host }];
  else {
    try {
      addresses = await lookup(host);
    } catch (error) {
      throw new MailServerFailure(
        'HOST_NOT_FOUND',
        `${host}: ${error instanceof Error ? error.message : String(error)}`.slice(0, 300),
      );
    }
  }
  if (!addresses.length) throw new MailServerFailure('HOST_NOT_FOUND', `${host}: no address`);
  if (!allowPrivate && addresses.some((a) => isPrivateAddress(a.address))) {
    throw new MailServerFailure('HOST_NOT_ALLOWED', 'This host points to an internal network.');
  }
  return addresses[0]!.address;
}

/** Autorité supplémentaire : PEM, ou PEM encodé en base64 ; vide : aucune */
export function readExtraCa(value: string | undefined): string | null {
  const v = (value ?? '').trim();
  if (!v) return null;
  if (v.includes('-----BEGIN CERTIFICATE-----')) return v;
  const decoded = Buffer.from(v, 'base64').toString('utf8');
  if (!decoded.includes('-----BEGIN CERTIFICATE-----')) {
    throw new Error('MAIL_TENANT_SMTP_EXTRA_CA must be a PEM certificate (or its base64)');
  }
  return decoded;
}

/**
 * Options nodemailer : connexion chiffrée obligatoire (TLS direct ou STARTTLS exigé),
 * certificat vérifié pour le NOM du serveur, TLS 1.2 au moins, délais bornés.
 */
export function tenantSmtpOptions(
  server: TenantSmtpServer,
  address: string,
  extraCa: string | null,
) {
  const named = !isIP(server.host);
  return {
    host: address,
    port: server.port,
    secure: server.security === 'TLS',
    requireTLS: server.security === 'STARTTLS',
    ...(named ? { servername: server.host } : {}),
    ...(server.username ? { auth: { user: server.username, pass: server.password ?? '' } } : {}),
    tls: {
      rejectUnauthorized: true,
      minVersion: 'TLSv1.2' as const,
      ...(named ? { servername: server.host } : {}),
      ...(extraCa ? { ca: [...rootCertificates, extraCa] } : {}),
    },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  };
}

/** Cause lisible d'un échec d'envoi (codes nodemailer), sans secret */
export function classifySmtpError(
  error: unknown,
  secrets: readonly (string | null)[] = [],
): { failure: MailServerTestFailure; detail: string } {
  const redact = (s: string) =>
    secrets.reduce<string>((acc, secret) => (secret ? acc.split(secret).join('***') : acc), s);
  if (error instanceof MailServerFailure) {
    return { failure: error.failure, detail: redact(error.message) };
  }
  const e = (error ?? {}) as {
    code?: string;
    originalCode?: string;
    command?: string;
    message?: string;
  };
  const detail = redact(String(e.message ?? error)).slice(0, 300);
  const said = `${e.originalCode ?? ''} ${detail}`;
  const tls = /CERT|certificate|SSL|TLS|altname|self[- ]signed|wrong version/i;
  switch (e.code) {
    case 'EAUTH':
    case 'ENOAUTH':
      return { failure: 'AUTH', detail };
    case 'ETLS':
      return { failure: 'TLS', detail };
    case 'ETIMEDOUT':
      return { failure: 'TIMEOUT', detail };
    case 'EDNS':
      return { failure: 'HOST_NOT_FOUND', detail };
    case 'EENVELOPE':
      return { failure: e.command === 'RCPT TO' ? 'RECIPIENT_REFUSED' : 'SENDER_REFUSED', detail };
    case 'ESOCKET':
    case 'ECONNECTION':
    case 'EPROTOCOL':
      if (tls.test(said)) return { failure: 'TLS', detail };
      if (/ETIMEDOUT|timed? ?out/i.test(said)) return { failure: 'TIMEOUT', detail };
      return { failure: 'CONNECTION', detail };
    default:
      return { failure: tls.test(said) ? 'TLS' : 'UNKNOWN', detail };
  }
}
