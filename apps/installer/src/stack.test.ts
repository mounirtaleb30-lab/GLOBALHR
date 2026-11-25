import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { StackConfig } from './config.js';
import { alertmanagerConfig, caddyfile, imageOf, renderStack } from './compose.js';
import {
  DERIVED_SECRET_NAMES,
  STACK_SECRET_NAMES,
  composeEnv,
  ensureSecrets,
  secretEnvName,
} from './secrets.js';

// Mêmes chemins que le paquet publié (templates/ = copie de infra/)
const templates = resolve(import.meta.dirname, '../../../infra');

const base: StackConfig = {
  mode: 'prod',
  version: '1.4.2',
  registry: 'ghcr.io/acme',
  registryUser: 'acme-bot',
  domain: 'rh.exemple.ma',
  acmeEmail: 'it@exemple.ma',
  adminEmail: 'ops@exemple.ma',
  smtp: {
    host: 'smtp.exemple.ma',
    port: 587,
    user: 'noreply',
    secure: false,
    from: 'noreply@exemple.ma',
  },
  backupIntervalHours: 12,
  backupRetentionDays: 30,
  bindAddress: '0.0.0.0',
};
const local: StackConfig = {
  ...base,
  mode: 'local',
  registry: 'local',
  version: 'local',
  domain: 'hr.localhost',
  acmeEmail: '',
  smtp: null,
  bindAddress: '127.0.0.1',
};

type Stack = {
  services: Record<string, Record<string, unknown>>;
  configs: Record<string, { content: string }>;
  secrets: Record<string, { environment: string }>;
  volumes: Record<string, unknown>;
};

describe('secrets of an installation', () => {
  it('generates every stack secret once and never replaces an existing one', () => {
    const first = ensureSecrets({});
    for (const n of [...STACK_SECRET_NAMES, ...DERIVED_SECRET_NAMES])
      expect(first[n]).toBeDefined();
    expect(Buffer.from(first['platform_encryption_key']!, 'base64')).toHaveLength(32);
    expect(Buffer.from(first['auth_jwt_private_key']!, 'base64').toString()).toContain(
      'BEGIN PRIVATE KEY',
    );
    const again = ensureSecrets(first);
    for (const n of STACK_SECRET_NAMES) expect(again[n]).toBe(first[n]);
    expect(ensureSecrets({}).postgres_password).not.toBe(first['postgres_password']);
  });

  it('derives connection URLs from the role passwords', () => {
    const s = ensureSecrets({ ghr_app_password: 'p@ss/w:rd' });
    expect(s['database_url']).toBe('postgresql://ghr_app:p%40ss%2Fw%3Ard@postgres:5432/ghr_dev'); // valeur factice, ghr-allow-secret
    expect(s['redis_url']).toContain('@redis:6379');
    expect(JSON.parse(s['redis_exporter_passwords']!)).toEqual({
      'redis://redis:6379': s['redis_password'],
    });
    expect(s['mail_smtp_password']).toBe('');
  });

  it('passes secrets to Compose through the environment, without the registry token', () => {
    const env = composeEnv({ ...ensureSecrets({}), registry_token: 'ghp_x' });
    expect(env[secretEnvName('postgres_password')]).toBeDefined();
    expect(Object.keys(env).some((k) => k.includes('REGISTRY'))).toBe(false);
  });
});

describe('generated stack (production)', () => {
  const stack = renderStack(base, templates) as Stack;

  it('uses the published images of the chosen version', () => {
    expect(stack.services['api']!['image']).toBe('ghcr.io/acme/ghr-api:1.4.2');
    expect(stack.services['migrate']!['image']).toBe('ghcr.io/acme/ghr-migrate:1.4.2');
    expect(imageOf(local, 'web')).toBe('ghr/web:local');
  });

  it('mounts nothing from the host except the Docker socket for log collection', () => {
    for (const [name, svc] of Object.entries(stack.services)) {
      for (const v of (svc['volumes'] as string[] | undefined) ?? []) {
        const source = v.split(':')[0]!;
        if (name === 'alloy' && source === '/var/run/docker.sock') continue;
        expect(source, `${name}: ${v}`).toMatch(/^[a-z_]+$/);
      }
    }
  });

  it('declares every secret as an environment source and every used secret exists', () => {
    for (const [name, s] of Object.entries(stack.secrets))
      expect(s.environment).toBe(secretEnvName(name));
    for (const svc of Object.values(stack.services))
      for (const s of (svc['secrets'] as string[] | undefined) ?? [])
        expect(stack.secrets[s]).toBeDefined();
    for (const svc of Object.values(stack.services))
      for (const c of (svc['configs'] as { source: string }[] | undefined) ?? [])
        expect(stack.configs[c.source]).toBeDefined();
  });

  it('never puts a secret value in the file', () => {
    const json = JSON.stringify(stack);
    const secrets = ensureSecrets({});
    for (const v of Object.values(secrets)) if (v.length > 8) expect(json).not.toContain(v);
  });

  it('exposes only Caddy publicly; monitoring stays on 127.0.0.1', () => {
    for (const [name, svc] of Object.entries(stack.services)) {
      for (const p of (svc['ports'] as string[] | undefined) ?? []) {
        if (name === 'caddy') expect(p.startsWith('0.0.0.0:')).toBe(true);
        else expect(p.startsWith('127.0.0.1:'), `${name}: ${p}`).toBe(true);
      }
    }
    expect(stack.services['mailpit']).toBeUndefined();
  });

  it('sends platform e-mails and alerts through the customer SMTP', () => {
    const env = stack.services['api']!['environment'] as Record<string, string>;
    expect(env['MAIL_SMTP_HOST']).toBe('smtp.exemple.ma');
    expect(env['MAIL_SMTP_PASSWORD_FILE']).toBe('/run/secrets/mail_smtp_password');
    expect(env['WEB_ORIGIN']).toBe('https://rh.exemple.ma');
    const am = alertmanagerConfig(base);
    expect(am).toContain("smtp_smarthost: 'smtp.exemple.ma:587'");
    expect(am).toContain("to: 'ops@exemple.ma'");
    expect(am).toContain('smtp_auth_password_file');
  });

  it('obtains a Let’s Encrypt certificate (no internal CA)', () => {
    const c = caddyfile(base);
    expect(c).toContain('rh.exemple.ma {');
    expect(c).toContain('email it@exemple.ma');
    expect(c).not.toContain('tls internal');
  });

  it('delivers secrets to read-only services through secrets-init (Compose refuses env secrets there)', () => {
    const init = stack.services['secrets-init']!;
    for (const name of ['api', 'worker']) {
      const svc = stack.services[name]!;
      expect(svc['read_only']).toBe(true);
      expect(svc['secrets']).toBeUndefined();
      expect(svc['volumes']).toEqual([`${name}secrets:/run/secrets:ro`]);
      expect((svc['depends_on'] as Record<string, unknown>)['secrets-init']).toEqual({
        condition: 'service_completed_successfully',
      });
      // Chaque fichier attendu par le service est déposé par secrets-init
      for (const [k, v] of Object.entries(svc['environment'] as Record<string, string>)) {
        if (!k.endsWith('_FILE')) continue;
        const secret = v.replace('/run/secrets/', '');
        expect(init['secrets'] as string[]).toContain(secret);
        expect((init['entrypoint'] as string[])[2]).toContain(`/out/${name}/${secret}`);
      }
    }
    expect(init['network_mode']).toBe('none');
  });

  it('escapes $ so that Compose restores every configuration verbatim', () => {
    const unescape = (s: string) => s.replaceAll('$$', '$');
    const original = readFileSync(resolve(templates, 'postgres/docker-init.sh'), 'utf8');
    expect(stack.configs['docker_init']!.content).toContain('$$(secret');
    expect(unescape(stack.configs['docker_init']!.content)).toBe(original);
    for (const [name, c] of Object.entries(stack.configs))
      expect(c.content.replaceAll('$$', ''), name).not.toContain('$');
  });

  it('applies the backup schedule and the project label', () => {
    const env = stack.services['backup']!['environment'] as Record<string, string>;
    expect(env['BACKUP_INTERVAL_SECONDS']).toBe(String(12 * 3600));
    expect(env['BACKUP_RETENTION_DAYS']).toBe('30');
    expect(stack.configs['alloy']!.content).toContain('com.docker.compose.project=ghr');
    expect(stack.configs['backup_loop']!.content).toContain('--restore');
  });

  it('without SMTP: e-mails disabled and alerts kept in the interface', () => {
    const s = renderStack({ ...base, smtp: null }, templates) as Stack;
    expect((s.services['api']!['environment'] as Record<string, string>)['MAIL_TRANSPORT']).toBe(
      'disabled',
    );
    expect(alertmanagerConfig({ ...base, smtp: null })).not.toContain('email_configs');
  });
});

describe('generated stack (Windows workstation)', () => {
  const stack = renderStack(local, templates) as Stack;

  it('binds to the loopback, uses the internal CA and Mailpit', () => {
    expect(stack.services['caddy']!['ports']).toEqual(['127.0.0.1:443:443', '127.0.0.1:80:80']);
    expect(caddyfile(local)).toContain('tls internal');
    expect(caddyfile(local)).toContain('mail.hr.localhost {');
    expect(stack.services['mailpit']!['ports']).toBeUndefined();
    expect(caddyfile(base)).not.toContain('mailpit');
    expect(stack.services['mailpit']).toBeDefined();
    expect(
      (stack.services['api']!['environment'] as Record<string, string>)['MAIL_SMTP_HOST'],
    ).toBe('mailpit');
    expect(alertmanagerConfig(local)).toContain("smtp_smarthost: 'mailpit:1025'");
  });

  it('provisions every Grafana dashboard', () => {
    const grafana = stack.services['grafana']!['configs'] as { target: string }[];
    expect(
      grafana.filter((c) => c.target.startsWith('/var/lib/grafana/dashboards/')).length,
    ).toBeGreaterThanOrEqual(4);
  });
});
