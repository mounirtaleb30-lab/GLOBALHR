import { type Readiness, readinessSchema } from '@ghr/contracts';

export const READINESS_ENDPOINT = '/api/health/ready';

/** L'API ne répond pas, ou pas avec une réponse de santé valide */
export class ApiUnreachableError extends Error {
  constructor(message = 'API unreachable') {
    super(message);
    this.name = 'ApiUnreachableError';
  }
}

/**
 * Lit l'état de disponibilité. Un 503 est une réponse VALIDE (l'API répond mais signale
 * un composant indisponible) : seul un échec réseau ou une réponse non conforme est une erreur.
 */
export async function fetchReadiness(signal?: AbortSignal): Promise<Readiness> {
  let response: Response;
  try {
    response = await fetch(READINESS_ENDPOINT, {
      cache: 'no-store',
      signal,
      headers: { Accept: 'application/json' },
    });
  } catch {
    throw new ApiUnreachableError();
  }
  if (response.status !== 200 && response.status !== 503) {
    throw new ApiUnreachableError(`Unexpected status ${response.status}`);
  }
  const parsed = readinessSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) {
    throw new ApiUnreachableError('Invalid readiness payload');
  }
  return parsed.data;
}

/** Durée lisible et localisée (ex. « 2 h 5 min », « 2h 5m ») */
export function formatDuration(totalSeconds: number, locale: string): string {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const parts = hours > 0 ? { hours, minutes } : minutes > 0 ? { minutes } : { seconds };
  const DurationFormat = (
    Intl as unknown as {
      DurationFormat?: new (l: string, o: object) => { format(d: object): string };
    }
  ).DurationFormat;
  if (DurationFormat) {
    return new DurationFormat(locale, { style: 'short' }).format(parts);
  }
  return Object.entries(parts)
    .map(([unit, value]) =>
      new Intl.NumberFormat(locale, {
        style: 'unit',
        unit: unit.slice(0, -1),
        unitDisplay: 'short',
      }).format(value),
    )
    .join(' ');
}
