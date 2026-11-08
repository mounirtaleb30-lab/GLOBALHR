import { createHash } from 'node:crypto';
import type { PrismaClient } from './generated/prisma/client.js';
import { runInTenantContext } from './tenant-context.js';

/**
 * Intégrité du journal d'audit des tenants (ADR-046).
 *
 * 1. Chaque ligne porte `row_hash` = SHA-256 de son contenu CANONIQUE (version 2 : liste de
 *    champs fixe, valeurs nulles explicites, adresse IP normalisée, JSON à clés triées).
 * 2. Le worker scelle périodiquement les lignes par blocs contigus : nombre de lignes,
 *    empreinte de la suite des row_hash, chaînage au sceau précédent.
 * 3. Le vérificateur recalcule tout : une ligne modifiée, supprimée ou insérée après coup
 *    dans une période scellée, ou un sceau retiré ou altéré, est détecté.
 */

export const AUDIT_HASH_VERSION = 2;
/** Délai avant scellement : aucune transaction applicative n'est encore ouverte (≤ 20 s) */
export const SEAL_DELAY_MS = 5 * 60_000;
/** Lignes lues par lot lors de la vérification */
const VERIFY_BATCH = 2_000;

/** Sérialisation canonique (clés triées, `undefined` omis) */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

/**
 * Forme canonique d'une adresse IP, identique à l'écriture et à la relecture depuis le type
 * `inet` : IPv6 compressée en minuscules, IPv4 mappée (`::ffff:a.b.c.d`) ramenée en IPv4.
 */
export function normalizeIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const value = ip.trim().replace(/\/(32|128)$/, '');
  if (!value.includes(':')) return value;
  let host: string;
  try {
    host = new URL(`http://[${value}]/`).hostname.slice(1, -1);
  } catch {
    return value.toLowerCase();
  }
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
  if (mapped) {
    const [hi, lo] = [parseInt(mapped[1]!, 16), parseInt(mapped[2]!, 16)];
    return [hi >> 8, hi & 255, lo >> 8, lo & 255].join('.');
  }
  return host;
}

export interface AuditRowContent {
  id: string;
  tenantId: string;
  occurredAt: Date;
  actorUserId: string | null;
  actorType: string;
  sessionId: string | null;
  requestId: string | null;
  ip: string | null;
  module: string;
  action: string;
  entityType: string | null;
  entityId: string | null;
  outcome: string;
  beforeData: unknown;
  afterData: unknown;
}

const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest();

/** Empreinte canonique (version 2) d'une ligne du journal */
export function auditRowHash(row: AuditRowContent): Buffer {
  return sha256(
    canonicalJson({
      v: AUDIT_HASH_VERSION,
      id: row.id,
      tenantId: row.tenantId,
      occurredAt: row.occurredAt.toISOString(),
      actorUserId: row.actorUserId ?? null,
      actorType: row.actorType,
      sessionId: row.sessionId ?? null,
      requestId: row.requestId ?? null,
      ip: normalizeIp(row.ip),
      module: row.module,
      action: row.action,
      entityType: row.entityType ?? null,
      entityId: row.entityId ?? null,
      outcome: row.outcome,
      beforeData: row.beforeData ?? null,
      afterData: row.afterData ?? null,
    }),
  );
}

/** Données JSON telles que la base les restituera (clés triées, `undefined` retirés) */
export function toAuditJson<T>(value: T | undefined): T | null {
  return value === undefined || value === null ? null : (JSON.parse(canonicalJson(value)) as T);
}

export interface SealContent {
  tenantId: string;
  seq: number;
  periodStart: Date | null;
  periodEnd: Date;
  rowCount: number;
  rowsDigest: Uint8Array;
  prevHash: Uint8Array | null;
}

const hex = (b: Uint8Array | null) => (b ? Buffer.from(b).toString('hex') : null);

export function sealHash(seal: SealContent): Buffer {
  return sha256(
    canonicalJson({
      tenantId: seal.tenantId,
      seq: seal.seq,
      periodStart: seal.periodStart?.toISOString() ?? null,
      periodEnd: seal.periodEnd.toISOString(),
      rowCount: seal.rowCount,
      rowsDigest: hex(seal.rowsDigest),
      prevHash: hex(seal.prevHash),
    }),
  );
}

const periodFilter = (start: Date | null, end: Date) => ({
  occurredAt: { ...(start ? { gt: start } : {}), lte: end },
});

/**
 * Pose le sceau suivant pour un tenant, sur les lignes antérieures à `maintenant - 5 min`,
 * « maintenant » étant l'horloge de la BASE (référence commune à toutes les instances).
 * Renvoie null s'il n'y a rien à sceller. Sûr en concurrence (seq unique par tenant).
 * `delayMs` : réduit uniquement par les tests (0 = sceller tout ce qui est validé).
 */
export async function sealTenantAudit(
  client: PrismaClient,
  tenantId: string,
  options: { delayMs?: number } = {},
): Promise<{ seq: number; rowCount: number; periodEnd: Date } | null> {
  const delayMs = options.delayMs ?? SEAL_DELAY_MS;
  return runInTenantContext(
    client,
    { tenantId },
    async (tx) => {
      const [{ now }] = await tx.$queryRaw<[{ now: Date }]>`SELECT now() AS now`;
      const cutoff = new Date(now.getTime() - delayMs);
      const last = await tx.auditSeal.findFirst({ orderBy: { seq: 'desc' } });
      if (last && last.periodEnd >= cutoff) return null;
      const start = last?.periodEnd ?? null;
      const digest = createHash('sha256');
      let rowCount = 0;
      let lastEnd: Date | null = null;
      let cursor: string | undefined;
      for (;;) {
        const rows = await tx.auditLog.findMany({
          where: periodFilter(start, cutoff),
          orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
          select: { id: true, occurredAt: true, rowHash: true },
          take: VERIFY_BATCH,
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        });
        for (const r of rows) {
          digest.update(r.rowHash);
          lastEnd = r.occurredAt;
        }
        rowCount += rows.length;
        if (rows.length < VERIFY_BATCH) break;
        cursor = rows.at(-1)!.id;
      }
      if (rowCount === 0 || !lastEnd) return null;
      // La période se termine à la coupure : les lignes ultérieures iront au sceau suivant
      const content: SealContent = {
        tenantId,
        seq: (last?.seq ?? 0) + 1,
        periodStart: start,
        periodEnd: cutoff,
        rowCount,
        rowsDigest: new Uint8Array(digest.digest()),
        prevHash: last ? new Uint8Array(last.sealHash) : null,
      };
      await tx.auditSeal.create({
        data: {
          ...content,
          rowsDigest: new Uint8Array(content.rowsDigest),
          prevHash: content.prevHash ? new Uint8Array(content.prevHash) : null,
          sealHash: new Uint8Array(sealHash(content)),
        },
        select: { id: true },
      });
      return { seq: content.seq, rowCount, periodEnd: cutoff };
    },
    { timeoutMs: 120_000 },
  );
}

export type IntegrityIssue =
  | { type: 'ROW_TAMPERED'; rowId: string }
  | { type: 'BLOCK_MISMATCH'; seq: number; expectedRows: number; actualRows: number }
  | { type: 'SEAL_INVALID'; seq: number }
  | { type: 'CHAIN_BROKEN'; seq: number };

export interface IntegrityReport {
  status: 'VERIFIED' | 'BROKEN';
  verifiedAt: string;
  seals: number;
  sealedRows: number;
  sealedThrough: string | null;
  /** Lignes postérieures au dernier sceau (normal : scellement périodique) */
  pendingRows: number;
  /** Lignes antérieures au scellement (v1) contrôlées par le sceau seul */
  legacyRows: number;
  issues: IntegrityIssue[];
}

const MAX_ISSUES = 50;

/** Vérifie l'intégralité du journal d'un tenant (lectures sous son contexte RLS) */
export async function verifyTenantAudit(
  client: PrismaClient,
  tenantId: string,
): Promise<IntegrityReport> {
  return runInTenantContext(
    client,
    { tenantId },
    async (tx) => {
      const issues: IntegrityIssue[] = [];
      const report = (issue: IntegrityIssue) => {
        if (issues.length < MAX_ISSUES) issues.push(issue);
      };
      const seals = await tx.auditSeal.findMany({ orderBy: { seq: 'asc' } });
      let sealedRows = 0;
      let legacyRows = 0;
      let prev: (typeof seals)[number] | null = null;

      for (const [index, seal] of seals.entries()) {
        // Chaînage : séquence continue, période contiguë, empreinte du précédent
        const chained =
          seal.seq === index + 1 &&
          (prev
            ? seal.prevHash !== null &&
              Buffer.from(seal.prevHash).equals(Buffer.from(prev.sealHash)) &&
              seal.periodStart?.getTime() === prev.periodEnd.getTime()
            : seal.prevHash === null && seal.periodStart === null);
        if (!chained) report({ type: 'CHAIN_BROKEN', seq: seal.seq });
        if (!Buffer.from(seal.sealHash).equals(sealHash(seal))) {
          report({ type: 'SEAL_INVALID', seq: seal.seq });
        }

        const digest = createHash('sha256');
        let count = 0;
        let cursor: string | undefined;
        for (;;) {
          const rows = await tx.auditLog.findMany({
            where: periodFilter(seal.periodStart, seal.periodEnd),
            orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
            take: VERIFY_BATCH,
            ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
          });
          for (const row of rows) {
            digest.update(row.rowHash);
            if (row.hashVersion === AUDIT_HASH_VERSION) {
              if (!Buffer.from(row.rowHash).equals(auditRowHash(row))) {
                report({ type: 'ROW_TAMPERED', rowId: row.id });
              }
            } else {
              legacyRows++;
            }
          }
          count += rows.length;
          if (rows.length < VERIFY_BATCH) break;
          cursor = rows.at(-1)!.id;
        }
        sealedRows += count;
        if (count !== seal.rowCount || !digest.digest().equals(Buffer.from(seal.rowsDigest))) {
          report({
            type: 'BLOCK_MISMATCH',
            seq: seal.seq,
            expectedRows: seal.rowCount,
            actualRows: count,
          });
        }
        prev = seal;
      }

      // Lignes non encore scellées : leur contenu est néanmoins contrôlé
      const pending = await tx.auditLog.findMany({
        where: prev ? { occurredAt: { gt: prev.periodEnd } } : {},
        orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
        take: VERIFY_BATCH * 5,
      });
      for (const row of pending) {
        if (row.hashVersion === AUDIT_HASH_VERSION) {
          if (!Buffer.from(row.rowHash).equals(auditRowHash(row))) {
            report({ type: 'ROW_TAMPERED', rowId: row.id });
          }
        } else {
          legacyRows++;
        }
      }
      const pendingRows = await tx.auditLog.count({
        where: prev ? { occurredAt: { gt: prev.periodEnd } } : {},
      });

      return {
        status: issues.length === 0 ? 'VERIFIED' : 'BROKEN',
        verifiedAt: new Date().toISOString(),
        seals: seals.length,
        sealedRows,
        sealedThrough: prev?.periodEnd.toISOString() ?? null,
        pendingRows,
        legacyRows,
        issues,
      };
    },
    { timeoutMs: 300_000 },
  );
}
