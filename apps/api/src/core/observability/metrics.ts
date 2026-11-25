import { ghrMeter } from '@ghr/server-kit';

/**
 * Métriques métier de l'API (ADR-080), exposées au format Prometheus avec les métriques HTTP
 * de l'instrumentation. Attributs à faible cardinalité seulement (file, résultat, code
 * d'erreur) : jamais d'identifiant de client, d'utilisateur ni de donnée personnelle.
 */
const meter = ghrMeter();

/** Travaux traités par les files PostgreSQL (imports, paie, e-mails, rapports) */
const jobs = meter.createCounter('ghr_queue_jobs_total', {
  description: 'Travaux terminés par file et par résultat',
});
const duration = meter.createHistogram('ghr_queue_job_duration_seconds', {
  description: 'Durée de traitement d’un travail',
  unit: 's',
});
/** Erreurs renvoyées aux clients, par code stable (INVALID_CREDENTIALS, RATE_LIMITED…) */
const errors = meter.createCounter('ghr_http_errors_total', {
  description: 'Erreurs renvoyées par l’API, par code',
});
const rateLimitStore = meter.createCounter('ghr_rate_limit_store_errors_total', {
  description: 'Indisponibilités du stockage partagé des limites de débit (Redis)',
});

/** Dernière mesure des travaux en attente, par file (relevée lors des recherches périodiques) */
const pending = new Map<string, number>();
meter
  .createObservableGauge('ghr_queue_pending_jobs', {
    description: 'Travaux en attente ou à reprendre, par file',
  })
  .addCallback((result) => {
    for (const [queue, value] of pending) result.observe(value, { queue });
  });

export const appMetrics = {
  jobDone(queue: string, outcome: string, startedAt?: number) {
    jobs.add(1, { queue, outcome });
    if (startedAt !== undefined) duration.record((Date.now() - startedAt) / 1000, { queue });
  },
  pending(queue: string, value: number) {
    pending.set(queue, value);
  },
  error(code: string, status: number) {
    errors.add(1, { code, status_class: `${Math.floor(status / 100)}xx` });
  },
  rateLimitStoreError() {
    rateLimitStore.add(1);
  },
};
