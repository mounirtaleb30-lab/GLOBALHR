/**
 * Compteur d'allers-retours SQL des tests (ADR-082) : chaque requête envoyée par le pilote
 * PostgreSQL de Prisma est comptée. Sert de BUDGET de requêtes par appel d'API : avec une base
 * distante, chaque aller-retour coûte la latence du réseau (≈ 55 ms mesurés vers Aiven).
 */
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

type Query = (...args: unknown[]) => unknown;
const dbRequire = createRequire(
  resolve(import.meta.dirname, '../../../packages/database/package.json'),
);
const pg = createRequire(dbRequire.resolve('@prisma/adapter-pg'))('pg') as {
  Client: { prototype: { query: Query } };
};

let count = 0;
let installed: Query | null = null;

export function installQueryCounter(): () => void {
  if (!installed) {
    const original = pg.Client.prototype.query;
    installed = original;
    pg.Client.prototype.query = function (this: unknown, ...args: unknown[]) {
      count += 1;
      return original.apply(this, args);
    };
  }
  return () => {
    if (installed) pg.Client.prototype.query = installed;
    installed = null;
  };
}

/** Nombre de requêtes SQL envoyées pendant `fn` (appels exécutés un par un) */
export async function countQueries<T>(
  fn: () => Promise<T>,
): Promise<{ result: T; queries: number }> {
  const before = count;
  const result = await fn();
  return { result, queries: count - before };
}
