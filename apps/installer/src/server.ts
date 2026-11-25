import { randomBytes, randomInt, timingSafeEqual, X509Certificate } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer as createHttp, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer as createHttps } from 'node:https';
import { extname, join, normalize, sep } from 'node:path';
import { Store } from './config.js';
import { DevSetup, type DevStepId } from './dev.js';
import { Ops, OpError } from './ops.js';
import {
  ValidationError,
  parseBackupName,
  parseEmail,
  parseInstall,
  parseName,
  parseReconfigure,
  parseVersion,
} from './validate.js';

/**
 * Serveur de l'assistant (ADR-081).
 *  - Accès : CODE À USAGE UNIQUE affiché dans le terminal, échangé contre un cookie de session
 *    HttpOnly / SameSite=Strict ; 5 essais faux → nouveau code (affiché dans le terminal).
 *  - Requêtes d'écriture : en-tête `X-GHR-Installer` obligatoire et origine vérifiée (CSRF).
 *  - Exposé (serveur distant) : HTTPS par certificat auto-signé éphémère dont l'empreinte est
 *    affichée, arrêt sur « Terminer » ou après 60 min d'inactivité.
 *  - Une opération à la fois ; journal diffusé en direct (SSE), sans aucun secret.
 */
export type ServerMode = 'prod' | 'local' | 'dev';

export interface ServerOptions {
  mode: ServerMode;
  host: string;
  port: number;
  tls: { key: string; cert: string } | null;
  uiDir: string;
  templatesDir: string;
  repoRoot: string;
  installerVersion: string;
  defaultRegistry: string;
  /** Affichage dans le terminal (codes d'accès) */
  announce: (lines: string[]) => void;
  idleExitMinutes: number | null;
  initialCode?: string;
}

// --- Accès par code à usage unique ------------------------------------------------------------

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const newCode = () =>
  Array.from({ length: 3 }, () =>
    Array.from({ length: 4 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join(''),
  ).join('-');
const normalizeCode = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, '');

export class Access {
  private code: string | null;
  private failures = 0;
  private lastAttempt = 0;
  private readonly sessions = new Map<string, { expires: number; idle: number }>();
  static readonly MAX_FAILURES = 5;
  static readonly SESSION_HOURS = 8;
  static readonly IDLE_MINUTES = 60;

  /**
   * @param initial code fourni par le script de démarrage (GHR_INSTALLER_CODE) pour ouvrir le
   *   navigateur directement (poste local) ; sinon un code est tiré
   */
  constructor(
    private readonly onCode: (code: string) => void,
    initial?: string,
  ) {
    this.code = initial && normalizeCode(initial).length >= 12 ? initial : newCode();
    onCode(this.code);
  }

  /** Échange du code contre une session ; null si refusé */
  exchange(input: string, now = Date.now()): string | null {
    // Une tentative par seconde au plus (essais automatisés)
    if (now - this.lastAttempt < 1000) return null;
    this.lastAttempt = now;
    const given = Buffer.from(normalizeCode(input));
    const expected = Buffer.from(
      this.code ? normalizeCode(this.code) : randomBytes(12).toString('hex'),
    );
    const ok =
      this.code !== null && given.length === expected.length && timingSafeEqual(given, expected);
    if (!ok) {
      this.failures += 1;
      if (this.failures >= Access.MAX_FAILURES) {
        this.failures = 0;
        this.code = newCode();
        this.onCode(this.code);
      }
      return null;
    }
    this.code = null; // usage unique
    this.failures = 0;
    const token = randomBytes(32).toString('base64url');
    this.sessions.set(token, {
      expires: now + Access.SESSION_HOURS * 3600_000,
      idle: now + Access.IDLE_MINUTES * 60_000,
    });
    return token;
  }

  check(token: string | undefined, now = Date.now()): boolean {
    if (!token) return false;
    const s = this.sessions.get(token);
    if (!s) return false;
    if (now > s.expires || now > s.idle) {
      this.sessions.delete(token);
      return false;
    }
    s.idle = now + Access.IDLE_MINUTES * 60_000;
    return true;
  }

  revoke(token: string | undefined) {
    if (token) this.sessions.delete(token);
  }

  /** Nouveau code (session perdue) : demandé depuis le terminal par Entrée */
  reissue() {
    this.code = newCode();
    this.failures = 0;
    this.onCode(this.code);
  }
}

// --- Opérations de longue durée ---------------------------------------------------------------

export interface Job {
  id: string;
  kind: string;
  status: 'running' | 'success' | 'failure';
  startedAt: string;
  endedAt: string | null;
  lines: string[];
  error: string | null;
  detail: string | null;
  /** Résultat sensible (mot de passe temporaire) : remis UNE fois puis effacé */
  secretResult: unknown;
  hasSecretResult: boolean;
  listeners: Set<(event: string, data: unknown) => void>;
}

export class Jobs {
  private readonly jobs = new Map<string, Job>();
  current: Job | null = null;

  start(kind: string, fn: (log: (line: string) => void) => Promise<unknown>): Job {
    if (this.current?.status === 'running') throw new OpError('JOB_RUNNING');
    const job: Job = {
      id: randomBytes(8).toString('hex'),
      kind,
      status: 'running',
      startedAt: new Date().toISOString(),
      endedAt: null,
      lines: [],
      error: null,
      detail: null,
      secretResult: null,
      hasSecretResult: false,
      listeners: new Set(),
    };
    const emit = (event: string, data: unknown) => job.listeners.forEach((l) => l(event, data));
    const log = (line: string) => {
      const entry = `${new Date().toISOString().slice(11, 19)} ${line}`.slice(0, 2000);
      job.lines.push(entry);
      if (job.lines.length > 5000) job.lines.splice(0, job.lines.length - 5000);
      emit('line', entry);
    };
    this.jobs.set(job.id, job);
    this.current = job;
    void fn(log)
      .then((result) => {
        job.status = 'success';
        if (result !== undefined && result !== null) {
          job.secretResult = result;
          job.hasSecretResult = true;
        }
      })
      .catch((error: unknown) => {
        job.status = 'failure';
        job.error =
          error instanceof OpError
            ? error.code
            : error instanceof ValidationError
              ? error.message
              : 'ERROR';
        job.detail =
          error instanceof OpError
            ? error.message === error.code
              ? null
              : error.message.slice(0, 500)
            : error instanceof Error && !(error instanceof ValidationError)
              ? error.message.slice(0, 500)
              : null;
        log(`✖ ${job.error}${job.detail ? ` — ${job.detail}` : ''}`);
      })
      .finally(() => {
        job.endedAt = new Date().toISOString();
        emit('end', { status: job.status, error: job.error });
      });
    return job;
  }

  get(id: string) {
    return this.jobs.get(id);
  }

  view(job: Job) {
    const { listeners: _l, secretResult: _s, ...rest } = job;
    return rest;
  }

  takeResult(job: Job): unknown {
    const r = job.secretResult;
    job.secretResult = null;
    job.hasSecretResult = false;
    return r;
  }
}

// --- HTTP ---------------------------------------------------------------------------------------

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cache-Control': 'no-store',
};

const COOKIE = 'ghr_installer';

function cookieOf(req: IncomingMessage): string | undefined {
  const header = req.headers.cookie ?? '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === COOKIE) return v.join('=');
  }
  return undefined;
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 64 * 1024) throw new ValidationError('body');
    chunks.push(chunk as Buffer);
  }
  if (!size) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    throw new ValidationError('body');
  }
}

function send(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
) {
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    ...headers,
  });
  res.end(JSON.stringify(body));
}

export function createInstallerServer(options: ServerOptions) {
  const access = new Access(
    (code) =>
      options.announce([
        '',
        `  Code d'accès (usage unique) / Access code / رمز الدخول :  ${code}`,
        '',
      ]),
    options.initialCode,
  );
  const jobs = new Jobs();
  const store = options.mode === 'dev' ? null : new Store();
  const ops = store ? new Ops(store, options.templatesDir, options.installerVersion) : null;
  const dev = options.mode === 'dev' ? new DevSetup(options.repoRoot) : null;
  let lastActivity = Date.now();
  const secure = !!options.tls;

  const serveStatic = (res: ServerResponse, urlPath: string) => {
    const rel = urlPath === '/' ? 'index.html' : decodeURIComponent(urlPath).replace(/^\/+/, '');
    const file = normalize(join(options.uiDir, rel));
    if (
      !file.startsWith(normalize(options.uiDir) + sep) ||
      !existsSync(file) ||
      !statSync(file).isFile()
    ) {
      send(res, 404, { error: 'NOT_FOUND' });
      return;
    }
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
    });
    res.end(readFileSync(file));
  };

  const requireOps = () => {
    if (!ops || !store) throw new OpError('WRONG_MODE');
    return { ops, store };
  };
  const requireDev = () => {
    if (!dev) throw new OpError('WRONG_MODE');
    return dev;
  };

  const publicState = () => {
    if (!store) return null;
    const s = store.state();
    return { ...s, history: s.history.slice(0, 50) };
  };

  type Handler = (req: IncomingMessage, res: ServerResponse, body: unknown) => Promise<void> | void;
  const routes: Record<string, Handler> = {
    'GET /api/state': (_req, res) =>
      send(res, 200, {
        authenticated: true,
        mode: options.mode,
        installerVersion: options.installerVersion,
        defaultRegistry: options.defaultRegistry,
        exposed: secure,
        state: publicState(),
        job: jobs.current ? jobs.view(jobs.current) : null,
      }),
    'POST /api/logout': (req, res) => {
      access.revoke(cookieOf(req));
      send(
        res,
        200,
        { ok: true },
        {
          'Set-Cookie': `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? '; Secure' : ''}`,
        },
      );
    },
    'POST /api/checks': async (_req, res, body) => {
      const { ops: o } = requireOps();
      const b = (body ?? {}) as Record<string, unknown>;
      const domain =
        typeof b['domain'] === 'string' && b['domain']
          ? b['domain'].trim().toLowerCase()
          : undefined;
      const checks = await o.checks({
        mode: options.mode as 'prod' | 'local',
        domain: domain ?? (options.mode === 'local' ? 'hr.localhost' : ''),
      });
      send(res, 200, { checks });
    },
    'POST /api/install': (_req, res, body) => {
      const { ops: o } = requireOps();
      const input = parseInstall(body, options.mode as 'prod' | 'local', {
        version: options.installerVersion,
        registry: options.defaultRegistry,
      });
      const job = jobs.start('install', (log) => o.install(input, log));
      send(res, 202, { jobId: job.id });
    },
    'POST /api/update': (_req, res, body) => {
      const { ops: o } = requireOps();
      const version = parseVersion(
        (body as Record<string, unknown>)['version'] ?? options.installerVersion,
      );
      const job = jobs.start('update', (log) => o.updateTo(version, log));
      send(res, 202, { jobId: job.id });
    },
    'POST /api/reconfigure': (_req, res, body) => {
      const { ops: o, store: s } = requireOps();
      const config = s.state().config;
      if (!config) throw new OpError('NOT_INSTALLED');
      const { patch, smtpPassword } = parseReconfigure(body, config);
      const job = jobs.start('reconfigure', (log) => o.reconfigure(patch, smtpPassword, log));
      send(res, 202, { jobId: job.id });
    },
    'GET /api/status': async (_req, res) => {
      const { ops: o } = requireOps();
      send(res, 200, { services: await o.services() });
    },
    'GET /api/backups': async (_req, res) => {
      const { ops: o } = requireOps();
      send(res, 200, { backups: await o.backups() });
    },
    'POST /api/backup': (_req, res) => {
      const { ops: o } = requireOps();
      const job = jobs.start('backup', async (log) => {
        await o.backupNow(log);
      });
      send(res, 202, { jobId: job.id });
    },
    'POST /api/restore': (_req, res, body) => {
      const { ops: o } = requireOps();
      const b = body as Record<string, unknown>;
      const name = parseBackupName(b['name']);
      if (b['confirm'] !== name) throw new ValidationError('confirm');
      const job = jobs.start('restore', (log) => o.restore(name, log));
      send(res, 202, { jobId: job.id });
    },
    'POST /api/superadmin': (_req, res, body) => {
      const { ops: o } = requireOps();
      const b = body as Record<string, unknown>;
      const reset = b['reset'] === true;
      const email = parseEmail(b['email']);
      const name = reset ? '' : parseName(b['name']);
      const job = jobs.start('superadmin', (log) =>
        o.createSuperAdmin({ email, name }, log, reset),
      );
      send(res, 202, { jobId: job.id });
    },
    'GET /api/diagnostic': async (_req, res) => {
      const { ops: o } = requireOps();
      const report = await o.diagnostic();
      send(res, 200, report, {
        'Content-Disposition': `attachment; filename="ghr-diagnostic-${new Date().toISOString().slice(0, 10)}.json"`,
      });
    },
    /**
     * Kit de récupération : clés SANS LESQUELLES les sauvegardes et les données chiffrées sont
     * irrécupérables si la machine est perdue (à conserver hors de la machine). Remis sur action
     * explicite seulement (POST), jamais journalisé ; la remise est tracée dans l'historique.
     */
    'POST /api/recovery-kit': (_req, res) => {
      const { store: s } = requireOps();
      const state = s.state();
      if (!state.config) throw new OpError('NOT_INSTALLED');
      const secrets = s.secrets();
      s.record({ action: 'recovery-kit', outcome: 'success' });
      send(
        res,
        200,
        {
          generatedAt: new Date().toISOString(),
          domain: state.config.domain,
          version: state.installedVersion,
          platform_encryption_key: secrets['platform_encryption_key'],
          backup_encryption_key: secrets['backup_encryption_key'],
          grafana_admin_password: secrets['grafana_admin_password'],
          note: 'docs/runbooks/README.md#restaurer-une-sauvegarde',
        },
        {
          'Content-Disposition': `attachment; filename="ghr-recovery-kit-${state.config.domain}.json"`,
        },
      );
    },
    'GET /api/local-ca': async (_req, res) => {
      const { ops: o } = requireOps();
      const pem = await o.localRootCertificate();
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        'Content-Type': 'application/x-pem-file',
        'Content-Disposition': 'attachment; filename="ghr-local-root.crt"',
      });
      res.end(pem);
    },
    'POST /api/uninstall': (_req, res, body) => {
      const { ops: o } = requireOps();
      const b = body as Record<string, unknown>;
      if (b['confirm'] !== 'ghr') throw new ValidationError('confirm');
      const keepData = b['keepData'] !== false;
      const job = jobs.start('uninstall', (log) => o.uninstall(keepData, log));
      send(res, 202, { jobId: job.id });
    },
    'GET /api/dev/status': async (_req, res) => {
      send(res, 200, { steps: await requireDev().status() });
    },
    'POST /api/dev/step': (_req, res, body) => {
      const d = requireDev();
      const b = body as Record<string, unknown>;
      const ids: DevStepId[] = ['tools', 'packages', 'env', 'deps', 'database', 'hooks', 'verify'];
      const id = b['id'] as DevStepId;
      if (!ids.includes(id)) throw new ValidationError('step');
      const localDatabase = b['localDatabase'] === true;
      const job = jobs.start(`dev:${id}`, (log) => d.runStep(id, log, { localDatabase }));
      send(res, 202, { jobId: job.id });
    },
    'POST /api/dev/tool': (_req, res, body) => {
      const d = requireDev();
      const name = (body as Record<string, unknown>)['name'];
      if (name !== 'git' && name !== 'docker') throw new ValidationError('tool');
      const job = jobs.start(`dev:tool:${name}`, async (log) => {
        if (!(await d.installTool(name, log))) throw new OpError('TOOL_INSTALL');
      });
      send(res, 202, { jobId: job.id });
    },
    'POST /api/shutdown': (_req, res) => {
      if (jobs.current?.status === 'running') throw new OpError('JOB_RUNNING');
      send(res, 200, { ok: true });
      setTimeout(() => {
        options.announce(['', '  Assistant arrêté / Installer stopped / تم إيقاف المساعد', '']);
        process.exit(0);
      }, 300);
    },
  };

  const handler = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://installer');
    const method = req.method ?? 'GET';
    try {
      if (!url.pathname.startsWith('/api/')) {
        if (method !== 'GET' && method !== 'HEAD') return send(res, 405, { error: 'METHOD' });
        return serveStatic(res, url.pathname);
      }
      if (method === 'POST') {
        // CSRF : en-tête personnalisé (impossible depuis un formulaire tiers) + même origine
        if (req.headers['x-ghr-installer'] !== '1') return send(res, 403, { error: 'CSRF' });
        const origin = req.headers.origin;
        if (origin && new URL(origin).host !== req.headers.host)
          return send(res, 403, { error: 'ORIGIN' });
      }
      if (method === 'POST' && url.pathname === '/api/session') {
        const body = (await readJson(req)) as Record<string, unknown>;
        const token = typeof body['code'] === 'string' ? access.exchange(body['code']) : null;
        if (!token) return send(res, 401, { error: 'BAD_CODE' });
        lastActivity = Date.now();
        return send(
          res,
          200,
          { ok: true },
          {
            'Set-Cookie': `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Access.SESSION_HOURS * 3600}${secure ? '; Secure' : ''}`,
          },
        );
      }
      if (!access.check(cookieOf(req))) {
        if (method === 'GET' && url.pathname === '/api/state')
          return send(res, 200, {
            authenticated: false,
            mode: options.mode,
            installerVersion: options.installerVersion,
          });
        return send(res, 401, { error: 'UNAUTHENTICATED' });
      }
      lastActivity = Date.now();

      const jobMatch = /^\/api\/jobs\/([a-f0-9]{16})(\/events|\/result)?$/.exec(url.pathname);
      if (jobMatch && method === 'GET') {
        const job = jobs.get(jobMatch[1]!);
        if (!job) return send(res, 404, { error: 'NOT_FOUND' });
        if (jobMatch[2] === '/result') {
          if (job.status !== 'success' || !job.hasSecretResult)
            return send(res, 410, { error: 'GONE' });
          return send(res, 200, { result: jobs.takeResult(job) });
        }
        if (jobMatch[2] === '/events') {
          res.writeHead(200, {
            ...SECURITY_HEADERS,
            'Content-Type': 'text/event-stream; charset=utf-8',
            Connection: 'keep-alive',
          });
          const write = (event: string, data: unknown) =>
            res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
          for (const line of job.lines) write('line', line);
          if (job.status !== 'running') {
            write('end', { status: job.status, error: job.error });
            return res.end();
          }
          const listener = (event: string, data: unknown) => {
            write(event, data);
            if (event === 'end') res.end();
          };
          job.listeners.add(listener);
          const ping = setInterval(() => res.write(': ping\n\n'), 15_000);
          req.on('close', () => {
            clearInterval(ping);
            job.listeners.delete(listener);
          });
          return;
        }
        return send(res, 200, jobs.view(job));
      }

      const route = routes[`${method} ${url.pathname}`];
      if (!route) return send(res, 404, { error: 'NOT_FOUND' });
      const body = method === 'POST' ? await readJson(req) : undefined;
      await route(req, res, body);
    } catch (error) {
      if (res.headersSent) return res.end();
      if (error instanceof ValidationError)
        return send(res, 400, { error: error.message, field: error.field });
      if (error instanceof OpError)
        return send(res, error.code === 'JOB_RUNNING' ? 409 : 400, { error: error.code });
      send(res, 500, { error: 'INTERNAL' });
    }
  };

  const server = options.tls
    ? createHttps(
        { key: options.tls.key, cert: options.tls.cert, minVersion: 'TLSv1.2' },
        (req, res) => void handler(req, res),
      )
    : createHttp((req, res) => void handler(req, res));
  server.headersTimeout = 20_000;
  server.requestTimeout = 0; // flux SSE

  if (options.idleExitMinutes) {
    const limit = options.idleExitMinutes * 60_000;
    setInterval(() => {
      if (jobs.current?.status === 'running') return;
      if (Date.now() - lastActivity > limit) {
        options.announce([
          '',
          `  Inactif depuis ${options.idleExitMinutes} min : assistant arrêté.`,
          '',
        ]);
        process.exit(0);
      }
    }, 30_000).unref();
  }

  return { server, access, jobs };
}

export const fingerprint = (certPem: string) => new X509Certificate(certPem).fingerprint256;
