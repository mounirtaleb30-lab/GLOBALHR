import type { SmtpConfig, StackConfig } from './config.js';

/**
 * Validation stricte des saisies de l'assistant (ADR-081). Les valeurs sont intégrées à des
 * fichiers de configuration (Caddyfile, Alertmanager) : seuls des caractères sûrs passent, ce
 * qui exclut toute injection (guillemets, retours à la ligne, accolades).
 */
export class ValidationError extends Error {
  constructor(readonly field: string) {
    super(`INVALID_${field.toUpperCase()}`);
  }
}

const HOST =
  /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;
const EMAIL = /^[a-z0-9._%+-]{1,64}@([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;
const VERSION = /^(\d{1,4}\.\d{1,4}\.\d{1,6}(-[0-9a-z.]{1,20})?|local)$/;
const REGISTRY = /^(local|[a-z0-9.-]{1,100}(:\d{1,5})?(\/[a-z0-9._-]{1,100}){1,3})$/;
const USER = /^[A-Za-z0-9._@-]{0,100}$/;
const NAME = /^[\p{L}\p{M} .'-]{1,80}$/u;

const str = (v: unknown, field: string, re: RegExp, lower = true): string => {
  if (typeof v !== 'string') throw new ValidationError(field);
  const s = lower ? v.trim().toLowerCase() : v.trim();
  if (!re.test(s)) throw new ValidationError(field);
  return s;
};
const int = (v: unknown, field: string, min: number, max: number): number => {
  const n = typeof v === 'string' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max)
    throw new ValidationError(field);
  return n;
};
const optionalSecret = (v: unknown, field: string, max = 500): string | undefined => {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string' || v.length > max || /[\r\n\0]/.test(v))
    throw new ValidationError(field);
  return v;
};

export const isEmail = (v: string) => EMAIL.test(v);
export const isHost = (v: string) => HOST.test(v);

function smtpOf(v: unknown): SmtpConfig | null {
  if (v === null || v === undefined || v === false) return null;
  if (typeof v !== 'object') throw new ValidationError('smtp');
  const o = v as Record<string, unknown>;
  if (!o['host']) return null;
  return {
    host: str(o['host'], 'smtpHost', HOST),
    port: int(o['port'] ?? 587, 'smtpPort', 1, 65535),
    user: str(o['user'] ?? '', 'smtpUser', USER, false),
    secure: o['secure'] === true || o['secure'] === 'true',
    from: str(o['from'], 'smtpFrom', EMAIL),
  };
}

/** Clés reprises d'un kit de récupération (32 octets en base64 chacune) */
export interface RecoveryKeys {
  platform_encryption_key: string;
  backup_encryption_key: string;
}

export interface InstallRequest {
  config: StackConfig;
  registryToken?: string;
  smtpPassword?: string;
  recoveryKit?: RecoveryKeys;
  superAdmin: { email: string; name: string };
}

const key32 = (v: unknown, field: string): string => {
  if (
    typeof v !== 'string' ||
    !/^[A-Za-z0-9+/]{43}=$/.test(v) ||
    Buffer.from(v, 'base64').length !== 32
  )
    throw new ValidationError(field);
  return v;
};

export function parseRecoveryKit(v: unknown): RecoveryKeys | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'object') throw new ValidationError('recoveryKit');
  const o = v as Record<string, unknown>;
  return {
    platform_encryption_key: key32(o['platform_encryption_key'], 'recoveryKit'),
    backup_encryption_key: key32(o['backup_encryption_key'], 'recoveryKit'),
  };
}

/** Requête d'installation (le mode est imposé par le démarrage de l'installateur) */
export function parseInstall(
  body: unknown,
  mode: 'prod' | 'local',
  defaults: { version: string; registry: string },
): InstallRequest {
  if (!body || typeof body !== 'object') throw new ValidationError('body');
  const b = body as Record<string, unknown>;
  const adminEmail = str(b['adminEmail'], 'adminEmail', EMAIL);
  const domain =
    mode === 'local'
      ? str(b['domain'] ?? 'hr.localhost', 'domain', HOST)
      : str(b['domain'], 'domain', HOST);
  if (
    mode === 'prod' &&
    (domain === 'localhost' || domain.endsWith('.localhost') || !domain.includes('.'))
  )
    throw new ValidationError('domain');
  const registry = str(b['registry'] ?? defaults.registry, 'registry', REGISTRY);
  const config: StackConfig = {
    mode,
    version: str(b['version'] ?? defaults.version, 'version', VERSION),
    registry,
    registryUser: str(b['registryUser'] ?? '', 'registryUser', USER, false),
    domain,
    acmeEmail: mode === 'prod' ? str(b['acmeEmail'] ?? adminEmail, 'acmeEmail', EMAIL) : '',
    adminEmail,
    smtp: mode === 'prod' ? smtpOf(b['smtp']) : null,
    backupIntervalHours: int(b['backupIntervalHours'] ?? 24, 'backupIntervalHours', 1, 168),
    backupRetentionDays: int(b['backupRetentionDays'] ?? 14, 'backupRetentionDays', 1, 365),
    bindAddress: mode === 'prod' ? '0.0.0.0' : '127.0.0.1',
  };
  if (config.registry !== 'local' && config.version === 'local')
    throw new ValidationError('version');
  const registryToken = optionalSecret(b['registryToken'], 'registryToken');
  if (registryToken && !config.registryUser) throw new ValidationError('registryUser');
  const smtpPassword = optionalSecret(b['smtpPassword'], 'smtpPassword');
  const sa = (b['superAdmin'] ?? {}) as Record<string, unknown>;
  const recoveryKit = parseRecoveryKit(b['recoveryKit']);
  return {
    config,
    ...(registryToken ? { registryToken } : {}),
    ...(smtpPassword !== undefined ? { smtpPassword } : {}),
    ...(recoveryKit ? { recoveryKit } : {}),
    superAdmin: {
      email: str(sa['email'] ?? adminEmail, 'superAdminEmail', EMAIL),
      name: str(sa['name'], 'superAdminName', NAME, false),
    },
  };
}

/** Modification d'une installation existante : domaine, e-mails, SMTP, sauvegardes */
export function parseReconfigure(
  body: unknown,
  current: StackConfig,
): { patch: Partial<StackConfig>; smtpPassword?: string } {
  if (!body || typeof body !== 'object') throw new ValidationError('body');
  const b = body as Record<string, unknown>;
  const patch: Partial<StackConfig> = {};
  if (b['domain'] !== undefined) patch.domain = str(b['domain'], 'domain', HOST);
  if (b['adminEmail'] !== undefined) patch.adminEmail = str(b['adminEmail'], 'adminEmail', EMAIL);
  if (b['acmeEmail'] !== undefined && current.mode === 'prod')
    patch.acmeEmail = str(b['acmeEmail'], 'acmeEmail', EMAIL);
  if (b['smtp'] !== undefined && current.mode === 'prod') patch.smtp = smtpOf(b['smtp']);
  if (b['backupIntervalHours'] !== undefined)
    patch.backupIntervalHours = int(b['backupIntervalHours'], 'backupIntervalHours', 1, 168);
  if (b['backupRetentionDays'] !== undefined)
    patch.backupRetentionDays = int(b['backupRetentionDays'], 'backupRetentionDays', 1, 365);
  const smtpPassword = optionalSecret(b['smtpPassword'], 'smtpPassword');
  return { patch, ...(smtpPassword !== undefined ? { smtpPassword } : {}) };
}

export const parseVersion = (v: unknown) => str(v, 'version', VERSION);
export const parseBackupName = (v: unknown) =>
  str(v, 'backup', /^[\w.-]{1,200}\.dump\.enc$/, false);
export const parseEmail = (v: unknown, field = 'email') => str(v, field, EMAIL);
export const parseName = (v: unknown) => str(v, 'name', NAME, false);
