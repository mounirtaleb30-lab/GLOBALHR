import { resolve4 } from 'node:dns/promises';
import { createServer } from 'node:net';
import { freemem, totalmem } from 'node:os';
import { run } from './docker.js';

/**
 * Vérifications préalables (ADR-081). Chaque contrôle renvoie un statut, un code stable
 * (traduit par l'interface) et des valeurs mesurées — jamais de secret.
 */
export type CheckStatus = 'ok' | 'warning' | 'error';
export interface Check {
  code: string;
  status: CheckStatus;
  values?: Record<string, string | number>;
}

const GIB = 1024 ** 3;

export async function dockerInfo(): Promise<{
  server: string | null;
  compose: string | null;
  memGiB: number | null;
  cpus: number | null;
  os: string | null;
}> {
  const info = await run('docker', [
    'info',
    '--format',
    '{{.ServerVersion}}|{{.MemTotal}}|{{.NCPU}}|{{.OperatingSystem}}',
  ]);
  const compose = await run('docker', ['compose', 'version', '--short']);
  if (info.code !== 0) return { server: null, compose: null, memGiB: null, cpus: null, os: null };
  const [server, mem, cpus, os] = info.stdout.trim().split('|');
  return {
    server: server ?? null,
    compose: compose.code === 0 ? compose.stdout.trim() : null,
    memGiB: mem ? Math.round((Number(mem) / GIB) * 10) / 10 : null,
    cpus: cpus ? Number(cpus) : null,
    os: os ?? null,
  };
}

/** Port libre sur l'adresse (le conteneur de la pile pourra l'occuper) */
export function portFree(port: number, host: string): Promise<boolean> {
  return new Promise((done) => {
    const server = createServer();
    server.once('error', () => done(false));
    server.once('listening', () => server.close(() => done(true)));
    server.listen(port, host);
  });
}

/** Adresse IP publique de cette machine (pour vérifier que le domaine pointe vers elle) */
async function publicIp(): Promise<string | null> {
  try {
    const res = await fetch('https://api.ipify.org', { signal: AbortSignal.timeout(5000) });
    return res.ok ? (await res.text()).trim() : null;
  } catch {
    return null;
  }
}

export async function prerequisites(input: {
  mode: 'prod' | 'local';
  domain?: string;
  /** Ports vérifiés depuis l'hôte (poste local) ; dans le conteneur, Docker les vérifie */
  checkPorts: boolean;
}): Promise<Check[]> {
  const checks: Check[] = [];
  const docker = await dockerInfo();
  checks.push(
    docker.server
      ? { code: 'DOCKER', status: 'ok', values: { version: docker.server } }
      : { code: 'DOCKER', status: 'error' },
  );
  checks.push(
    docker.compose
      ? { code: 'COMPOSE', status: 'ok', values: { version: docker.compose } }
      : { code: 'COMPOSE', status: 'error' },
  );
  if (docker.memGiB !== null) {
    // Pile complète : ~3 Go au repos ; 8 Go conseillés (mesuré, ADR-080)
    checks.push({
      code: 'MEMORY',
      status: docker.memGiB >= 7 ? 'ok' : docker.memGiB >= 3.5 ? 'warning' : 'error',
      values: { gib: docker.memGiB, recommended: 8 },
    });
    checks.push({
      code: 'CPUS',
      status: (docker.cpus ?? 0) >= 2 ? 'ok' : 'warning',
      values: { cpus: docker.cpus ?? 0 },
    });
  }
  const disk = await run('docker', ['system', 'df', '--format', '{{.Type}}|{{.Size}}']);
  checks.push({ code: 'DISK', status: disk.code === 0 ? 'ok' : 'warning' });
  if (input.checkPorts) {
    for (const port of [80, 443]) {
      checks.push({
        code: 'PORT',
        status: (await portFree(port, '127.0.0.1')) ? 'ok' : 'error',
        values: { port },
      });
    }
  }
  if (input.mode === 'prod' && input.domain) {
    const resolved = await resolve4(input.domain).catch((): string[] => []);
    const ip = await publicIp();
    checks.push({
      code: 'DNS',
      status: !resolved.length ? 'error' : ip && !resolved.includes(ip) ? 'warning' : 'ok',
      values: { domain: input.domain, resolved: resolved.join(', ') || '—', server: ip ?? '?' },
    });
  }
  checks.push({
    code: 'HOST_MEMORY',
    status: freemem() / GIB > 1 ? 'ok' : 'warning',
    values: {
      freeGiB: Math.round((freemem() / GIB) * 10) / 10,
      totalGiB: Math.round(totalmem() / GIB),
    },
  });
  return checks;
}
