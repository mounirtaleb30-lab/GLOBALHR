import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROJECT, type Store } from './config.js';
import { renderStack } from './compose.js';
import { composeEnv } from './secrets.js';

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export type LineSink = (line: string) => void;

/**
 * Exécute une commande sans shell (arguments séparés : aucune injection possible), en
 * transmettant les secrets par l'ENVIRONNEMENT du processus seulement. Les lignes émises
 * passent par `onLine` (journal de l'installation, à l'écran) après masquage.
 */
export function run(
  command: string,
  args: string[],
  options: {
    env?: Record<string, string>;
    input?: string;
    onLine?: LineSink;
    cwd?: string;
    timeoutMs?: number;
    redact?: string[];
  } = {},
): Promise<RunResult> {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      shell: false,
    });
    const secrets = (options.redact ?? []).filter((s) => s && s.length >= 6);
    const mask = (line: string) => secrets.reduce((l, s) => l.split(s).join('••••••'), line);
    let stdout = '';
    let stderr = '';
    const feed = (chunk: Buffer, isErr: boolean) => {
      const text = chunk.toString('utf8');
      if (isErr) stderr += text;
      else stdout += text;
      for (const line of text.split(/\r?\n/)) {
        if (line.trim()) options.onLine?.(mask(line));
      }
    };
    child.stdout.on('data', (c: Buffer) => feed(c, false));
    child.stderr.on('data', (c: Buffer) => feed(c, true));
    const timer = options.timeoutMs
      ? setTimeout(() => child.kill('SIGTERM'), options.timeoutMs)
      : undefined;
    child.on('error', (error) => {
      if (timer) clearTimeout(timer);
      resolve({ code: 127, stdout, stderr: `${stderr}${error.message}` });
    });
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      resolve({ code: code ?? 1, stdout, stderr });
    });
    if (options.input !== undefined) child.stdin.write(options.input);
    child.stdin.end();
  });
}

/** Docker Compose sur la pile générée, avec les secrets de l'installation */
export class Compose {
  constructor(
    private readonly store: Store,
    private readonly templates: string,
  ) {}

  /** Écrit le fichier de la pile (configuration courante) et renvoie son chemin */
  write(): string {
    const config = this.store.state().config;
    if (!config) throw new Error('No configuration yet');
    const file = join(this.store.dir, 'compose.json');
    writeFileSync(file, `${JSON.stringify(renderStack(config, this.templates), null, 2)}\n`);
    return file;
  }

  exec(args: string[], onLine?: LineSink, timeoutMs?: number): Promise<RunResult> {
    const file = this.write();
    const secrets = this.store.secrets();
    return run('docker', ['compose', '--ansi', 'never', '-p', PROJECT, '-f', file, ...args], {
      env: composeEnv(secrets),
      ...(onLine ? { onLine } : {}),
      ...(timeoutMs ? { timeoutMs } : {}),
      redact: Object.values(secrets),
    });
  }
}
