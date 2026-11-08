import type { Readiness } from '@ghr/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '@/messages/fr.json';
import { ApiUnreachableError, fetchReadiness, formatDuration } from './fetch-readiness';
import { SystemStatus } from './system-status';

const readiness = (overrides: Partial<Readiness> = {}): Readiness => ({
  status: 'ok',
  version: '0.1.0',
  uptimeSeconds: 3725,
  checkedAt: '2026-11-05T10:00:00.000Z',
  checks: {
    database: { status: 'up', latencyMs: 4 },
    migrations: { status: 'up', message: '3 migrations applied' },
    redis: { status: 'not_configured' },
    storage: { status: 'up', latencyMs: 3 },
    antivirus: { status: 'not_configured', message: 'Antivirus disabled' },
  },
  ...overrides,
});

function mockFetch(status: number, body: unknown) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status })));
}

function renderStatus() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="fr" messages={messages} timeZone="Africa/Casablanca">
        <SystemStatus />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('fetchReadiness', () => {
  it('accepte une réponse 503 valide (API joignable, composant indisponible)', async () => {
    mockFetch(
      503,
      readiness({
        status: 'down',
        checks: { ...readiness().checks, database: { status: 'down' } },
      }),
    );
    await expect(fetchReadiness()).resolves.toMatchObject({ status: 'down' });
  });

  it('signale une API injoignable en cas d’erreur réseau', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
    await expect(fetchReadiness()).rejects.toBeInstanceOf(ApiUnreachableError);
  });

  it('rejette une réponse non conforme au contrat', async () => {
    mockFetch(200, { hello: 'world' });
    await expect(fetchReadiness()).rejects.toBeInstanceOf(ApiUnreachableError);
  });
});

describe('formatDuration', () => {
  it('formate une durée en heures et minutes', () => {
    expect(formatDuration(3725, 'fr')).toMatch(/1\s*h.*2\s*min/);
  });
});

describe('<SystemStatus />', () => {
  it('affiche l’état réel des composants', async () => {
    mockFetch(200, readiness());
    renderStatus();
    expect(await screen.findByText('Tous les systèmes sont opérationnels')).toBeTruthy();
    expect(screen.getByText('Base de données PostgreSQL')).toBeTruthy();
    expect(screen.getByText('3 migrations applied')).toBeTruthy();
    // Redis et antivirus non configurés ; stockage des documents opérationnel
    expect(screen.getAllByText('Non configuré')).toHaveLength(2);
    expect(screen.getByText('Stockage des documents (S3 / MinIO)')).toBeTruthy();
    expect(screen.getByText('Antivirus disabled')).toBeTruthy();
    expect(screen.getByText('Version 0.1.0')).toBeTruthy();
  });

  it('indique une API injoignable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
    renderStatus();
    expect(await screen.findByText('API injoignable')).toBeTruthy();
  });
});
