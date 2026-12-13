#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

/*
 * Démonstration pour les prospects (ADR-089) : l'application tourne sur ce poste, dans une base
 * séparée `ghr_demo` (données fictives), et un tunnel ngrok gratuit lui donne une adresse
 * publique https. Aucun hébergement, aucun coût. Le poste doit rester allumé pendant la démo.
 *
 *   pnpm demo setup        crée ghr_demo, migrations, référentiels et données fictives
 *   pnpm demo superadmin --email a@b.ma --name "Nom"
 *                          compte SuperAdmin de la démo (mot de passe temporaire affiché ici)
 *   pnpm demo build        construit l'API, les traitements et le site (à refaire après une
 *                          modification du code ; arrêtez `pnpm dev` pendant la construction)
 *   pnpm demo start        lance tout et affiche l'adresse publique ; Ctrl+C arrête tout
 *   pnpm demo reset        repart d'une démo neuve (démo arrêtée ; SuperAdmin à recréer)
 *
 * Ports distincts du développement (site 3100, API 4100) : `pnpm dev` peut tourner en même
 * temps. Sans Docker : stockage de fichiers en mémoire (vidé à l'arrêt), antivirus désactivé,
 * e-mails écrits dans .demo/mail, pas de Redis.
 */

// ── Constantes ──
const DEV_DB = 'ghr_dev';
const DEMO_DB = 'ghr_demo';
const WEB_PORT = 3100;
const API_PORT = 4100;
const S3_PORT = 4590;
const root = resolve(import.meta.dirname, '../..');
const demoDir = join(root, '.demo');
const webDist = '.next-demo';

const { readVault } = await import(
  pathToFileURL(join(root, 'packages/server-kit/dist/secrets.js')).href
);
const vault = readVault(root) ?? {};
const require = createRequire(join(root, 'packages/database/package.json'));

// ── Utilitaires ──
function fail(message) {
  console.error(`\n✖ ${message}`);
  process.exit(1);
}

/** URL du coffre visant la base de démonstration (refus si elle ne vise pas ghr_dev) */
function demoUrl(name) {
  const value = vault[name];
  if (!value) fail(`Absent du coffre : ${name}`);
  const url = new URL(value);
  if (url.pathname !== `/${DEV_DB}`)
    fail(`${name} ne vise pas ${DEV_DB} : base de démo non dérivable.`);
  url.pathname = `/${DEMO_DB}`;
  return url.toString();
}

const pnpm = (args, env = {}) => {
  const res = spawnSync('pnpm', args, {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, ...env },
  });
  if (res.status !== 0) process.exit(res.status ?? 1);
};

async function ownerClient() {
  const pg = require('pg');
  const client = new pg.Client({ connectionString: vault.DATABASE_MIGRATION_URL });
  await client.connect().catch((error) => fail(`PostgreSQL local injoignable : ${error.message}`));
  return client;
}

async function createDatabase() {
  const client = await ownerClient();
  const exists = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [DEMO_DB]);
  if (exists.rowCount) {
    console.log(`Base ${DEMO_DB} : existe déjà.`);
  } else {
    await client.query(
      `CREATE DATABASE ${DEMO_DB} OWNER ghr_owner ENCODING 'UTF8' TEMPLATE template0`,
    );
    console.log(`Base ${DEMO_DB} : créée.`);
  }
  // Mêmes accès que les bases applicatives (infra/postgres/setup-roles.sql)
  await client.query(`REVOKE ALL ON DATABASE ${DEMO_DB} FROM PUBLIC`);
  await client.query(
    `GRANT CONNECT, TEMPORARY ON DATABASE ${DEMO_DB} TO ghr_app, ghr_worker, ghr_platform`,
  );
  await client.query(`GRANT CONNECT ON DATABASE ${DEMO_DB} TO ghr_backup`);
  await client.end();
}

function setup() {
  const env = { DATABASE_MIGRATION_URL: demoUrl('DATABASE_MIGRATION_URL') };
  pnpm(['--filter', '@ghr/database', 'run', 'sync'], env);
  pnpm(['--filter', '@ghr/database', 'run', 'seed'], { ...env, SEED_DEMO: 'true' });
  console.log(
    '\n✔ Démo prête. Étapes suivantes : pnpm demo superadmin --email … --name "…", puis pnpm demo build.',
  );
}

/** Arrête un processus et ses enfants (Windows : taskkill /T) */
function stop(child) {
  if (!child?.pid || child.exitCode !== null) return;
  if (process.platform === 'win32')
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill('SIGTERM');
}

async function waitFor(url, label, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ok = await fetch(url).then(
      (r) => r.ok,
      () => false,
    );
    if (ok) return;
    await new Promise((r) => setTimeout(r, 1_000));
  }
  throw new Error(`${label} ne répond pas (${url}) : voir .demo/logs`);
}

/** Tunnel ngrok vers le site ; renvoie l'adresse publique lue dans son journal JSON */
function startTunnel(children) {
  const args = ['http', String(WEB_PORT), '--log', 'stdout', '--log-format', 'json'];
  if (process.env['DEMO_NGROK_URL']) args.push('--url', process.env['DEMO_NGROK_URL']);
  const child = spawn('ngrok', args, {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: process.platform === 'win32',
  });
  children.push(child);
  return new Promise((resolveUrl, reject) => {
    const timer = setTimeout(
      () =>
        reject(new Error('ngrok ne répond pas (compte configuré ? ngrok config add-authtoken …)')),
      30_000,
    );
    child.on('exit', (code) =>
      reject(
        new Error(
          `ngrok s'est arrêté (code ${code}) : une autre session ngrok est peut-être ouverte`,
        ),
      ),
    );
    createInterface({ input: child.stdout }).on('line', (line) => {
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        return;
      }
      if (entry.lvl === 'eror' || entry.err) console.error(`  ngrok : ${entry.err ?? entry.msg}`);
      if (entry.msg === 'started tunnel' && entry.url) {
        clearTimeout(timer);
        resolveUrl(entry.url);
      }
    });
  });
}

function startProcess(children, name, command, args, options) {
  const log = createWriteStream(join(demoDir, 'logs', `${name}.log`), { flags: 'a' });
  const child = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.pipe(log);
  child.stderr.pipe(log);
  child.on('exit', (code) => {
    if (!stopping)
      console.error(`\n✖ ${name} s'est arrêté (code ${code}) : voir .demo/logs/${name}.log`);
  });
  children.push(child);
  return child;
}

let stopping = false;

async function start() {
  for (const [file, hint] of [
    ['apps/api/dist/main.js', 'pnpm demo build'],
    ['apps/worker/dist/main.js', 'pnpm demo build'],
    [`apps/web/${webDist}/BUILD_ID`, 'pnpm demo build'],
  ])
    if (!existsSync(join(root, file))) fail(`${file} absent : lancez d'abord « ${hint} ».`);
  mkdirSync(join(demoDir, 'logs'), { recursive: true });

  const children = [];
  let s3;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    console.log('\nArrêt de la démo…');
    for (const child of children.reverse()) stop(child);
    await s3?.close().catch(() => undefined);
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  console.log('Démarrage du tunnel…');
  const publicUrl = await startTunnel(children).catch((error) => {
    for (const child of children) stop(child);
    fail(error.message);
  });

  const { startFakeS3 } = await import(
    pathToFileURL(join(root, 'packages/server-kit/dist/testing/file-services.js')).href
  );
  s3 = await startFakeS3(S3_PORT);

  // Secrets du coffre transmis explicitement ; le coffre n'est pas rechargé par les processus
  // (sinon REDIS_URL et les réglages Docker du développement reviendraient)
  const env = {
    ...process.env,
    ...vault,
    GHR_VAULT_LOADED: '1',
    NODE_ENV: 'development',
    LOG_PRETTY: 'false',
    DATABASE_URL: demoUrl('DATABASE_URL'),
    PLATFORM_DATABASE_URL: demoUrl('PLATFORM_DATABASE_URL'),
    WORKER_DATABASE_URL: demoUrl('WORKER_DATABASE_URL'),
    WEB_ORIGIN: publicUrl,
    API_PORT: String(API_PORT),
    REDIS_URL: '',
    ANTIVIRUS_MODE: 'disabled',
    STORAGE_S3_ENDPOINT: s3.endpoint,
    MAIL_TRANSPORT: 'file',
    MAIL_FILE_DIR: '.demo/mail',
    SWAGGER_ENABLED: 'false',
  };
  console.log('Démarrage de l’application…');
  startProcess(
    children,
    'api',
    process.execPath,
    ['--enable-source-maps', 'apps/api/dist/main.js'],
    { cwd: root, env },
  );
  startProcess(
    children,
    'worker',
    process.execPath,
    ['--enable-source-maps', 'apps/worker/dist/main.js'],
    { cwd: root, env },
  );
  startProcess(
    children,
    'web',
    process.execPath,
    ['node_modules/next/dist/bin/next', 'start', '--port', String(WEB_PORT)],
    {
      cwd: join(root, 'apps/web'),
      env: { ...env, NEXT_DIST_DIR: webDist, API_INTERNAL_URL: `http://localhost:${API_PORT}` },
    },
  );
  try {
    await waitFor(`http://localhost:${API_PORT}/api/health/live`, 'L’API');
    await waitFor(`http://localhost:${WEB_PORT}/fr/login`, 'Le site');
  } catch (error) {
    console.error(`\n✖ ${error.message}`);
    await shutdown();
  }
  console.log(`
✔ Démo en ligne — à envoyer au prospect :

    Espace client      ${publicUrl}/fr/login
    Espace SuperAdmin  ${publicUrl}/fr/platform/login

  Première visite : ngrok affiche une page d'avertissement (« Visit Site ») — c'est normal.
  Journaux : .demo/logs — e-mails : .demo/mail — fichiers déposés : en mémoire (vidés à l'arrêt).
  Ctrl+C pour arrêter la démo.
`);
}

async function reset() {
  const client = await ownerClient();
  try {
    await client.query(`DROP DATABASE IF EXISTS ${DEMO_DB}`);
  } catch (error) {
    await client.end();
    fail(`Suppression impossible (${error.message}) : arrêtez la démo (Ctrl+C) puis recommencez.`);
  }
  await client.end();
  console.log(`Base ${DEMO_DB} : supprimée.`);
  await createDatabase();
  setup();
}

// ── Commandes ──
const [command, ...rest] = process.argv.slice(2).filter((arg, i) => i > 0 || arg !== '--');
switch (command) {
  case 'setup':
    await createDatabase();
    setup();
    break;
  case 'superadmin':
    pnpm(['--filter', '@ghr/api', 'run', 'platform:user', 'create', ...rest], {
      PLATFORM_DATABASE_URL: demoUrl('PLATFORM_DATABASE_URL'),
    });
    break;
  case 'build':
    pnpm(
      [
        '-r',
        '--workspace-concurrency=2',
        '--filter',
        '@ghr/api...',
        '--filter',
        '@ghr/worker...',
        '--filter',
        '@ghr/web...',
        'run',
        'build',
      ],
      {
        NEXT_DIST_DIR: webDist,
        API_INTERNAL_URL: `http://localhost:${API_PORT}`,
      },
    );
    console.log('\n✔ Construction terminée. Lancement : pnpm demo start');
    break;
  case 'start':
    await start();
    break;
  case 'reset':
    await reset();
    break;
  default:
    console.error('Usage : pnpm demo <setup|superadmin --email … --name …|build|start|reset>');
    process.exit(1);
}
