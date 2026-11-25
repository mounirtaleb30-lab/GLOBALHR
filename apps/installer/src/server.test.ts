import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Access, Jobs, createInstallerServer, newCode } from './server.js';

describe('one-time access code', () => {
  it('opens one session per code, then refuses it', () => {
    const codes: string[] = [];
    const access = new Access((c) => codes.push(c));
    const code = codes[0]!;
    expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const token = access.exchange(code.toLowerCase().replaceAll('-', ' '), 10_000);
    expect(token).toBeTruthy();
    expect(access.check(token!, 11_000)).toBe(true);
    expect(access.exchange(code, 20_000)).toBeNull();
  });

  it('issues a new code after 5 wrong attempts and throttles guessing', () => {
    const codes: string[] = [];
    const access = new Access((c) => codes.push(c));
    expect(access.exchange(codes[0]!.replace(/./, 'Z'), 1_000)).toBeNull();
    // Moins d'une seconde après : refusé sans même comparer
    expect(access.exchange(codes[0]!, 1_500)).toBeNull();
    for (let i = 1; i <= 5; i++) access.exchange('AAAA-AAAA-AAAA', 1_000 + i * 2_000);
    expect(codes).toHaveLength(2);
    expect(access.exchange(codes[0]!, 60_000)).toBeNull();
    expect(access.exchange(codes[1]!, 62_000)).toBeTruthy();
  });

  it('expires idle sessions', () => {
    const codes: string[] = [];
    const access = new Access((c) => codes.push(c));
    const token = access.exchange(codes[0]!, 1_000)!;
    expect(access.check(token, 1_000 + 61 * 60_000)).toBe(false);
  });

  it('draws distinct codes', () => {
    expect(new Set(Array.from({ length: 50 }, newCode)).size).toBe(50);
  });
});

describe('jobs', () => {
  it('runs one operation at a time and hands a sensitive result over once', async () => {
    const jobs = new Jobs();
    const job = jobs.start('superadmin', async (log) => {
      log('Compte créé');
      return { temporaryPassword: 'x' };
    });
    expect(() => jobs.start('backup', async () => undefined)).toThrow('JOB_RUNNING');
    await new Promise((r) => setTimeout(r, 10));
    expect(job.status).toBe('success');
    expect(JSON.stringify(jobs.view(job))).not.toContain('temporaryPassword');
    expect(jobs.takeResult(job)).toEqual({ temporaryPassword: 'x' });
    expect(jobs.takeResult(job)).toBeNull();
  });
});

describe('installer HTTP server', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ghr-installer-test-'));
  const announced: string[] = [];
  let base = '';
  let close: () => void = () => undefined;

  beforeAll(async () => {
    process.env['GHR_STATE_DIR'] = dir;
    const { server } = createInstallerServer({
      mode: 'prod',
      host: '127.0.0.1',
      port: 0,
      tls: null,
      uiDir: resolve(import.meta.dirname, '../ui'),
      templatesDir: resolve(import.meta.dirname, '../../../infra'),
      repoRoot: resolve(import.meta.dirname, '../../..'),
      installerVersion: '1.4.2',
      defaultRegistry: 'ghcr.io/acme',
      announce: (l) => announced.push(...l),
      idleExitMinutes: null,
      initialCode: 'TEST-CODE-2345',
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => server.close();
  });
  afterAll(() => {
    close();
    delete process.env['GHR_STATE_DIR'];
    rmSync(dir, { recursive: true, force: true });
  });

  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-GHR-Installer': '1', ...headers },
      body: JSON.stringify(body),
    });

  it('serves the interface with strict security headers, without path traversal', async () => {
    const res = await fetch(`${base}/`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect((await fetch(`${base}/..%2Fpackage.json`)).status).toBe(404);
    expect((await fetch(`${base}/i18n/ar.json`)).status).toBe(200);
  });

  it('announces the access code in the terminal', () => {
    expect(announced.join('\n')).toContain('TEST-CODE-2345');
  });

  it('refuses everything before the code is exchanged', async () => {
    const state = (await (await fetch(`${base}/api/state`)).json()) as Record<string, unknown>;
    expect(state).toEqual({ authenticated: false, mode: 'prod', installerVersion: '1.4.2' });
    expect((await fetch(`${base}/api/status`)).status).toBe(401);
    expect((await post('/api/install', {})).status).toBe(401);
  });

  it('exchanges the code for an HttpOnly session and enforces CSRF protections', async () => {
    expect(
      (await fetch(`${base}/api/session`, { method: 'POST', body: '{"code":"TEST-CODE-2345"}' }))
        .status,
    ).toBe(403);
    const res = await post('/api/session', { code: 'TEST-CODE-2345' });
    expect(res.status).toBe(200);
    const cookie = res.headers.get('set-cookie')!;
    expect(cookie).toMatch(/HttpOnly; SameSite=Strict/);
    const session = cookie.split(';')[0]!;

    await new Promise((r) => setTimeout(r, 1_100));
    expect((await post('/api/session', { code: 'TEST-CODE-2345' })).status).toBe(401);

    const state = (await (
      await fetch(`${base}/api/state`, { headers: { cookie: session } })
    ).json()) as Record<string, unknown>;
    expect(state['authenticated']).toBe(true);
    expect(state['state']).toMatchObject({ installedVersion: null, config: null });

    const noHeader = await fetch(`${base}/api/install`, {
      method: 'POST',
      headers: { cookie: session },
      body: '{}',
    });
    expect(noHeader.status).toBe(403);
    expect(
      (await post('/api/install', {}, { cookie: session, Origin: 'https://evil.example' })).status,
    ).toBe(403);

    const invalid = await post(
      '/api/install',
      { domain: 'x', adminEmail: 'ops@exemple.ma' },
      { cookie: session },
    );
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ field: 'domain' });

    expect((await post('/api/update', { version: '1.5.0' }, { cookie: session })).status).toBe(202);
  });
});
