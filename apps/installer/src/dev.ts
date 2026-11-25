import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run, type LineSink } from './docker.js';

/**
 * Poste de développeur (ADR-081) : étapes exécutées SUR L'HÔTE, dans le dépôt cloné. Chaque
 * étape sait dire si elle est déjà faite et n'écrase JAMAIS une configuration existante
 * (.env, coffre, base) : sur un poste déjà configuré, l'assistant ne fait que vérifier.
 */
export type DevStepId = 'tools' | 'packages' | 'env' | 'deps' | 'database' | 'hooks' | 'verify';

export interface DevStep {
  id: DevStepId;
  done: boolean;
  /** Détails mesurés (versions, éléments présents) — aucun secret */
  values: Record<string, string>;
}

const isWindows = process.platform === 'win32';
/** pnpm et winget sont des scripts .cmd sous Windows : exécutés via cmd sans interpolation */
const tool = (name: string, args: string[]) =>
  isWindows && name !== 'git' && name !== 'docker' && name !== 'node'
    ? { command: 'cmd.exe', args: ['/d', '/s', '/c', name, ...args] }
    : { command: name, args };

const PASSWORD_ROLES = ['OWNER', 'APP', 'WORKER', 'BACKUP', 'PLATFORM'] as const;
export const DEV_PG_PORT = '5433';

/** Versions minimales attendues */
export const REQUIRED = { node: 24, pnpm: 12 } as const;

export const majorOf = (version: string) => Number(/(\d+)\./.exec(version)?.[1] ?? 0);

/**
 * .env d'un nouveau poste à partir de .env.example : base PostgreSQL du poste (Docker, port
 * 5433) et mots de passe générés. Les secrets passent ensuite dans le coffre (`secrets migrate`).
 */
export function envFromExample(example: string, passwords: Record<string, string>): string {
  let text = example.replaceAll('__PG_HOST__', '127.0.0.1').replaceAll('__PG_PORT__', DEV_PG_PORT);
  for (const role of PASSWORD_ROLES) {
    const value = passwords[`GHR_${role}_PASSWORD`]!;
    text = text.replaceAll(`__GHR_${role}_PASSWORD__`, encodeURIComponent(value));
    text = text.replace(
      new RegExp(`^GHR_${role}_PASSWORD=.*$`, 'm'),
      `GHR_${role}_PASSWORD=${value}`,
    );
  }
  return text
    .replace(/^ALLOW_REMOTE_DATABASE=.*$/m, 'ALLOW_REMOTE_DATABASE=false')
    .replace(/^SWAGGER_ENABLED=.*$/m, 'SWAGGER_ENABLED=true');
}

export class DevSetup {
  constructor(readonly root: string) {}

  private exec(name: string, args: string[], log?: LineSink, timeoutMs?: number) {
    const t = tool(name, args);
    return run(t.command, t.args, {
      cwd: this.root,
      ...(log ? { onLine: log } : {}),
      ...(timeoutMs ? { timeoutMs } : {}),
    });
  }

  private async version(name: string, args = ['--version']): Promise<string | null> {
    const r = await this.exec(name, args);
    return r.code === 0 ? (/\d+\.\d+(\.\d+)?/.exec(r.stdout)?.[0] ?? r.stdout.trim()) : null;
  }

  private async vaultNames(): Promise<string[]> {
    const r = await this.exec('pnpm', ['--silent', 'secrets', 'list']);
    return r.code === 0
      ? r.stdout
          .split(/\r?\n/)
          .map((l) => l.trim().replace(/^[-•*]\s*/, ''))
          .filter((l) => /^[A-Z][A-Z0-9_]+$/.test(l))
      : [];
  }

  async status(): Promise<DevStep[]> {
    const [git, node, pnpm, docker] = await Promise.all([
      this.version('git'),
      Promise.resolve(process.versions.node),
      this.version('pnpm'),
      this.version('docker', ['version', '--format', '{{.Server.Version}}']),
    ]);
    const packages = existsSync(join(this.root, 'node_modules/.pnpm'));
    const env = existsSync(join(this.root, '.env'));
    const vault = packages ? await this.vaultNames() : [];
    const ps = docker
      ? await run('docker', [
          'ps',
          '--filter',
          'label=com.docker.compose.project=ghr-dev',
          '--format',
          '{{.Names}}',
        ])
      : null;
    const running = ps?.stdout.split(/\r?\n/).filter(Boolean) ?? [];
    const hooks = await this.exec('git', ['config', '--get', 'core.hooksPath']);
    const toolsOk =
      !!git &&
      majorOf(`${node}.`) >= REQUIRED.node &&
      majorOf(`${pnpm ?? '0'}.`) >= REQUIRED.pnpm &&
      !!docker;
    return [
      {
        id: 'tools',
        done: toolsOk,
        values: { git: git ?? '—', node, pnpm: pnpm ?? '—', docker: docker ?? '—' },
      },
      { id: 'packages', done: packages, values: {} },
      {
        id: 'env',
        done:
          env &&
          (vault.includes('AUTH_JWT_PRIVATE_KEY') ||
            /^AUTH_JWT_PRIVATE_KEY=.{80,}$/m.test(
              env ? readFileSync(join(this.root, '.env'), 'utf8') : '',
            )),
        values: { vault: String(vault.length) },
      },
      { id: 'deps', done: running.length >= 4, values: { running: running.join(', ') || '—' } },
      { id: 'database', done: false, values: {} },
      { id: 'hooks', done: hooks.stdout.trim() === '.githooks', values: {} },
      { id: 'verify', done: false, values: {} },
    ];
  }

  /** Commande winget d'installation d'un outil manquant (Windows) */
  static wingetId(name: 'git' | 'docker'): string {
    return name === 'git' ? 'Git.Git' : 'Docker.DockerDesktop';
  }

  async installTool(name: 'git' | 'docker', log: LineSink): Promise<boolean> {
    if (!isWindows) {
      log('Installation automatique disponible sous Windows (winget) seulement');
      return false;
    }
    const r = await this.exec(
      'winget',
      [
        'install',
        '--id',
        DevSetup.wingetId(name),
        '-e',
        '--accept-source-agreements',
        '--accept-package-agreements',
      ],
      log,
      30 * 60_000,
    );
    return r.code === 0;
  }

  async runStep(
    id: DevStepId,
    log: LineSink,
    options: { localDatabase?: boolean } = {},
  ): Promise<void> {
    const must = async (name: string, args: string[], timeoutMs = 30 * 60_000) => {
      log(`> ${name} ${args.join(' ')}`);
      const r = await this.exec(name, args, log, timeoutMs);
      if (r.code !== 0) throw new Error(`${name} ${args[0] ?? ''} (code ${r.code})`);
    };
    switch (id) {
      case 'tools': {
        const [step] = await this.status();
        for (const [k, v] of Object.entries(step!.values)) log(`${k} : ${v}`);
        if (!step!.done) throw new Error('TOOLS_MISSING');
        return;
      }
      case 'packages':
        await must('pnpm', ['install', '--frozen-lockfile']);
        await must('pnpm', ['--filter', '@ghr/server-kit', 'build']);
        return;
      case 'env': {
        const envFile = join(this.root, '.env');
        if (existsSync(envFile)) {
          log('.env existant : conservé tel quel');
        } else {
          const passwords = Object.fromEntries(
            PASSWORD_ROLES.map((r) => [`GHR_${r}_PASSWORD`, randomBytes(24).toString('base64url')]),
          );
          writeFileSync(
            envFile,
            envFromExample(readFileSync(join(this.root, '.env.example'), 'utf8'), passwords),
            {
              mode: 0o600,
            },
          );
          log('.env créé depuis .env.example (PostgreSQL du poste : 127.0.0.1:5433)');
        }
        // Clés de l'application (jamais remplacées si présentes), puis secrets → coffre chiffré
        const vault = await this.vaultNames();
        if (!vault.includes('AUTH_JWT_PRIVATE_KEY'))
          await must('node', ['infra/scripts/generate-secrets.mjs', '.env']);
        await must('pnpm', ['--silent', 'secrets', 'migrate']);
        return;
      }
      case 'deps':
        await must('pnpm', ['dev:deps', '--configure', ...(options.localDatabase ? ['--db'] : [])]);
        return;
      case 'database':
        if (options.localDatabase) {
          log('Attente de PostgreSQL (port 5433)');
          for (let i = 0; i < 60; i++) {
            const r = await run('docker', [
              'exec',
              'ghr-dev-postgres-1',
              'pg_isready',
              '-U',
              'postgres',
              '-d',
              'ghr_dev',
            ]);
            if (r.code === 0) break;
            await new Promise((d) => setTimeout(d, 2000));
          }
        }
        await must('pnpm', ['db:generate']);
        await must('pnpm', ['db:sync']);
        return;
      case 'hooks':
        await must('pnpm', ['hooks:install']);
        return;
      case 'verify':
        await must('pnpm', ['typecheck'], 60 * 60_000);
        await must('pnpm', ['secrets:scan']);
        log('Poste prêt : pnpm dev');
        return;
    }
  }
}
