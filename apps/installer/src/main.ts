#!/usr/bin/env node
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { stateDir } from './config.js';
import { run } from './docker.js';
import { createInstallerServer, fingerprint, type ServerMode } from './server.js';

/**
 * Assistant d'installation GLOBAL HR PLATFORM (ADR-081).
 *
 *   node dist/main.js --mode prod  [--tls] [--host 0.0.0.0] [--port 8443]   serveur (conteneur)
 *   node dist/main.js --mode local [--host 0.0.0.0] [--port 8443]           poste Windows (conteneur)
 *   node dist/main.js --mode dev                                             poste de développeur
 *
 * Dans le conteneur, l'installateur pilote Docker par /var/run/docker.sock ; son état est
 * dans le volume monté sur /state.
 */
const packageRoot = resolve(import.meta.dirname, '..');

async function selfSignedCertificate(): Promise<{ key: string; cert: string }> {
  // Certificat éphémère (1 jour), régénéré à chaque démarrage ; clé jamais conservée
  const dir = mkdtempSync(join(tmpdir(), 'ghr-installer-'));
  try {
    const r = await run('openssl', [
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:prime256v1',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=ghr-installer',
      '-keyout',
      join(dir, 'key.pem'),
      '-out',
      join(dir, 'cert.pem'),
    ]);
    if (r.code !== 0) throw new Error(`openssl: ${r.stderr.trim()}`);
    return {
      key: readFileSync(join(dir, 'key.pem'), 'utf8'),
      cert: readFileSync(join(dir, 'cert.pem'), 'utf8'),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      mode: { type: 'string', default: 'prod' },
      host: { type: 'string' },
      port: { type: 'string', default: '8443' },
      tls: { type: 'boolean', default: false },
      'public-url': { type: 'string' },
    },
  });
  const mode = values.mode as ServerMode;
  if (!['prod', 'local', 'dev'].includes(mode)) throw new Error('--mode prod|local|dev');
  const port = Number(values.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('--port');
  const host = values.host ?? (mode === 'dev' ? '127.0.0.1' : '0.0.0.0');

  const pkg = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')) as {
    version: string;
  };
  const installerVersion = process.env['GHR_VERSION'] || pkg.version;
  const defaultRegistry = process.env['GHR_REGISTRY'] || 'local';
  if (mode !== 'dev') {
    // Identifiants du registre conservés avec l'état de l'installation
    process.env['DOCKER_CONFIG'] ??= join(stateDir(), 'docker');
  }

  const tls = values.tls ? await selfSignedCertificate() : null;
  const out = (lines: string[]) => process.stdout.write(`${lines.join('\n')}\n`);
  const { server, access } = createInstallerServer({
    mode,
    host,
    port,
    tls,
    uiDir: join(packageRoot, 'ui'),
    templatesDir: join(packageRoot, 'templates'),
    repoRoot: resolve(packageRoot, '../..'),
    installerVersion,
    defaultRegistry,
    announce: out,
    idleExitMinutes: tls ? 60 : null,
    ...(process.env['GHR_INSTALLER_CODE']
      ? { initialCode: process.env['GHR_INSTALLER_CODE'] }
      : {}),
  });
  delete process.env['GHR_INSTALLER_CODE'];

  server.listen(port, host, () => {
    const url =
      values['public-url'] ??
      `${tls ? 'https' : 'http'}://${host === '0.0.0.0' ? 'localhost' : host}:${port}`;
    out([
      '',
      `  GLOBAL HR PLATFORM — assistant ${mode} ${installerVersion}`,
      `  Ouvrez / Open / افتح :  ${url}`,
      ...(tls
        ? [
            '  Certificat auto-signé : vérifiez son empreinte SHA-256 dans le navigateur :',
            `  ${fingerprint(tls.cert)}`,
            "  L'assistant s'arrête sur « Terminer » ou après 60 min d'inactivité.",
          ]
        : []),
      process.stdin.isTTY ? '  Entrée : nouveau code d’accès · Ctrl+C : arrêter' : '',
    ]);
  });
  if (process.stdin.isTTY) {
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (d: string) => {
      if (d.includes('\u0003')) process.exit(0);
      access.reissue();
    });
  }
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main().catch((error: unknown) => {
  console.error(`✖ ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
