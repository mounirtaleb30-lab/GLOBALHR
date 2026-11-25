import type { HistoryEntry, StackConfig, Store } from './config.js';
import { PROJECT } from './config.js';
import { prerequisites, type Check } from './checks.js';
import { Compose, run, type LineSink } from './docker.js';
import { ensureSecrets } from './secrets.js';
import type { RecoveryKeys } from './validate.js';

/**
 * Opérations de l'installateur (ADR-081). Chaque opération écrit son déroulement dans le
 * journal (`log`), sans aucun secret : les valeurs connues sont masquées par `run`, et le mot
 * de passe temporaire du SuperAdmin n'est JAMAIS journalisé (renvoyé une seule fois au client).
 */
export class OpError extends Error {
  constructor(
    readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
  }
}

/** Services de l'application (images publiées) ; les autres viennent de registres publics */
export const APP_SERVICES = ['migrate', 'api', 'worker', 'web'] as const;
/** Services qui doivent être en marche pour que la plateforme soit utilisable */
const REQUIRED_RUNNING = ['postgres', 'redis', 'minio', 'api', 'worker', 'web', 'caddy', 'backup'];

export interface ServiceStatus {
  service: string;
  state: string;
  health: string;
  exitCode: number;
}

export interface InstallInput {
  config: StackConfig;
  /** Jeton de lecture du registre privé (non conservé en clair dans le journal) */
  registryToken?: string;
  smtpPassword?: string;
  /** Clés d'une installation précédente (restauration de ses sauvegardes) */
  recoveryKit?: RecoveryKeys;
  superAdmin: { email: string; name: string };
}

export interface SuperAdminResult {
  email: string;
  temporaryPassword: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Analyse `docker compose ps --format json` (tableau ou une ligne JSON par conteneur) */
export function parsePs(stdout: string): ServiceStatus[] {
  const text = stdout.trim();
  if (!text) return [];
  const rows: Record<string, unknown>[] = text.startsWith('[')
    ? (JSON.parse(text) as Record<string, unknown>[])
    : text
        .split(/\r?\n/)
        .filter((l) => l.trim().startsWith('{'))
        .map((l) => JSON.parse(l) as Record<string, unknown>);
  return rows.map((r) => ({
    service: String(r['Service'] ?? ''),
    state: String(r['State'] ?? ''),
    health: String(r['Health'] ?? ''),
    exitCode: Number(r['ExitCode'] ?? 0),
  }));
}

/** La pile est-elle prête ? (migrations terminées, services requis en marche et sains) */
export function readiness(services: ServiceStatus[]): { ready: boolean; failed: string | null } {
  const by = new Map(services.map((s) => [s.service, s]));
  const migrate = by.get('migrate');
  if (migrate?.state === 'exited' && migrate.exitCode !== 0)
    return { ready: false, failed: 'migrate' };
  for (const s of services) {
    if (s.health === 'unhealthy' && REQUIRED_RUNNING.includes(s.service))
      return { ready: false, failed: s.service };
    if (s.state === 'exited' && s.service !== 'migrate' && REQUIRED_RUNNING.includes(s.service))
      return { ready: false, failed: s.service };
  }
  const ready =
    migrate?.state === 'exited' &&
    migrate.exitCode === 0 &&
    REQUIRED_RUNNING.every((n) => by.get(n)?.state === 'running') &&
    by.get('api')?.health === 'healthy';
  return { ready, failed: null };
}

/** Mot de passe temporaire dans la sortie de `platform-user` (affiché une seule fois) */
export function extractTemporaryPassword(stdout: string): string | null {
  return /Mot de passe temporaire[^:]*:\s*(\S+)/.exec(stdout)?.[1] ?? null;
}

export const registryHost = (registry: string) => registry.split('/')[0] ?? registry;

export class Ops {
  readonly compose: Compose;

  constructor(
    readonly store: Store,
    templates: string,
    readonly installerVersion: string,
  ) {
    this.compose = new Compose(store, templates);
  }

  private async must(
    args: string[],
    log: LineSink,
    code: string,
    timeoutMs?: number,
  ): Promise<string> {
    const result = await this.compose.exec(args, log, timeoutMs);
    if (result.code !== 0)
      throw new OpError(code, result.stderr.trim().split('\n').slice(-3).join(' '));
    return result.stdout;
  }

  async services(): Promise<ServiceStatus[]> {
    if (!this.store.state().config) return [];
    const result = await this.compose.exec(['ps', '-a', '--format', 'json']);
    return result.code === 0 ? parsePs(result.stdout) : [];
  }

  async waitReady(log: LineSink, timeoutMs = 15 * 60_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    let last = '';
    while (Date.now() < deadline) {
      const services = await this.services();
      const { ready, failed } = readiness(services);
      if (failed) {
        await this.failedServiceLogs(log);
        throw new OpError('SERVICE_FAILED', failed);
      }
      if (ready) return;
      const summary = services
        .filter((s) => REQUIRED_RUNNING.includes(s.service) || s.service === 'migrate')
        .map((s) => `${s.service}:${s.health || s.state}`)
        .join(' ');
      if (summary !== last) log(`… ${summary}`);
      last = summary;
      await sleep(5000);
    }
    throw new OpError('TIMEOUT');
  }

  private async login(config: StackConfig, log: LineSink): Promise<void> {
    if (config.registry === 'local') return;
    const token = this.store.secrets()['registry_token'];
    if (!token) {
      log('Registre public : pas d’authentification');
      return;
    }
    const host = registryHost(config.registry);
    const result = await run(
      'docker',
      ['login', host, '-u', config.registryUser, '--password-stdin'],
      {
        input: token,
        onLine: log,
        redact: [token],
      },
    );
    if (result.code !== 0) throw new OpError('REGISTRY_LOGIN');
  }

  private async pull(config: StackConfig, log: LineSink): Promise<void> {
    if (config.registry === 'local') {
      // Images de l'application construites sur la machine : seules les autres sont tirées
      const names = (await this.serviceNames()).filter((n) => !APP_SERVICES.includes(n as never));
      await this.must(['pull', '--quiet', ...names], log, 'PULL', 30 * 60_000);
      return;
    }
    await this.must(['pull', '--quiet'], log, 'PULL', 30 * 60_000);
  }

  private async serviceNames(): Promise<string[]> {
    const out = await this.must(['config', '--services'], () => undefined, 'CONFIG');
    return out
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
  }

  /** Dernières lignes des services en échec (sorties en erreur ou en défaut), pour l'exploitant */
  async failedServiceLogs(log: LineSink): Promise<void> {
    const failed = (await this.services()).filter(
      (s) => s.health === 'unhealthy' || (s.state === 'exited' && s.exitCode !== 0),
    );
    for (const s of failed) {
      log(`— journal de ${s.service} (code ${s.exitCode}) :`);
      const out = await this.compose.exec([
        'logs',
        '--no-color',
        '--no-log-prefix',
        '--tail',
        '20',
        s.service,
      ]);
      for (const line of `${out.stdout}\n${out.stderr}`
        .split(/\r?\n/)
        .filter((l) => l.trim())
        .slice(-20))
        log(`   ${line}`);
    }
  }

  private record(entry: Omit<HistoryEntry, 'at'>) {
    this.store.record(entry);
  }

  /** Vérifications préalables (le conteneur ne peut pas sonder les ports de l'hôte) */
  checks(config: Pick<StackConfig, 'mode' | 'domain'>, checkPorts = false): Promise<Check[]> {
    return prerequisites({ mode: config.mode, domain: config.domain, checkPorts });
  }

  async install(input: InstallInput, log: LineSink): Promise<SuperAdminResult | null> {
    const existing = this.store.state();
    if (existing.installedVersion) throw new OpError('ALREADY_INSTALLED');
    log('1/6 Enregistrement de la configuration et génération des secrets');
    const current = this.store.secrets();
    // Reprise sur une nouvelle machine : clés de l'ancienne installation (kit de récupération),
    // sans lesquelles ses sauvegardes et ses données chiffrées seraient illisibles
    for (const [name, value] of Object.entries(input.recoveryKit ?? {})) {
      if (current[name] && current[name] !== value) throw new OpError('RECOVERY_KIT_CONFLICT');
      current[name] = value;
    }
    if (input.recoveryKit) log('Clés reprises du kit de récupération');
    const secrets = ensureSecrets(current);
    if (input.registryToken) secrets['registry_token'] = input.registryToken;
    if (input.smtpPassword !== undefined) secrets['mail_smtp_password'] = input.smtpPassword;
    this.store.saveSecrets(secrets);
    this.store.update((s) => {
      s.config = input.config;
    });
    try {
      log('2/6 Connexion au registre des images');
      await this.login(input.config, log);
      log('3/6 Téléchargement des images (plusieurs minutes la première fois)');
      await this.pull(input.config, log);
      log('4/6 Démarrage de la pile');
      await this.must(['up', '-d', '--remove-orphans'], log, 'UP', 20 * 60_000);
      log('5/6 Attente des migrations et des services');
      await this.waitReady(log);
      this.store.update((s) => {
        s.installedVersion = input.config.version;
        s.installedAt = new Date().toISOString();
      });
      this.record({ action: 'install', version: input.config.version, outcome: 'success' });
    } catch (error) {
      if (!(error instanceof OpError && error.code === 'SERVICE_FAILED'))
        await this.failedServiceLogs(log).catch(() => undefined);
      this.record({
        action: 'install',
        version: input.config.version,
        outcome: 'failure',
        detail: error instanceof OpError ? error.code : 'ERROR',
      });
      throw error;
    }
    log('6/6 Création du compte SuperAdmin');
    let admin: SuperAdminResult | null = null;
    try {
      admin = await this.createSuperAdmin(input.superAdmin, log);
    } catch (error) {
      // Réinstallation sur des données conservées : le compte existe déjà, il est gardé tel quel
      if (!(error instanceof OpError && error.code === 'SUPERADMIN_EXISTS')) throw error;
      log('Compte SuperAdmin déjà présent dans les données conservées : inchangé');
    }
    log('Installation terminée');
    return admin;
  }

  async createSuperAdmin(
    who: { email: string; name: string },
    log: LineSink,
    reset = false,
  ): Promise<SuperAdminResult> {
    const email = who.email.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new OpError('INVALID_EMAIL');
    const args = reset
      ? ['reset-password', '--email', email]
      : ['create', '--email', email, '--name', who.name.trim() || 'SuperAdmin'];
    // Sortie NON journalisée : elle contient le mot de passe temporaire
    const result = await this.compose.exec([
      'exec',
      '-T',
      'api',
      'node',
      'dist/cli/platform-user.js',
      ...args,
    ]);
    const password = extractTemporaryPassword(result.stdout);
    if (result.code !== 0 || !password) {
      const reason = result.stderr.trim().split('\n').pop() ?? '';
      const code = /already exists/.test(reason) ? 'SUPERADMIN_EXISTS' : 'SUPERADMIN';
      log(
        `${code === 'SUPERADMIN_EXISTS' ? 'Compte existant' : 'Échec'} : ${reason.replace(/\S{20,}/g, '••••••')}`,
      );
      this.record({ action: 'superadmin', outcome: 'failure', detail: code });
      throw new OpError(code);
    }
    this.store.update((s) => {
      // Compte principal : le premier créé (les suivants sont dans l'historique)
      s.superAdminEmail ??= email;
    });
    this.record({ action: 'superadmin', outcome: 'success', detail: reset ? 'reset' : 'create' });
    log(
      `Compte ${email} ${reset ? 'réinitialisé' : 'créé'} — mot de passe temporaire affiché une seule fois`,
    );
    return { email, temporaryPassword: password };
  }

  // --- Sauvegardes --------------------------------------------------------------------------

  async backups(): Promise<{ name: string; size: number; date: string }[]> {
    const result = await this.compose.exec([
      'exec',
      '-T',
      'backup',
      'sh',
      '/opt/ghr/backup-loop.sh',
      '--list',
    ]);
    if (result.code !== 0) return [];
    return result.stdout
      .split(/\r?\n/)
      .map((l) => l.split('\t'))
      .filter((p) => p.length === 3 && p[0]!.endsWith('.dump.enc'))
      .map(([name, size, date]) => ({ name: name!, size: Number(size), date: date! }));
  }

  async backupNow(log: LineSink): Promise<string> {
    const result = await this.compose.exec(
      ['exec', '-T', 'backup', 'sh', '/opt/ghr/backup-loop.sh', '--once'],
      log,
      60 * 60_000,
    );
    const name = (await this.backups())[0]?.name;
    const ok = result.code === 0 && !!name && /restauration réussie/.test(result.stdout);
    this.record({
      action: 'backup',
      outcome: ok ? 'success' : 'failure',
      ...(name ? { detail: name } : {}),
    });
    if (!ok || !name) throw new OpError('BACKUP');
    return name;
  }

  async restore(name: string, log: LineSink): Promise<void> {
    if (!/^[\w.-]+\.dump\.enc$/.test(name)) throw new OpError('INVALID_BACKUP');
    if (!(await this.backups()).some((b) => b.name === name)) throw new OpError('UNKNOWN_BACKUP');
    log('Arrêt de l’application (API, worker, web)');
    await this.must(['stop', 'api', 'worker', 'web'], log, 'STOP');
    log(`Restauration de ${name}`);
    const result = await this.compose.exec(
      ['exec', '-T', 'backup', 'sh', '/opt/ghr/backup-loop.sh', '--restore', name],
      log,
      60 * 60_000,
    );
    log('Redémarrage de l’application');
    await this.must(['up', '-d'], log, 'UP', 20 * 60_000);
    await this.waitReady(log);
    this.record({
      action: 'restore',
      outcome: result.code === 0 ? 'success' : 'failure',
      detail: name,
    });
    if (result.code !== 0) throw new OpError('RESTORE');
  }

  // --- Mise à jour avec retour arrière -------------------------------------------------------

  async updateTo(version: string, log: LineSink): Promise<void> {
    const state = this.store.state();
    const config = state.config;
    if (!config || !state.installedVersion) throw new OpError('NOT_INSTALLED');
    if (!/^(\d+\.\d+\.\d+(-[\w.]+)?|local)$/.test(version)) throw new OpError('INVALID_VERSION');
    const previous = config.version;
    log(`Mise à jour ${previous} → ${version}`);
    log('1/4 Sauvegarde préalable (avec test de restauration)');
    const backup = await this.backupNow(log);
    log(`Sauvegarde ${backup} vérifiée`);
    const target = { ...config, version };
    this.store.update((s) => {
      s.config = target;
    });
    try {
      log('2/4 Téléchargement des nouvelles images');
      await this.login(target, log);
      await this.pull(target, log);
      log('3/4 Redémarrage sur la nouvelle version (migrations comprises)');
      await this.must(['up', '-d', '--remove-orphans'], log, 'UP', 20 * 60_000);
      log('4/4 Vérification de santé');
      await this.waitReady(log, 10 * 60_000);
      this.store.update((s) => {
        s.installedVersion = version;
      });
      this.record({ action: 'update', version, outcome: 'success', detail: `from ${previous}` });
      log('Mise à jour terminée');
    } catch (error) {
      const code = error instanceof OpError ? error.code : 'ERROR';
      if (code !== 'SERVICE_FAILED') await this.failedServiceLogs(log).catch(() => undefined);
      this.record({ action: 'update', version, outcome: 'failure', detail: code });
      log(`ÉCHEC (${code}) — retour à la version ${previous} et restauration de ${backup}`);
      this.store.update((s) => {
        s.config = { ...target, version: previous };
      });
      await this.must(['up', '-d', '--no-deps', 'postgres', 'backup', 'redis'], log, 'UP');
      await this.must(['stop', 'api', 'worker', 'web'], log, 'STOP');
      const restored = await this.compose.exec(
        ['exec', '-T', 'backup', 'sh', '/opt/ghr/backup-loop.sh', '--restore', backup],
        log,
        60 * 60_000,
      );
      await this.must(['up', '-d', '--remove-orphans'], log, 'UP', 20 * 60_000);
      await this.waitReady(log, 10 * 60_000);
      this.record({
        action: 'rollback',
        version: previous,
        outcome: restored.code === 0 ? 'success' : 'failure',
        detail: backup,
      });
      log(`Retour arrière terminé : version ${previous}, données du ${backup}`);
      throw new OpError('UPDATE_ROLLED_BACK', code);
    }
  }

  /** Applique une configuration modifiée (domaine, SMTP, sauvegardes…) à la pile installée */
  async reconfigure(
    patch: Partial<StackConfig>,
    smtpPassword: string | undefined,
    log: LineSink,
  ): Promise<void> {
    const state = this.store.state();
    if (!state.config || !state.installedVersion) throw new OpError('NOT_INSTALLED');
    const { version: _v, registry: _r, mode: _m, ...allowed } = patch;
    this.store.update((s) => {
      s.config = { ...state.config!, ...allowed };
    });
    if (smtpPassword !== undefined)
      this.store.saveSecrets({ ...this.store.secrets(), mail_smtp_password: smtpPassword });
    try {
      await this.must(['up', '-d', '--remove-orphans'], log, 'UP', 20 * 60_000);
      await this.waitReady(log, 10 * 60_000);
      this.record({
        action: 'reconfigure',
        outcome: 'success',
        detail: Object.keys(allowed).join(','),
      });
    } catch (error) {
      this.record({ action: 'reconfigure', outcome: 'failure' });
      throw error;
    }
  }

  /** Poste local : certificat racine de la CA interne de Caddy (à approuver dans Windows) */
  async localRootCertificate(): Promise<string> {
    if (this.store.state().config?.mode !== 'local') throw new OpError('WRONG_MODE');
    const r = await this.compose.exec([
      'exec',
      '-T',
      'caddy',
      'cat',
      '/data/caddy/pki/authorities/local/root.crt',
    ]);
    if (r.code !== 0 || !r.stdout.includes('BEGIN CERTIFICATE')) throw new OpError('NOT_FOUND');
    return r.stdout;
  }

  // --- Diagnostic ----------------------------------------------------------------------------

  async diagnostic(): Promise<Record<string, unknown>> {
    const state = this.store.state();
    const services = await this.services();
    const checks = state.config ? await this.checks(state.config) : [];
    const logs: Record<string, string[]> = {};
    if (state.config) {
      for (const s of services.filter(
        (x) => x.health === 'unhealthy' || (x.state !== 'running' && x.exitCode !== 0),
      )) {
        const out = await this.compose.exec(['logs', '--no-color', '--tail', '40', s.service]);
        logs[s.service] = `${out.stdout}`.split(/\r?\n/).filter(Boolean).slice(-40);
      }
    }
    const config = state.config ? { ...state.config } : null;
    return {
      generatedAt: new Date().toISOString(),
      installer: this.installerVersion,
      project: PROJECT,
      installedVersion: state.installedVersion,
      installedAt: state.installedAt,
      config,
      services,
      readiness: readiness(services),
      checks,
      history: state.history.slice(0, 30),
      logs,
      // Aucun secret : seuls les NOMS des secrets présents sont listés
      secrets: Object.keys(this.store.secrets()).sort(),
    };
  }

  // --- Désinstallation -----------------------------------------------------------------------

  async uninstall(keepData: boolean, log: LineSink): Promise<void> {
    if (!this.store.state().config) throw new OpError('NOT_INSTALLED');
    await this.must(
      ['down', '--remove-orphans', ...(keepData ? [] : ['--volumes'])],
      log,
      'DOWN',
      10 * 60_000,
    );
    if (keepData) {
      this.store.update((s) => {
        s.installedVersion = null;
      });
      this.record({ action: 'uninstall', outcome: 'success', detail: 'data kept' });
      log('Pile arrêtée et supprimée — données et secrets conservés (réinstallation possible)');
    } else {
      this.store.purge();
      log('Pile, données et secrets supprimés');
    }
  }
}
