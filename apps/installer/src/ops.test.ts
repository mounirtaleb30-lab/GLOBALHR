import { describe, expect, it } from 'vitest';
import { envFromExample, majorOf } from './dev.js';
import {
  extractTemporaryPassword,
  parsePs,
  readiness,
  registryHost,
  type ServiceStatus,
} from './ops.js';
import {
  ValidationError,
  parseBackupName,
  parseInstall,
  parseReconfigure,
  parseVersion,
} from './validate.js';

const svc = (service: string, state = 'running', health = '', exitCode = 0): ServiceStatus => ({
  service,
  state,
  health,
  exitCode,
});
const healthy = [
  svc('postgres', 'running', 'healthy'),
  svc('redis', 'running', 'healthy'),
  svc('minio'),
  svc('migrate', 'exited', '', 0),
  svc('api', 'running', 'healthy'),
  svc('worker'),
  svc('web'),
  svc('caddy'),
  svc('backup'),
];

describe('stack readiness', () => {
  it('parses both output formats of docker compose ps', () => {
    const row = { Service: 'api', State: 'running', Health: 'healthy', ExitCode: 0 };
    expect(parsePs(JSON.stringify([row]))).toEqual([svc('api', 'running', 'healthy')]);
    expect(
      parsePs(
        `${JSON.stringify(row)}\n${JSON.stringify({ ...row, Service: 'web', Health: '' })}\n`,
      ),
    ).toHaveLength(2);
    expect(parsePs('')).toEqual([]);
  });

  it('is ready once migrations succeeded and required services are up', () => {
    expect(readiness(healthy)).toEqual({ ready: true, failed: null });
    expect(
      readiness(healthy.map((s) => (s.service === 'api' ? svc('api', 'running', 'starting') : s)))
        .ready,
    ).toBe(false);
    expect(readiness(healthy.filter((s) => s.service !== 'caddy')).ready).toBe(false);
  });

  it('reports the failing service', () => {
    expect(
      readiness(
        healthy.map((s) => (s.service === 'migrate' ? svc('migrate', 'exited', '', 1) : s)),
      ),
    ).toEqual({ ready: false, failed: 'migrate' });
    expect(
      readiness(healthy.map((s) => (s.service === 'api' ? svc('api', 'running', 'unhealthy') : s)))
        .failed,
    ).toBe('api');
    expect(
      readiness(healthy.map((s) => (s.service === 'worker' ? svc('worker', 'exited', '', 137) : s)))
        .failed,
    ).toBe('worker');
  });

  it('extracts the temporary password printed by the platform-user CLI', () => {
    const out =
      'Compte SUPERADMIN créé : a@b.ma\n\n  Mot de passe temporaire (affiché une seule fois) : Ab3-xY_9!kLmN\n  → À changer';
    expect(extractTemporaryPassword(out)).toBe('Ab3-xY_9!kLmN');
    expect(extractTemporaryPassword('nothing')).toBeNull();
    expect(registryHost('ghcr.io/acme')).toBe('ghcr.io');
  });
});

describe('input validation', () => {
  const body = {
    domain: 'RH.Exemple.ma',
    adminEmail: 'ops@exemple.ma',
    superAdmin: { email: 'admin@exemple.ma', name: 'Salma El Idrissi' },
    smtp: { host: 'smtp.exemple.ma', port: 587, user: 'noreply', from: 'noreply@exemple.ma' },
    smtpPassword: 'secret',
  };
  const defaults = { version: '1.4.2', registry: 'ghcr.io/acme' };

  it('accepts a production installation and imposes the bind address', () => {
    const r = parseInstall(body, 'prod', defaults);
    expect(r.config).toMatchObject({
      mode: 'prod',
      domain: 'rh.exemple.ma',
      version: '1.4.2',
      bindAddress: '0.0.0.0',
      acmeEmail: 'ops@exemple.ma',
    });
    expect(r.config.smtp?.host).toBe('smtp.exemple.ma');
    expect(r.smtpPassword).toBe('secret');
  });

  it('defaults the workstation to hr.localhost on the loopback, without SMTP', () => {
    const r = parseInstall({ adminEmail: 'dev@exemple.ma', superAdmin: { name: 'Dev' } }, 'local', {
      version: 'local',
      registry: 'local',
    });
    expect(r.config).toMatchObject({
      domain: 'hr.localhost',
      bindAddress: '127.0.0.1',
      smtp: null,
      acmeEmail: '',
    });
    expect(r.superAdmin.email).toBe('dev@exemple.ma');
  });

  it.each([
    ['domain', { ...body, domain: 'rh.exemple.ma\n}\nevil {' }],
    ['domain', { ...body, domain: 'hr.localhost' }],
    ['adminEmail', { ...body, adminEmail: "x'@exemple.ma" }],
    ['smtpHost', { ...body, smtp: { ...body.smtp, host: 'smtp:25' } }],
    ['registry', { ...body, registry: 'ghcr.io/acme;rm' }],
    ['version', { ...body, version: 'latest' }],
    ['backupIntervalHours', { ...body, backupIntervalHours: 0 }],
    ['superAdminName', { ...body, superAdmin: { email: 'a@b.ma', name: '<script>' } }],
    ['registryUser', { ...body, registryToken: 'tok' }],
  ])('rejects an invalid %s (injection into generated configuration)', (field, input) => {
    expect(() => parseInstall(input, 'prod', defaults)).toThrow(ValidationError);
    try {
      parseInstall(input, 'prod', defaults);
    } catch (e) {
      expect((e as ValidationError).field).toBe(field);
    }
  });

  it('limits a reconfiguration to the editable settings', () => {
    const current = parseInstall(body, 'prod', defaults).config;
    const { patch } = parseReconfigure(
      { domain: 'rh2.exemple.ma', version: '9.9.9', registry: 'evil', backupRetentionDays: 60 },
      current,
    );
    expect(patch).toEqual({ domain: 'rh2.exemple.ma', backupRetentionDays: 60 });
  });

  it('accepts the two keys of a recovery kit and nothing else', () => {
    const key = Buffer.alloc(32, 7).toString('base64');
    const kit = {
      platform_encryption_key: key,
      backup_encryption_key: key,
      grafana_admin_password: 'x',
    };
    const r = parseInstall({ ...body, recoveryKit: kit }, 'prod', defaults);
    expect(r.recoveryKit).toEqual({ platform_encryption_key: key, backup_encryption_key: key });
    expect(() =>
      parseInstall(
        { ...body, recoveryKit: { ...kit, backup_encryption_key: 'short' } },
        'prod',
        defaults,
      ),
    ).toThrow(ValidationError);
    expect(parseInstall(body, 'prod', defaults).recoveryKit).toBeUndefined();
  });

  it('validates versions and backup names', () => {
    expect(parseVersion('1.5.0')).toBe('1.5.0');
    expect(() => parseVersion('1.5')).toThrow();
    expect(parseBackupName('ghr_dev_20261121T020000Z.dump.enc')).toBe(
      'ghr_dev_20261121T020000Z.dump.enc',
    );
    expect(() => parseBackupName('../../etc/passwd')).toThrow();
  });
});

describe('developer workstation', () => {
  it('builds a .env for the Docker PostgreSQL with URL-encoded passwords', () => {
    const example = [
      'GHR_APP_PASSWORD=__GHR_APP_PASSWORD__',
      'DATABASE_URL=postgresql://ghr_app:__GHR_APP_PASSWORD__@__PG_HOST__:__PG_PORT__/ghr_dev',
      'ALLOW_REMOTE_DATABASE=true',
      'SWAGGER_ENABLED=false',
    ].join('\n');
    const passwords = {
      GHR_OWNER_PASSWORD: 'o',
      GHR_APP_PASSWORD: 'a+b/c',
      GHR_WORKER_PASSWORD: 'w',
      GHR_BACKUP_PASSWORD: 'b',
      GHR_PLATFORM_PASSWORD: 'p',
    };
    const env = envFromExample(example, passwords);
    expect(env).toContain('GHR_APP_PASSWORD=a+b/c');
    expect(env).toContain('postgresql://ghr_app:a%2Bb%2Fc@127.0.0.1:5433/ghr_dev'); // valeur factice, ghr-allow-secret
    expect(env).toContain('ALLOW_REMOTE_DATABASE=false');
    expect(env).toContain('SWAGGER_ENABLED=true');
  });

  it('reads major versions', () => {
    expect(majorOf('24.11.0')).toBe(24);
    expect(majorOf('12.16.1.')).toBe(12);
  });
});
