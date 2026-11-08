import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  api,
  apiBlob,
  fileNameOf,
  query,
  realmOf,
  setReauthHandler,
  setSessionLostHandler,
} from './api-client';

const json = (status: number, body: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const headersOf = (mock: ReturnType<typeof vi.fn>, i: number) =>
  (mock.mock.calls[i] as unknown as [string, { headers: Record<string, string> }])[1].headers;

afterEach(() => {
  vi.unstubAllGlobals();
  for (const name of ['ghr_csrf', 'ghr_tcsrf']) {
    document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  }
});

describe('realmOf()', () => {
  it('distingue l’espace éditeur des routes des utilisateurs clients', () => {
    expect(realmOf('/api/v1/platform/tenants')).toBe('platform');
    expect(realmOf('/api/v1/iam/users')).toBe('tenant');
    expect(realmOf('/api/v1/auth/login')).toBe('tenant');
  });
});

describe('api()', () => {
  it('envoie le jeton anti-CSRF de l’espace visé, sur les écritures uniquement', async () => {
    document.cookie = 'ghr_csrf=platform-token; path=/';
    document.cookie = 'ghr_tcsrf=tenant-token; path=/';
    const fetchMock = vi.fn(async () => json(200, { ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    await api('/api/v1/platform/x');
    await api('/api/v1/platform/x', { method: 'POST', body: {} });
    await api('/api/v1/iam/users', { method: 'POST', body: {} });
    expect(headersOf(fetchMock, 0)['x-csrf-token']).toBeUndefined();
    expect(headersOf(fetchMock, 1)['x-csrf-token']).toBe('platform-token');
    expect(headersOf(fetchMock, 2)['x-csrf-token']).toBe('tenant-token');
  });

  it('renouvelle la session UNE seule fois pour des requêtes concurrentes, puis les rejoue', async () => {
    let refreshed = false;
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/auth/refresh')) {
        await new Promise((r) => setTimeout(r, 10));
        refreshed = true;
        return json(204, undefined);
      }
      return refreshed ? json(200, { url }) : json(401, { code: 'SESSION_EXPIRED' });
    });
    vi.stubGlobal('fetch', fetchMock);

    const results = await Promise.all([
      api<{ url: string }>('/api/v1/platform/a'),
      api<{ url: string }>('/api/v1/platform/b'),
      api<{ url: string }>('/api/v1/platform/c'),
    ]);
    expect(results.map((r) => r.url)).toEqual([
      '/api/v1/platform/a',
      '/api/v1/platform/b',
      '/api/v1/platform/c',
    ]);
    const refreshCalls = fetchMock.mock.calls
      .map(([u]) => String(u))
      .filter((u) => u.endsWith('/auth/refresh'));
    expect(refreshCalls).toEqual(['/api/v1/platform/auth/refresh']);
  });

  it('renouvelle une session client sur la route de l’espace client', async () => {
    let refreshed = false;
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/auth/refresh')) {
        refreshed = true;
        return json(204, undefined);
      }
      return refreshed ? json(200, {}) : json(401, { code: 'SESSION_EXPIRED' });
    });
    vi.stubGlobal('fetch', fetchMock);
    await api('/api/v1/account/me');
    expect(fetchMock.mock.calls.map(([u]) => String(u))).toContain('/api/v1/auth/refresh');
  });

  it('signale la perte de session à l’espace concerné quand le renouvellement échoue', async () => {
    const platformLost = vi.fn();
    const tenantLost = vi.fn();
    setSessionLostHandler(platformLost, 'platform');
    setSessionLostHandler(tenantLost, 'tenant');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(401, { code: 'SESSION_EXPIRED' })));
    await expect(api('/api/v1/iam/users')).rejects.toBeInstanceOf(ApiError);
    expect(tenantLost).toHaveBeenCalledOnce();
    expect(platformLost).not.toHaveBeenCalled();
  });

  it('demande une ré-authentification sur REAUTH_REQUIRED puis rejoue la requête', async () => {
    let confirmed = false;
    const fetchMock = vi.fn(async () =>
      confirmed ? json(200, { done: true }) : json(403, { code: 'REAUTH_REQUIRED' }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const handler = vi.fn(async () => {
      confirmed = true;
      return true;
    });
    setReauthHandler(handler, 'tenant');
    const [a, b] = await Promise.all([
      api<{ done: boolean }>('/api/v1/iam/roles', { method: 'POST', body: {} }),
      api<{ done: boolean }>('/api/v1/iam/security-policy', { method: 'PUT', body: {} }),
    ]);
    expect(a.done && b.done).toBe(true);
    expect(handler).toHaveBeenCalledOnce(); // une seule demande pour des requêtes simultanées
    setReauthHandler(undefined, 'tenant');
  });

  it('conserve l’erreur si la ré-authentification est annulée', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(403, { code: 'REAUTH_REQUIRED' })));
    setReauthHandler(async () => false, 'tenant');
    await expect(api('/api/v1/iam/roles', { method: 'POST' })).rejects.toMatchObject({
      code: 'REAUTH_REQUIRED',
    });
    setReauthHandler(undefined, 'tenant');
  });

  it('expose le code d’erreur stable et le détail RFC 9457', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          json(422, { code: 'LICENSE_QUOTA_EXCEEDED', detail: 'User quota reached (3).' }),
        ),
    );
    const error = (await api('/api/x', { method: 'POST' }).catch((e: unknown) => e)) as ApiError;
    expect(error).toMatchObject({
      status: 422,
      code: 'LICENSE_QUOTA_EXCEEDED',
      detail: 'User quota reached (3).',
    });
  });

  it('ne tente pas de renouvellement sur les routes de connexion', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(401, { code: 'INVALID_CREDENTIALS' }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(api('/api/login', { method: 'POST', noRefresh: true })).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});

describe('fichiers (ADR-055)', () => {
  it('envoie un fichier en binaire brut, avec le jeton anti-CSRF', async () => {
    document.cookie = 'ghr_tcsrf=tenant-token; path=/';
    const fetchMock = vi.fn(async () => json(201, { ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    const file = new Blob(['%PDF-1.4']);
    await api('/api/v1/employees/e/documents', {
      method: 'POST',
      file,
      headers: { 'X-File-Name': 'a.pdf' },
    });
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.body).toBe(file);
    expect(headersOf(fetchMock, 0)).toMatchObject({
      'Content-Type': 'application/octet-stream',
      'X-File-Name': 'a.pdf',
      'x-csrf-token': 'tenant-token',
    });
  });

  it('télécharge un contenu binaire avec son nom (forme encodée prioritaire)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response('data', {
            status: 200,
            headers: {
              'Content-Disposition':
                'attachment; filename="contrat sign_.pdf"; filename*=UTF-8\'\'contrat%20sign%C3%A9.pdf',
            },
          }),
      ),
    );
    const { blob, fileName } = await apiBlob('/api/v1/employees/e/documents/d/content');
    expect(fileName).toBe('contrat signé.pdf');
    expect(await blob.text()).toBe('data');
    expect(fileNameOf('inline; filename="photo.jpg"', 'x')).toBe('photo.jpg');
    expect(fileNameOf(null, 'document')).toBe('document');
  });
});

describe('query()', () => {
  it('ignore les paramètres vides', () => {
    expect(query({ a: 'x', b: '', c: undefined, d: 0 })).toBe('?a=x&d=0');
    expect(query({})).toBe('');
  });
});
