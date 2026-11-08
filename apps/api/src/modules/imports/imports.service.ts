import {
  IMPORT_COLUMNS,
  IMPORT_ROW_STATUSES,
  type ImportJobDto,
  type ImportKind,
  type ImportRowDto,
  type ImportRowError,
  type ImportRowStatus,
  type importRowsQuerySchema,
} from '@ghr/contracts';
import type { Prisma, TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { BusinessRuleError, ResourceNotFoundError } from '../../core/errors/domain-error.js';
import { ErrorCode } from '@ghr/contracts';
import { type CursorPage, toCursorPage } from '../../core/http/pagination.js';
import { parseImportFile } from './import-file.js';
import { ImportRunner } from './import-runner.js';
import { CapabilityService } from '../../core/authorization/capability.service.js';
import { DomainError } from '../../core/errors/domain-error.js';
import { IMPORT_KIND_MODULES, IMPORT_LABELS } from './import-handlers.js';

type JobRow = Prisma.ImportJobGetPayload<{
  include: { author: { select: { displayName: true } } };
}>;

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** Cellule du rapport : protégée contre l'injection de formule dans un tableur */
const csvCell = (value: string) => {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[";\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

@Injectable()
export class ImportsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly runner: ImportRunner,
    private readonly capabilities: CapabilityService,
  ) {}

  private async counts(tx: TenantTransaction, jobIds: string[]) {
    const rows = await tx.importRow.groupBy({
      by: ['jobId', 'status'],
      where: { jobId: { in: jobIds } },
      _count: { _all: true },
    });
    const result = new Map<string, Record<ImportRowStatus, number>>();
    for (const id of jobIds) {
      result.set(
        id,
        Object.fromEntries(IMPORT_ROW_STATUSES.map((s) => [s, 0])) as Record<
          ImportRowStatus,
          number
        >,
      );
    }
    for (const r of rows) result.get(r.jobId)![r.status] = r._count._all;
    return result;
  }

  private toDto(job: JobRow, counts: Record<ImportRowStatus, number>): ImportJobDto {
    return {
      id: job.id,
      kind: job.kind,
      status: job.status,
      fileName: job.fileName,
      totalRows: job.totalRows,
      counts,
      createdBy: job.author.displayName,
      createdAt: job.createdAt.toISOString(),
      simulatedAt: iso(job.simulatedAt),
      startedAt: iso(job.startedAt),
      completedAt: iso(job.completedAt),
      error: job.error,
    };
  }

  private async job(tx: TenantTransaction, id: string) {
    const job = await tx.importJob.findUnique({
      where: { id },
      include: { author: { select: { displayName: true } } },
    });
    if (!job) throw new ResourceNotFoundError();
    return job;
  }

  private async dto(id: string): Promise<ImportJobDto> {
    return this.db.run(async (tx) => {
      const job = await this.job(tx, id);
      return this.toDto(job, (await this.counts(tx, [id])).get(id)!);
    });
  }

  /**
   * Dépôt : lecture du fichier (refus global s'il est inexploitable), lignes enregistrées,
   * simulation lancée aussitôt en arrière-plan
   */
  async create(kind: ImportKind, bytes: Buffer, fileName: string): Promise<ImportJobDto> {
    const actor = currentTenantActor();
    // Import réservé à un module sous licence (ex. soldes de congés) : refus immédiat
    const module = IMPORT_KIND_MODULES[kind];
    if (module && !(await this.capabilities.modules(actor.tenantId)).has(module)) {
      throw new DomainError(
        ErrorCode.MODULE_DISABLED,
        403,
        'This import requires a module that is not enabled for your workspace.',
      );
    }
    const rows = await parseImportFile(bytes, IMPORT_COLUMNS[kind]);
    const label = IMPORT_LABELS[kind];
    const id = await this.db.run(async (tx) => {
      const job = await tx.importJob.create({
        data: {
          tenantId: actor.tenantId,
          kind,
          status: 'SIMULATING',
          fileName,
          totalRows: rows.length,
          createdBy: actor.userId,
        },
      });
      for (let i = 0; i < rows.length; i += 500) {
        await tx.importRow.createMany({
          data: rows.slice(i, i + 500).map((r) => ({
            tenantId: actor.tenantId,
            jobId: job.id,
            rowNumber: r.rowNumber,
            data: r.values,
            label: label(r.values),
          })),
        });
      }
      await recordUserAudit(tx, actor.tenantId, {
        module: 'employee',
        action: 'import.created',
        entityType: 'import',
        entityId: job.id,
        after: { kind, fileName, rows: rows.length },
      });
      return job.id;
    });
    this.runner.schedule(actor.tenantId, id);
    return this.dto(id);
  }

  async list(query: {
    limit: number;
    cursor?: string | undefined;
  }): Promise<CursorPage<ImportJobDto>> {
    return this.db.run(async (tx) => {
      const jobs = await tx.importJob.findMany({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
        ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
        include: { author: { select: { displayName: true } } },
      });
      const counts = await this.counts(
        tx,
        jobs.map((j) => j.id),
      );
      return toCursorPage(jobs, query.limit, (j) => this.toDto(j, counts.get(j.id)!));
    });
  }

  get(id: string): Promise<ImportJobDto> {
    return this.dto(id);
  }

  async rows(
    id: string,
    query: z.infer<typeof importRowsQuerySchema>,
  ): Promise<CursorPage<ImportRowDto>> {
    return this.db.run(async (tx) => {
      await this.job(tx, id);
      const rows = await tx.importRow.findMany({
        where: { jobId: id, ...(query.status ? { status: query.status } : {}) },
        orderBy: { rowNumber: 'asc' },
        take: query.limit + 1,
        ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
        select: {
          id: true,
          rowNumber: true,
          label: true,
          status: true,
          errors: true,
          entityId: true,
        },
      });
      return toCursorPage(rows, query.limit, (r) => ({
        rowNumber: r.rowNumber,
        label: r.label,
        status: r.status,
        errors: r.errors as unknown as ImportRowError[],
        entityId: r.entityId,
      }));
    });
  }

  /** Rapport d'anomalies (CSV) : ligne, libellé, statut, colonne, anomalie — sans les valeurs */
  async report(id: string): Promise<{ fileName: string; content: Buffer }> {
    return this.db.run(async (tx) => {
      const job = await this.job(tx, id);
      const rows = await tx.importRow.findMany({
        where: { jobId: id },
        orderBy: { rowNumber: 'asc' },
        select: { rowNumber: true, label: true, status: true, errors: true },
      });
      const lines = [['row', 'label', 'status', 'column', 'code', 'message'].join(';')];
      for (const r of rows) {
        const errors = r.errors as unknown as ImportRowError[];
        const entries = errors.length ? errors : [null];
        for (const e of entries) {
          lines.push(
            [
              String(r.rowNumber),
              r.label,
              r.status,
              e?.column ?? '',
              e?.code ?? '',
              e?.message ?? '',
            ]
              .map(csvCell)
              .join(';'),
          );
        }
      }
      return {
        fileName: `${job.fileName.replace(/\.[^.]+$/, '')}-rapport.csv`,
        // BOM : ouverture correcte des accents dans Excel
        content: Buffer.from(`\uFEFF${lines.join('\r\n')}\r\n`, 'utf8'),
      };
    });
  }

  private async transition(
    id: string,
    action: string,
    run: (tx: TenantTransaction, job: JobRow) => Promise<boolean>,
  ): Promise<ImportJobDto> {
    const actor = currentTenantActor();
    const schedule = await this.db.run(async (tx) => {
      await tx.$queryRaw`SELECT id FROM import_jobs WHERE id = ${id}::uuid FOR UPDATE`;
      const job = await this.job(tx, id);
      const scheduled = await run(tx, job);
      await recordUserAudit(tx, actor.tenantId, {
        module: 'employee',
        action,
        entityType: 'import',
        entityId: id,
        after: { kind: job.kind },
      });
      return scheduled;
    });
    if (schedule) this.runner.schedule(actor.tenantId, id);
    return this.dto(id);
  }

  private invalidState(message: string): never {
    throw new BusinessRuleError(ErrorCode.INVALID_STATE_TRANSITION, message, 409);
  }

  /** Exécution des lignes valides ; les lignes invalides ne sont pas exécutées */
  run(id: string) {
    return this.transition(id, 'import.started', async (tx, job) => {
      if (job.status !== 'SIMULATED') this.invalidState('Only a simulated import can be run.');
      if (!(await tx.importRow.count({ where: { jobId: id, status: 'VALID' } }))) {
        this.invalidState('The import has no valid row.');
      }
      await tx.importRow.updateMany({
        where: { jobId: id, status: 'INVALID' },
        data: { status: 'SKIPPED' },
      });
      await tx.importJob.update({ where: { id }, data: { status: 'QUEUED' } });
      return true;
    });
  }

  /** Reprise des lignes en échec (après correction des données de référence) */
  retry(id: string) {
    return this.transition(id, 'import.retried', async (tx, job) => {
      if (job.status !== 'COMPLETED_WITH_ERRORS') {
        this.invalidState('Only an import completed with errors can be retried.');
      }
      if (job.purgedAt) this.invalidState('The imported values have been erased (retention).');
      await tx.importRow.updateMany({
        where: { jobId: id, status: 'FAILED' },
        data: { status: 'VALID', errors: [] },
      });
      await tx.importJob.update({
        where: { id },
        data: { status: 'QUEUED', completedAt: null, error: null },
      });
      return true;
    });
  }

  /** Annulation : les lignes non encore exécutées ne le seront pas (les appliquées restent) */
  cancel(id: string) {
    return this.transition(id, 'import.cancelled', async (tx, job) => {
      if (!['SIMULATING', 'SIMULATED', 'QUEUED', 'RUNNING'].includes(job.status)) {
        this.invalidState('This import can no longer be cancelled.');
      }
      await tx.importRow.updateMany({
        where: { jobId: id, status: { in: ['PENDING', 'VALID', 'INVALID'] } },
        data: { status: 'SKIPPED' },
      });
      await tx.importJob.update({
        where: { id },
        data: { status: 'CANCELLED', completedAt: new Date(), lockedBy: null, heartbeatAt: null },
      });
      return false;
    });
  }
}
