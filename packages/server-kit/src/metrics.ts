import { metrics } from '@opentelemetry/api';

/**
 * Compteurs et mesures métier (ADR-080) : API OpenTelemetry seule — sans effet (no-op) tant
 * que la télémétrie n'est pas démarrée (`@ghr/server-kit/telemetry`). Aucun attribut ne porte
 * de donnée personnelle ni d'identifiant de client.
 */
export const ghrMeter = () => metrics.getMeter('ghr');
