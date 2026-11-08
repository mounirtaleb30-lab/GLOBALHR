import type { LoggerOptions } from 'pino';

/**
 * Chemins masqués dans TOUS les logs (docs/07-strategie-securite.md §7).
 * Les logs techniques ne doivent contenir ni secret ni donnée personnelle sensible.
 */
export const REDACTED_PATHS: string[] = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-csrf-token"]',
  'res.headers["set-cookie"]',
  '*.password',
  '*.passwordHash',
  '*.newPassword',
  '*.currentPassword',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.secret',
  '*.totpSecret',
  '*.mfaCode',
  '*.iban',
  '*.rib',
  '*.nationalId',
  '*.passportNumber',
  '*.socialSecurityNumber',
  '*.connectionString',
  '*.databaseUrl',
];

export const REDACTION_CENSOR = '[REDACTED]';

export interface LoggerConfig {
  level: string;
  service: string;
  version: string;
  /** Sortie lisible (pino-pretty) — développement uniquement */
  pretty?: boolean;
}

export function createLoggerOptions(config: LoggerConfig): LoggerOptions {
  return {
    level: config.level,
    base: { service: config.service, version: config.version },
    timestamp: () => `,"time":"${new Date().toISOString()}"`,
    redact: { paths: REDACTED_PATHS, censor: REDACTION_CENSOR },
    formatters: {
      level: (label) => ({ level: label }),
    },
    ...(config.pretty
      ? {
          transport: {
            target: 'pino-pretty',
            options: { singleLine: true, translateTime: 'SYS:HH:MM:ss.l' },
          },
        }
      : {}),
  };
}
