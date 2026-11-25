/**
 * Lectures mémorisées le temps d'un calcul (ADR-082).
 *
 * Le tableau de bord calcule plusieurs indicateurs qui relisent les mêmes tables (sociétés,
 * candidatures, périodes de paie…) : chaque aller-retour vers la base coûte la latence du
 * réseau (≈ 55 ms vers une base distante). Dans un calcul en LECTURE SEULE exécuté dans UNE
 * transaction (instantané cohérent), une lecture identique — même modèle, même opération, mêmes
 * arguments — n'est donc envoyée qu'une fois.
 *
 * Règles :
 *  - à n'utiliser que pour des calculs sans écriture (les écritures et `$queryRaw` passent
 *    directement, sans mémorisation) ;
 *  - chaque appelant reçoit sa propre copie du tableau de résultats (un tri en place chez l'un
 *    ne modifie pas le résultat d'un autre) ; les lignes, elles, sont partagées et ne doivent
 *    pas être modifiées ;
 *  - une lecture en échec n'est pas mémorisée.
 */
const MEMOIZED_OPERATIONS = new Set([
  'findMany',
  'findFirst',
  'findUnique',
  'count',
  'aggregate',
  'groupBy',
]);

/** Clé stable des arguments (BigInt, Date et Decimal sérialisés sans ambiguïté) */
export function readKey(model: string, operation: string, args: unknown): string {
  return `${model}.${operation}:${JSON.stringify(args ?? null, (_k, v: unknown) =>
    typeof v === 'bigint' ? `bigint:${v.toString()}` : v,
  )}`;
}

const copy = (value: unknown) => (Array.isArray(value) ? [...value] : value);

export interface ReadCacheStats {
  /** Lectures demandées */
  requested: number;
  /** Lectures réellement envoyées à la base */
  executed: number;
}

export function withReadCache<T extends object>(
  tx: T,
  stats: ReadCacheStats = { requested: 0, executed: 0 },
): T {
  const cache = new Map<string, Promise<unknown>>();
  const delegates = new Map<string, unknown>();

  const wrapDelegate = (model: string, delegate: object) =>
    new Proxy(delegate, {
      get(target, operation, receiver) {
        const value: unknown = Reflect.get(target, operation, receiver);
        if (typeof value !== 'function') return value;
        const fn = value as (...args: unknown[]) => unknown;
        if (typeof operation !== 'string' || !MEMOIZED_OPERATIONS.has(operation))
          return fn.bind(target);
        return (args?: unknown) => {
          stats.requested += 1;
          const key = readKey(model, operation, args);
          let pending = cache.get(key);
          if (!pending) {
            stats.executed += 1;
            // Les promesses Prisma sont paresseuses : Promise.resolve déclenche la requête
            pending = Promise.resolve(fn.call(target, args));
            cache.set(key, pending);
            pending.catch(() => cache.delete(key));
          }
          return pending.then(copy);
        };
      },
    });

  return new Proxy(tx, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver);
      if (typeof prop !== 'string' || prop.startsWith('$') || prop === 'then')
        return typeof value === 'function'
          ? (value as (...a: unknown[]) => unknown).bind(target)
          : value;
      if (value === null || typeof value !== 'object') return value;
      let delegate = delegates.get(prop);
      if (!delegate) {
        delegate = wrapDelegate(prop, value);
        delegates.set(prop, delegate);
      }
      return delegate;
    },
  });
}
