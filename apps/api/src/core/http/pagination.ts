/**
 * Pagination par curseur (keyset) : tri STABLE sur (date décroissante, id décroissant),
 * le curseur étant l'identifiant du dernier élément renvoyé. Pas d'OFFSET : performances
 * constantes quel que soit le rang de la page.
 *
 * Le tri ne repose pas sur l'ordre des UUID : certaines données (seeds) ont des
 * identifiants déterministes (UUID v5) non chronologiques.
 */
export interface CursorPage<T> {
  data: T[];
  page: { limit: number; nextCursor: string | null };
}

export function cursorArgs<F extends string>(
  query: { limit: number; cursor?: string | undefined },
  dateField: F,
) {
  return {
    take: query.limit + 1,
    orderBy: [{ [dateField]: 'desc' as const }, { id: 'desc' as const }] as Array<
      Record<F | 'id', 'desc'>
    >,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  };
}

export function toCursorPage<R extends { id: string }, T>(
  rows: R[],
  limit: number,
  map: (row: R) => T,
): CursorPage<T> {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  return {
    data: items.map(map),
    page: { limit, nextCursor: hasMore ? (items.at(-1)?.id ?? null) : null },
  };
}

export const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
export const isoDay = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
export const dayToDate = (day: string) => new Date(`${day}T00:00:00.000Z`);
