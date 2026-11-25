import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * Configuration et état de l'installation (ADR-081). Le dossier d'état (volume Docker
 * `ghr_installer_state` dans le conteneur de l'installateur, ~/.ghr-installer sur un poste de
 * développeur) contient :
 *  - state.json : configuration choisie, version installée, historique (aucun secret) ;
 *  - secrets.json : secrets de la pile (droits 600), jamais affichés ni journalisés.
 */
export type InstallerMode = 'prod' | 'local' | 'dev';

export interface SmtpConfig {
  host: string;
  port: number;
  user: string;
  /** TLS dès la connexion (465) ; sinon STARTTLS */
  secure: boolean;
  from: string;
}

export interface StackConfig {
  mode: 'prod' | 'local';
  /** Version des images (X.Y.Z) ou `local` (images construites sur la machine) */
  version: string;
  /** Registre des images : ghcr.io/<propriétaire>, ou `local` */
  registry: string;
  registryUser: string;
  /** Nom du site : hr.exemple.ma (production) ou hr.localhost (poste) */
  domain: string;
  /** Production : adresse transmise à Let's Encrypt pour le certificat */
  acmeEmail: string;
  /** Destinataire des alertes d'exploitation (et du compte SuperAdmin par défaut) */
  adminEmail: string;
  /** null : e-mails non configurés (production) ; en local, Mailpit les reçoit */
  smtp: SmtpConfig | null;
  backupIntervalHours: number;
  backupRetentionDays: number;
  /** Adresse d'écoute de Caddy (0.0.0.0 sur un serveur, 127.0.0.1 sur un poste) */
  bindAddress: string;
}

export interface HistoryEntry {
  at: string;
  action:
    | 'install'
    | 'update'
    | 'rollback'
    | 'backup'
    | 'restore'
    | 'uninstall'
    | 'superadmin'
    | 'reconfigure'
    | 'recovery-kit';
  version?: string;
  outcome: 'success' | 'failure';
  detail?: string;
}

export interface InstallState {
  config: StackConfig | null;
  installedVersion: string | null;
  installedAt: string | null;
  superAdminEmail: string | null;
  history: HistoryEntry[];
}

export const PROJECT = 'ghr';

export function stateDir(env: NodeJS.ProcessEnv = process.env): string {
  return (
    env['GHR_STATE_DIR'] ?? (existsSync('/state') ? '/state' : join(homedir(), '.ghr-installer'))
  );
}

const emptyState = (): InstallState => ({
  config: null,
  installedVersion: null,
  installedAt: null,
  superAdminEmail: null,
  history: [],
});

function writeJson(file: string, value: unknown, secret = false) {
  writeFileSync(`${file}.tmp`, `${JSON.stringify(value, null, 2)}\n`, {
    mode: secret ? 0o600 : 0o644,
  });
  renameSync(`${file}.tmp`, file);
  if (secret) {
    try {
      chmodSync(file, 0o600);
    } catch {
      // Windows : droits du dossier de l'utilisateur
    }
  }
}

export class Store {
  constructor(readonly dir: string = stateDir()) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }

  /** Fichier JSON du dossier d'état ; absent ou vide : valeur par défaut */
  private read<T>(name: string, fallback: T): T {
    const file = join(this.dir, name);
    if (!existsSync(file)) return fallback;
    const text = readFileSync(file, 'utf8').trim();
    return text ? (JSON.parse(text) as T) : fallback;
  }

  state(): InstallState {
    return { ...emptyState(), ...this.read<Partial<InstallState>>('state.json', {}) };
  }

  saveState(next: InstallState): void {
    writeJson(join(this.dir, 'state.json'), next);
  }

  update(fn: (s: InstallState) => InstallState | void): InstallState {
    const current = this.state();
    const next = fn(current) ?? current;
    this.saveState(next);
    return next;
  }

  record(entry: Omit<HistoryEntry, 'at'>): void {
    this.update((s) => {
      s.history = [{ at: new Date().toISOString(), ...entry }, ...s.history].slice(0, 100);
    });
  }

  secrets(): Record<string, string> {
    return this.read<Record<string, string>>('secrets.json', {});
  }

  saveSecrets(secrets: Record<string, string>): void {
    writeJson(join(this.dir, 'secrets.json'), secrets, true);
  }

  /** Efface l'état, les secrets et la pile générée (désinstallation complète) */
  purge(): void {
    for (const f of ['state.json', 'secrets.json', 'compose.json'])
      rmSync(join(this.dir, f), { force: true });
  }
}
