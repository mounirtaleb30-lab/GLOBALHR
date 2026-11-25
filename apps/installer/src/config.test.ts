import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Store } from './config.js';

describe('installation state store', () => {
  const dirs: string[] = [];
  const store = () => {
    const dir = mkdtempSync(join(tmpdir(), 'ghr-store-'));
    dirs.push(dir);
    return new Store(dir);
  };
  afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

  it('starts empty and keeps the last 100 history entries, newest first', () => {
    const s = store();
    expect(s.state()).toMatchObject({ config: null, installedVersion: null, history: [] });
    for (let i = 0; i < 105; i++)
      s.record({ action: 'backup', outcome: 'success', detail: String(i) });
    expect(s.state().history).toHaveLength(100);
    expect(s.state().history[0]!.detail).toBe('104');
  });

  it('stores secrets apart, owner-only on POSIX', () => {
    const s = store();
    s.saveSecrets({ postgres_password: 'x'.repeat(32) });
    expect(s.secrets()).toEqual({ postgres_password: 'x'.repeat(32) });
    expect(JSON.stringify(s.state())).not.toContain('x'.repeat(32));
    if (process.platform !== 'win32')
      expect(statSync(join(s.dir, 'secrets.json')).mode & 0o777).toBe(0o600);
  });

  it('tolerates empty files and purges everything on full uninstall', () => {
    const s = store();
    writeFileSync(join(s.dir, 'state.json'), '');
    expect(s.state().history).toEqual([]);
    s.saveSecrets({ a: 'b' });
    s.record({ action: 'install', outcome: 'success' });
    writeFileSync(join(s.dir, 'compose.json'), '{}');
    s.purge();
    for (const f of ['state.json', 'secrets.json', 'compose.json'])
      expect(existsSync(join(s.dir, f))).toBe(false);
    expect(s.secrets()).toEqual({});
  });
});
