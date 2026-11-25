import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PROJECT, type StackConfig } from './config.js';
import { STACK_SECRET_NAMES, secretEnvName } from './secrets.js';

/**
 * Pile générée par l'installateur (ADR-081) — même architecture que la pile de référence
 * (infra/compose/docker-compose.yml, ADR-080), avec :
 *  - les images PUBLIÉES (registre + version) au lieu d'une construction locale ;
 *  - toutes les configurations INTÉGRÉES (`configs.content`) et les secrets transmis par
 *    l'environnement de la commande (`secrets.environment`) : aucun fichier de l'hôte n'est
 *    monté, ce qui permet de piloter Docker depuis le conteneur de l'installateur, sous Linux
 *    comme avec Docker Desktop ;
 *  - production : certificat Let's Encrypt et e-mails par le serveur SMTP du client ; poste
 *    local : certificat de la CA interne de Caddy et e-mails reçus par Mailpit.
 * Le fichier est produit en JSON (sous-ensemble du YAML accepté par Docker Compose).
 */
type Service = Record<string, unknown>;

/** Images publiées (registre/ghr-cible:version) ou construites sur la machine (ghr/cible:version, `local` par défaut) */
export const imageOf = (c: StackConfig, target: 'api' | 'worker' | 'web' | 'migrate') =>
  c.registry === 'local'
    ? `ghr/${target}:${c.version}`
    : `${c.registry}/ghr-${target}:${c.version}`;

const read = (templates: string, path: string) => readFileSync(join(templates, path), 'utf8');

const hardening = {
  read_only: true,
  tmpfs: ['/tmp'],
  security_opt: ['no-new-privileges:true'],
  cap_drop: ['ALL'],
  restart: 'unless-stopped',
  networks: ['internal'],
};

const otel = {
  OTEL_ENABLED: 'true',
  OTEL_EXPORTER_OTLP_ENDPOINT: 'http://tempo:4318',
  OTEL_METRICS_PORT: '9464',
  OTEL_TRACES_SAMPLER: 'parentbased_traceidratio',
  OTEL_TRACES_SAMPLER_ARG: '1',
};

const run = (name: string) => `/run/secrets/${name}`;

/** Caddyfile : certificat interne (poste) ou Let's Encrypt (production) */
export function caddyfile(c: StackConfig): string {
  const global = c.mode === 'prod' && c.acmeEmail ? `\n\temail ${c.acmeEmail}` : '';
  const tls = c.mode === 'local' ? '\ttls internal\n' : '';
  return `{
	admin off${global}
}

${c.domain} {
${tls}	encode zstd gzip

	@api path /api/*
	handle @api {
		reverse_proxy {
			dynamic a api 4000 {
				refresh 10s
			}
			lb_policy round_robin
			health_uri /api/health/live
			health_interval 10s
		}
	}

	handle {
		reverse_proxy web:3000
	}

	header {
		Strict-Transport-Security "max-age=31536000; includeSubDomains"
		-Server
	}
}
${
  c.mode === 'local'
    ? `
# Poste local : boîte de test des e-mails, sans port supplémentaire sur l'hôte
${mailboxHost(c)} {
	tls internal
	reverse_proxy mailpit:8025
}
`
    : ''
}`;
}

/** Secrets des services en lecture seule, déposés par `secrets-init` */
export const SECRETS_BY_SERVICE = {
  api: [
    'database_url',
    'platform_database_url',
    'auth_jwt_private_key',
    'platform_encryption_key',
    's3_access_key',
    's3_secret_key',
    'redis_url',
    'mail_smtp_password',
  ],
  worker: ['worker_database_url'],
} as const;

/** Copie atomique de chaque secret, uid 1000 (node) et droits 0400 (script sans `$` : rien à échapper) */
export function secretsInitScript(): string {
  const lines = ['set -eu', 'umask 077'];
  for (const [service, names] of Object.entries(SECRETS_BY_SERVICE)) {
    for (const n of names)
      lines.push(
        `cp /run/secrets/${n} /out/${service}/${n}.tmp && mv /out/${service}/${n}.tmp /out/${service}/${n}`,
      );
    lines.push(
      `chown -R 1000:1000 /out/${service}`,
      `chmod 0500 /out/${service}`,
      `chmod 0400 /out/${service}/*`,
    );
  }
  lines.push('echo "secrets en place"');
  return lines.join('\n');
}

/** Contenu littéral pour Docker Compose (aucune interpolation de variable) */
export const escapeInterpolation = (content: string) => content.replaceAll('$', '$$$$');

/** Poste local : adresse de la boîte de test Mailpit (servie par Caddy) */
export const mailboxHost = (c: Pick<StackConfig, 'domain'>) => `mail.${c.domain}`;

/** Acheminement des alertes : SMTP du client, Mailpit en local, ou interface seule */
export function alertmanagerConfig(c: StackConfig): string {
  const smtp =
    c.mode === 'local'
      ? { host: 'mailpit:1025', from: 'alertes@ghr.local', tls: false, user: '' }
      : c.smtp
        ? {
            host: `${c.smtp.host}:${c.smtp.port}`,
            from: c.smtp.from,
            tls: !c.smtp.secure,
            user: c.smtp.user,
          }
        : null;
  const globalBlock = smtp
    ? `global:
  smtp_smarthost: '${smtp.host}'
  smtp_from: '${smtp.from}'
  smtp_require_tls: ${smtp.tls}
${smtp.user ? `  smtp_auth_username: '${smtp.user}'\n  smtp_auth_password_file: /run/secrets/mail_smtp_password\n` : ''}`
    : '';
  const receiver = (name: string) =>
    smtp
      ? `  - name: ${name}
    email_configs:
      - to: '${c.adminEmail}'
        send_resolved: true`
      : `  - name: ${name}`;
  return `# Généré par l'installateur (ADR-081) — alertes : ${smtp ? c.adminEmail : 'interface seule (SMTP à configurer)'}
${globalBlock}route:
  receiver: exploitation
  group_by: [alertname, queue]
  group_wait: 30s
  group_interval: 5m
  repeat_interval: 4h
  routes:
    - matchers: [severity="critique"]
      receiver: astreinte
      repeat_interval: 1h
receivers:
${receiver('exploitation')}
${receiver('astreinte')}
inhibit_rules:
  - source_matchers: [alertname="BaseIndisponible"]
    target_matchers: [severity=~"majeure|mineure"]
`;
}

export function renderStack(c: StackConfig, templates: string): Record<string, unknown> {
  const local = c.mode === 'local';
  const mail: Record<string, string> = local
    ? {
        MAIL_TRANSPORT: 'smtp',
        MAIL_SMTP_HOST: 'mailpit',
        MAIL_SMTP_PORT: '1025',
        MAIL_SMTP_REQUIRE_TLS: 'false',
      }
    : c.smtp
      ? {
          MAIL_TRANSPORT: 'smtp',
          MAIL_SMTP_HOST: c.smtp.host,
          MAIL_SMTP_PORT: String(c.smtp.port),
          MAIL_SMTP_SECURE: String(c.smtp.secure),
          MAIL_SMTP_USER: c.smtp.user,
          MAIL_FROM: c.smtp.from,
          ...(c.smtp.user ? { MAIL_SMTP_PASSWORD_FILE: run('mail_smtp_password') } : {}),
        }
      : { MAIL_TRANSPORT: 'disabled' };

  const dashboards = readdirSync(join(templates, 'observability/grafana/dashboards')).filter((f) =>
    f.endsWith('.json'),
  );
  const configs: Record<string, { content: string }> = {
    caddyfile: { content: caddyfile(c) },
    prometheus: { content: read(templates, 'observability/prometheus/prometheus.yml') },
    prometheus_rules: { content: read(templates, 'observability/prometheus/rules/ghr-alerts.yml') },
    alertmanager: { content: alertmanagerConfig(c) },
    loki: { content: read(templates, 'observability/loki/loki.yml') },
    tempo: { content: read(templates, 'observability/tempo/tempo.yml') },
    alloy: {
      content: read(templates, 'observability/alloy/config.alloy').replace(
        'com.docker.compose.project=global-hr-platform',
        `com.docker.compose.project=${PROJECT}`,
      ),
    },
    grafana_datasources: {
      content: read(templates, 'observability/grafana/provisioning/datasources/datasources.yml'),
    },
    grafana_dashboards: {
      content: read(templates, 'observability/grafana/provisioning/dashboards/dashboards.yml'),
    },
    setup_roles: { content: read(templates, 'postgres/setup-roles.sql') },
    docker_init: { content: read(templates, 'postgres/docker-init.sh') },
    backup_loop: { content: read(templates, 'backup/backup-loop.sh') },
    ...Object.fromEntries(
      dashboards.map((f) => [
        `dashboard_${f.replace(/\W/g, '_')}`,
        { content: read(templates, `observability/grafana/dashboards/${f}`) },
      ]),
    ),
  };

  const secretsUsed = [
    ...STACK_SECRET_NAMES,
    ...([
      'database_url',
      'worker_database_url',
      'database_migration_url',
      'platform_database_url',
      'backup_database_url',
      'redis_url',
      'redis_exporter_passwords',
      'mail_smtp_password',
    ] as const),
  ];
  const secrets = Object.fromEntries(
    secretsUsed.map((n) => [n, { environment: secretEnvName(n) }]),
  );

  const services: Record<string, Service> = {
    postgres: {
      image: 'postgres:18-alpine',
      environment: {
        POSTGRES_PASSWORD_FILE: run('postgres_password'),
        GHR_OWNER_PASSWORD_FILE: run('ghr_owner_password'),
        GHR_APP_PASSWORD_FILE: run('ghr_app_password'),
        GHR_WORKER_PASSWORD_FILE: run('ghr_worker_password'),
        GHR_BACKUP_PASSWORD_FILE: run('ghr_backup_password'),
        GHR_PLATFORM_PASSWORD_FILE: run('ghr_platform_password'),
      },
      secrets: [
        'postgres_password',
        'ghr_owner_password',
        'ghr_app_password',
        'ghr_worker_password',
        'ghr_backup_password',
        'ghr_platform_password',
      ],
      configs: [
        { source: 'setup_roles', target: '/docker-entrypoint-initdb.d/setup-roles.sql.inc' },
        // Exécutable (mode 0555) : exécuté par l'entrypoint, et non « sourcé » dans son shell
        {
          source: 'docker_init',
          target: '/docker-entrypoint-initdb.d/10-ghr-init.sh',
          mode: 0o555,
        },
      ],
      volumes: ['pgdata:/var/lib/postgresql'],
      healthcheck: {
        test: ['CMD-SHELL', 'pg_isready -U postgres -d ghr_dev'],
        interval: '5s',
        retries: 30,
      },
      networks: ['internal'],
      restart: 'unless-stopped',
    },
    migrate: {
      image: imageOf(c, 'migrate'),
      depends_on: { postgres: { condition: 'service_healthy' } },
      environment: {
        DATABASE_MIGRATION_URL_FILE: run('database_migration_url'),
        GHR_VAULT_DISABLED: 'true',
      },
      secrets: ['database_migration_url'],
      networks: ['internal'],
      restart: 'no',
    },
    api: {
      ...hardening,
      image: imageOf(c, 'api'),
      depends_on: {
        migrate: { condition: 'service_completed_successfully' },
        'secrets-init': { condition: 'service_completed_successfully' },
        redis: { condition: 'service_healthy' },
      },
      environment: {
        ...otel,
        NODE_ENV: 'production',
        OTEL_SERVICE_NAME: 'ghr-api',
        API_PORT: '4000',
        TRUST_PROXY: 'uniquelocal',
        WEB_ORIGIN: `https://${c.domain}`,
        LOG_LEVEL: 'info',
        DATABASE_URL_FILE: run('database_url'),
        PLATFORM_DATABASE_URL_FILE: run('platform_database_url'),
        AUTH_JWT_PRIVATE_KEY_FILE: run('auth_jwt_private_key'),
        PLATFORM_ENCRYPTION_KEY_FILE: run('platform_encryption_key'),
        REDIS_URL_FILE: run('redis_url'),
        STORAGE_S3_ENDPOINT: 'http://minio:9000',
        STORAGE_S3_BUCKET: 'ghr-files',
        STORAGE_S3_ACCESS_KEY_FILE: run('s3_access_key'),
        STORAGE_S3_SECRET_KEY_FILE: run('s3_secret_key'),
        ANTIVIRUS_MODE: 'clamav',
        CLAMAV_HOST: 'clamav',
        CLAMAV_PORT: '3310',
        GHR_VAULT_DISABLED: 'true',
        ...mail,
      },
      volumes: ['apisecrets:/run/secrets:ro'],
    },
    worker: {
      ...hardening,
      image: imageOf(c, 'worker'),
      depends_on: {
        migrate: { condition: 'service_completed_successfully' },
        'secrets-init': { condition: 'service_completed_successfully' },
      },
      environment: {
        ...otel,
        NODE_ENV: 'production',
        OTEL_SERVICE_NAME: 'ghr-worker',
        LOG_LEVEL: 'info',
        WORKER_DATABASE_URL_FILE: run('worker_database_url'),
        GHR_VAULT_DISABLED: 'true',
      },
      volumes: ['workersecrets:/run/secrets:ro'],
    },
    /**
     * Les services en lecture seule (api, worker) ne peuvent pas recevoir de secrets
     * `environment` (Compose les copie dans le conteneur) : ce service ponctuel les reçoit et
     * les dépose, par service, dans un volume dédié (propriétaire node, droits 0400), monté
     * en lecture seule sur /run/secrets. Rejoué à chaque démarrage (secret modifié → à jour).
     */
    'secrets-init': {
      image: 'postgres:18-alpine',
      entrypoint: ['/bin/sh', '-c', secretsInitScript()],
      secrets: [...new Set([...SECRETS_BY_SERVICE.api, ...SECRETS_BY_SERVICE.worker])],
      volumes: ['apisecrets:/out/api', 'workersecrets:/out/worker'],
      network_mode: 'none',
      security_opt: ['no-new-privileges:true'],
      restart: 'no',
    },
    web: {
      ...hardening,
      image: imageOf(c, 'web'),
      depends_on: ['api'],
      environment: { API_INTERNAL_URL: 'http://api:4000' },
    },
    caddy: {
      image: 'caddy:2.10-alpine',
      depends_on: ['web', 'api'],
      ports: [`${c.bindAddress}:443:443`, `${c.bindAddress}:80:80`],
      configs: [{ source: 'caddyfile', target: '/etc/caddy/Caddyfile' }],
      volumes: ['caddy_data:/data'],
      networks: ['internal'],
      restart: 'unless-stopped',
    },
    redis: {
      image: 'redis:7.4-alpine',
      command: [
        'sh',
        '-c',
        'exec redis-server --requirepass "$$(cat /run/secrets/redis_password)" --save "" --appendonly no --maxmemory 128mb --maxmemory-policy allkeys-lru',
      ],
      secrets: ['redis_password'],
      healthcheck: {
        test: [
          'CMD-SHELL',
          'redis-cli -a "$$(cat /run/secrets/redis_password)" --no-auth-warning ping | grep -q PONG',
        ],
        interval: '5s',
        retries: 10,
      },
      security_opt: ['no-new-privileges:true'],
      networks: ['internal'],
      restart: 'unless-stopped',
    },
    minio: {
      image:
        'cgr.dev/chainguard/minio@sha256:e9cf6b99c226e9539ed0f14b6f00e37b07da153c7ba1f4f8709c807574b471ec',
      command: ['server', '/data'],
      environment: {
        MINIO_ROOT_USER_FILE: 's3_access_key',
        MINIO_ROOT_PASSWORD_FILE: 's3_secret_key',
      },
      secrets: ['s3_access_key', 's3_secret_key'],
      volumes: ['miniodata:/data'],
      security_opt: ['no-new-privileges:true'],
      networks: ['internal'],
      restart: 'unless-stopped',
    },
    clamav: {
      image: 'clamav/clamav:1.4',
      volumes: ['clamavdata:/var/lib/clamav'],
      security_opt: ['no-new-privileges:true'],
      networks: ['internal'],
      restart: 'unless-stopped',
    },
    backup: {
      image: 'postgres:18-alpine',
      entrypoint: ['/bin/sh', '/opt/ghr/backup-loop.sh'],
      // Après les migrations : la première sauvegarde (immédiate) porte sur une base complète
      depends_on: {
        postgres: { condition: 'service_healthy' },
        migrate: { condition: 'service_completed_successfully' },
      },
      environment: {
        BACKUP_DATABASE_URL_FILE: run('backup_database_url'),
        POSTGRES_PASSWORD_FILE: run('postgres_password'),
        BACKUP_ENCRYPTION_KEY_FILE: run('backup_encryption_key'),
        BACKUP_INTERVAL_SECONDS: String(c.backupIntervalHours * 3600),
        BACKUP_RETENTION_DAYS: String(c.backupRetentionDays),
        PUSHGATEWAY_URL: 'http://pushgateway:9091',
      },
      secrets: ['backup_database_url', 'postgres_password', 'backup_encryption_key'],
      configs: [{ source: 'backup_loop', target: '/opt/ghr/backup-loop.sh' }],
      volumes: ['backups:/backups'],
      security_opt: ['no-new-privileges:true'],
      networks: ['internal'],
      restart: 'unless-stopped',
    },
    prometheus: {
      image: 'prom/prometheus:v3.5.0',
      command: [
        '--config.file=/etc/prometheus/prometheus.yml',
        '--storage.tsdb.path=/prometheus',
        '--storage.tsdb.retention.time=15d',
      ],
      configs: [
        { source: 'prometheus', target: '/etc/prometheus/prometheus.yml' },
        { source: 'prometheus_rules', target: '/etc/prometheus/rules/ghr-alerts.yml' },
      ],
      volumes: ['promdata:/prometheus'],
      ports: ['127.0.0.1:9090:9090'],
      networks: ['internal'],
      restart: 'unless-stopped',
    },
    alertmanager: {
      image: 'prom/alertmanager:v0.28.1',
      command: ['--config.file=/etc/alertmanager/alertmanager.yml'],
      configs: [{ source: 'alertmanager', target: '/etc/alertmanager/alertmanager.yml' }],
      ...(c.smtp?.user && !local ? { secrets: ['mail_smtp_password'] } : {}),
      ports: ['127.0.0.1:9093:9093'],
      networks: ['internal'],
      restart: 'unless-stopped',
    },
    pushgateway: {
      image: 'prom/pushgateway:v1.11.1',
      networks: ['internal'],
      restart: 'unless-stopped',
    },
    'postgres-exporter': {
      image: 'quay.io/prometheuscommunity/postgres-exporter:v0.17.1',
      depends_on: { postgres: { condition: 'service_healthy' } },
      environment: {
        DATA_SOURCE_URI: 'postgres:5432/postgres?sslmode=disable',
        DATA_SOURCE_USER: 'postgres',
        DATA_SOURCE_PASS_FILE: run('postgres_password'),
      },
      secrets: ['postgres_password'],
      networks: ['internal'],
      restart: 'unless-stopped',
    },
    'redis-exporter': {
      image: 'oliver006/redis_exporter:v1.74.0',
      environment: {
        REDIS_ADDR: 'redis://redis:6379',
        REDIS_PASSWORD_FILE: run('redis_exporter_passwords'),
      },
      secrets: ['redis_exporter_passwords'],
      networks: ['internal'],
      restart: 'unless-stopped',
    },
    loki: {
      image: 'grafana/loki:3.5.1',
      command: ['-config.file=/etc/loki/loki.yml'],
      configs: [{ source: 'loki', target: '/etc/loki/loki.yml' }],
      volumes: ['lokidata:/loki'],
      networks: ['internal'],
      restart: 'unless-stopped',
    },
    tempo: {
      image: 'grafana/tempo:2.8.1',
      command: ['-config.file=/etc/tempo/tempo.yml'],
      configs: [{ source: 'tempo', target: '/etc/tempo/tempo.yml' }],
      volumes: ['tempodata:/var/tempo'],
      networks: ['internal'],
      restart: 'unless-stopped',
    },
    alloy: {
      image: 'grafana/alloy:v1.10.0',
      command: ['run', '/etc/alloy/config.alloy', '--storage.path=/var/lib/alloy'],
      configs: [{ source: 'alloy', target: '/etc/alloy/config.alloy' }],
      volumes: ['/var/run/docker.sock:/var/run/docker.sock:ro', 'alloydata:/var/lib/alloy'],
      networks: ['internal'],
      restart: 'unless-stopped',
    },
    grafana: {
      image: 'grafana/grafana:12.1.1',
      environment: {
        GF_SECURITY_ADMIN_USER: 'admin',
        GF_SECURITY_ADMIN_PASSWORD__FILE: run('grafana_admin_password'),
        GF_USERS_ALLOW_SIGN_UP: 'false',
        GF_AUTH_ANONYMOUS_ENABLED: 'false',
        GF_ANALYTICS_REPORTING_ENABLED: 'false',
        GF_ANALYTICS_CHECK_FOR_UPDATES: 'false',
        GF_DEFAULT_LOCALE: 'fr-FR',
      },
      secrets: ['grafana_admin_password'],
      configs: [
        {
          source: 'grafana_datasources',
          target: '/etc/grafana/provisioning/datasources/datasources.yml',
        },
        {
          source: 'grafana_dashboards',
          target: '/etc/grafana/provisioning/dashboards/dashboards.yml',
        },
        ...dashboards.map((f) => ({
          source: `dashboard_${f.replace(/\W/g, '_')}`,
          target: `/var/lib/grafana/dashboards/${f}`,
        })),
      ],
      volumes: ['grafanadata:/var/lib/grafana'],
      ports: ['127.0.0.1:3001:3000'],
      networks: ['internal'],
      restart: 'unless-stopped',
    },
  };
  if (local) {
    services['mailpit'] = {
      image: 'axllent/mailpit:v1.27',
      networks: ['internal'],
      restart: 'unless-stopped',
    };
  }

  return {
    name: PROJECT,
    services,
    // Docker Compose interpole `$` partout, y compris dans `configs.content` : `$$` restitue un
    // `$` littéral (scripts shell, règles d'alerte `$labels`, variables Grafana `${…}`)
    configs: Object.fromEntries(
      Object.entries(configs).map(([k, v]) => [k, { content: escapeInterpolation(v.content) }]),
    ),
    secrets,
    networks: { internal: {} },
    volumes: Object.fromEntries(
      [
        'pgdata',
        'caddy_data',
        'miniodata',
        'clamavdata',
        'backups',
        'promdata',
        'lokidata',
        'tempodata',
        'alloydata',
        'grafanadata',
        'apisecrets',
        'workersecrets',
      ].map((v) => [v, {}]),
    ),
  };
}
