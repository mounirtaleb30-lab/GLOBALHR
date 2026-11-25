import { randomUUID } from 'node:crypto';
import {
  IMPORT_ENCRYPTED_KINDS,
  IMPORT_KIND_PERMISSIONS,
  type ImportKind,
  type ImportRowError,
} from '@ghr/contracts';
import type { Prisma, TenantTransaction } from '@ghr/database';
import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { APP_CONFIG, type AppConfig } from '../../config/app-config.js';
import { CapabilityService } from '../../core/authorization/capability.service.js';
import { RequestContext } from '../../core/context/request-context.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { DocumentsService, EmployeesService, LifecycleService } from '../employee/index.js';
import { LeaveRequestsService } from '../leave/index.js';
import { NotificationsService } from '../notifications/index.js';
import { OrgReferencesService, StructureService } from '../organization/index.js';
import { BankAccountsService, PayItemsService, PayProfilesService } from '../payroll/index.js';
import {
  SkillsService,
  TrainingCatalogService,
  TrainingSessionsService,
} from '../training/index.js';
import { TenantDataCipher } from '../../core/security/tenant-data-cipher.js';
import { type ImportHandler, toRowErrors } from './import-handlers.js';
import { allImportHandlers } from './import-registry.js';
import { appMetrics } from '../../core/observability/metrics.js';

/** Contexte du chiffrement des valeurs d'une ligne (identique à ImportsService) */
const rowContext = (id: string) => `import-row:${id}`;

/** Bail d'un import : au-delà sans signe de vie, une autre instance le reprend */
const LEASE_MS = 60_000;
const EXECUTION_BATCH = 25;
const SIMULATION_FLUSH = 100;

/** Libellé du type d'import dans les notifications */
const KIND_LABELS: Record<ImportKind, Record<string, string>> = {
  EMPLOYEES: { fr: 'Collaborateurs', en: 'Employees', ar: 'الموظفون' },
  ASSIGNMENT_CHANGES: {
    fr: 'Changements d’affectation',
    en: 'Assignment changes',
    ar: 'تغييرات التعيين',
  },
  ORG_UNITS: {
    fr: 'Unités organisationnelles',
    en: 'Organizational units',
    ar: 'الوحدات التنظيمية',
  },
  JOBS: { fr: 'Emplois', en: 'Jobs', ar: 'الوظائف' },
  CONTRACT_TYPES: { fr: 'Types de contrat', en: 'Contract types', ar: 'أنواع العقود' },
  TERMINATION_REASONS: { fr: 'Motifs de départ', en: 'Termination reasons', ar: 'أسباب المغادرة' },
  DOCUMENT_TYPES: { fr: 'Types de document', en: 'Document types', ar: 'أنواع الوثائق' },
  LEAVE_BALANCES: { fr: 'Soldes de congés', en: 'Leave balances', ar: 'أرصدة الإجازات' },
  EMPLOYEE_RECORDS: {
    fr: 'Dossiers complets',
    en: 'Complete employee records',
    ar: 'الملفات الكاملة للموظفين',
  },
  TRAINING_DOMAINS: { fr: 'Domaines de formation', en: 'Training domains', ar: 'مجالات التكوين' },
  TRAINING_PROVIDERS: {
    fr: 'Organismes de formation',
    en: 'Training providers',
    ar: 'هيئات التكوين',
  },
  TRAINING_REASONS: { fr: 'Motifs de formation', en: 'Training reasons', ar: 'أسباب التكوين' },
  SKILL_CATEGORIES: {
    fr: 'Catégories de compétences',
    en: 'Skill categories',
    ar: 'فئات الكفاءات',
  },
  SKILLS: { fr: 'Compétences', en: 'Skills', ar: 'الكفاءات' },
  TRAINING_COURSES: {
    fr: 'Catalogue des formations',
    en: 'Training catalog',
    ar: 'دليل التكوينات',
  },
  TRAINING_HISTORY: {
    fr: 'Historique des formations',
    en: 'Training history',
    ar: 'سجل التكوينات',
  },
};
const STATUS_LABELS: Record<string, Record<string, string>> = {
  COMPLETED: { fr: 'terminé', en: 'completed', ar: 'مكتمل' },
  COMPLETED_WITH_ERRORS: {
    fr: 'terminé avec erreurs',
    en: 'completed with errors',
    ar: 'مكتمل مع أخطاء',
  },
  FAILED: { fr: 'en échec', en: 'failed', ar: 'فاشل' },
};

class LeaseLost extends Error {}

interface RowResult {
  id: string;
  status: 'VALID' | 'INVALID' | 'FAILED';
  errors: ImportRowError[];
}

/**
 * Moteur des imports (ADR-056), dans l'API : la table `import_jobs` est la file d'attente.
 * - Un import est pris sous BAIL (instance + battement de cœur) : un import interrompu
 *   (redémarrage) est repris par la recherche périodique, sur n'importe quelle instance.
 * - Chaque ligne est exécutée AVEC LES DROITS DE L'AUTEUR, rechargés au moment du traitement
 *   (périmètres compris) : retirer le droit à l'auteur arrête l'import.
 * - Simulation : tout le fichier dans UNE transaction annulée, un point de sauvegarde par
 *   ligne (une ligne peut dépendre d'une précédente : unité parente, manager importé).
 * - Exécution : une transaction par ligne, son statut APPLIED validé avec elle (jamais
 *   appliquée deux fois après une reprise) ; une ligne en échec n'arrête pas les autres.
 */
@Injectable()
export class ImportRunner implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly instance = `api-${randomUUID()}`;
  private readonly handlers: Record<ImportKind, ImportHandler>;
  private readonly pending = new Set<string>();
  private queue: Promise<void> = Promise.resolve();
  private timer: NodeJS.Timeout | undefined;
  private stopping = false;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly db: TenantDatabase,
    private readonly capabilities: CapabilityService,
    private readonly logger: PinoLogger,
    employees: EmployeesService,
    lifecycle: LifecycleService,
    documents: DocumentsService,
    references: OrgReferencesService,
    structure: StructureService,
    leave: LeaveRequestsService,
    private readonly notifications: NotificationsService,
    private readonly cipher: TenantDataCipher,
    payProfiles: PayProfilesService,
    payItems: PayItemsService,
    bankAccounts: BankAccountsService,
    catalog: TrainingCatalogService,
    skills: SkillsService,
    sessions: TrainingSessionsService,
  ) {
    this.logger.setContext(ImportRunner.name);
    this.handlers = allImportHandlers({
      employees,
      lifecycle,
      documents,
      references,
      structure,
      leave,
      payProfiles,
      payItems,
      bankAccounts,
      catalog,
      skills,
      sessions,
      cipher,
      // Rechargé à chaque ligne : un module désactivé en cours d'import l'arrête
      modules: () => this.capabilities.modules(currentTenantActor().tenantId),
    });
  }

  onApplicationBootstrap(): void {
    if (!this.config.IMPORTS_RUNNER_ENABLED) return;
    const tick = () => {
      if (this.stopping) return;
      void this.sweep()
        .catch((error: unknown) => this.logger.error({ err: error }, 'Import sweep failed'))
        .finally(() => {
          if (!this.stopping) this.timer = setTimeout(tick, this.config.IMPORTS_SWEEP_INTERVAL_MS);
        });
    };
    this.timer = setTimeout(tick, Math.min(2000, this.config.IMPORTS_SWEEP_INTERVAL_MS));
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearTimeout(this.timer);
    await this.queue;
  }

  /** Demande de traitement (création, lancement) : immédiate sur cette instance */
  schedule(tenantId: string, jobId: string): void {
    if (!this.config.IMPORTS_RUNNER_ENABLED || this.stopping) return;
    const key = `${tenantId}:${jobId}`;
    if (this.pending.has(key)) return;
    this.pending.add(key);
    this.queue = this.queue
      .then(() => this.process(tenantId, jobId))
      .catch((error: unknown) => this.logger.error({ err: error, jobId }, 'Import failed'))
      .finally(() => this.pending.delete(key));
  }

  /** Imports à reprendre (bail libre ou expiré) de chaque tenant, et purge des valeurs */
  async sweep(): Promise<void> {
    const tenants = await this.prisma.client.tenant.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true },
    });
    const purgeBefore = new Date(Date.now() - this.config.IMPORTS_ROW_RETENTION_DAYS * 86_400_000);
    let waiting = 0;
    for (const { id: tenantId } of tenants) {
      if (this.stopping) return;
      const jobs = await this.inTenant(tenantId, async (tx) => {
        await this.purge(tx, purgeBefore);
        return tx.importJob.findMany({
          where: {
            status: { in: ['SIMULATING', 'QUEUED', 'RUNNING'] },
            OR: [{ lockedBy: null }, { heartbeatAt: { lt: new Date(Date.now() - LEASE_MS) } }],
          },
          select: { id: true },
          orderBy: { createdAt: 'asc' },
        });
      });
      waiting += jobs.length;
      for (const job of jobs) this.schedule(tenantId, job.id);
    }
    appMetrics.pending('imports', waiting);
  }

  /** Minimisation : valeurs des lignes effacées après le délai de conservation */
  private async purge(tx: TenantTransaction, before: Date) {
    const jobs = await tx.importJob.findMany({
      where: { purgedAt: null, completedAt: { lt: before } },
      select: { id: true },
    });
    if (!jobs.length) return;
    const ids = jobs.map((j) => j.id);
    await tx.importRow.updateMany({ where: { jobId: { in: ids } }, data: { data: {} } });
    await tx.importJob.updateMany({ where: { id: { in: ids } }, data: { purgedAt: new Date() } });
  }

  private inTenant<T>(tenantId: string, fn: (tx: TenantTransaction) => Promise<T>): Promise<T> {
    return RequestContext.run({ requestId: `import-sweep-${randomUUID()}`, tenantId }, () =>
      this.db.run(fn),
    );
  }

  /** Bail renouvelé ; faux si l'import a été annulé ou repris par une autre instance */
  private async heartbeat(jobId: string): Promise<boolean> {
    return this.db.detached(() =>
      this.db.run(async (tx) => {
        const renewed = await tx.importJob.updateMany({
          where: { id: jobId, lockedBy: this.instance, status: { not: 'CANCELLED' } },
          data: { heartbeatAt: new Date() },
        });
        return renewed.count === 1;
      }),
    );
  }

  private async process(tenantId: string, jobId: string): Promise<void> {
    if (this.stopping) return;
    const job = await this.inTenant(tenantId, async (tx) => {
      const claimed = await tx.importJob.updateMany({
        where: {
          id: jobId,
          status: { in: ['SIMULATING', 'QUEUED', 'RUNNING'] },
          OR: [
            { lockedBy: null },
            { lockedBy: this.instance },
            { heartbeatAt: { lt: new Date(Date.now() - LEASE_MS) } },
          ],
        },
        data: { lockedBy: this.instance, heartbeatAt: new Date() },
      });
      if (claimed.count !== 1) return null;
      return tx.importJob.findUniqueOrThrow({
        where: { id: jobId },
        include: { author: { select: { id: true, email: true, status: true } } },
      });
    });
    if (!job) return;

    // Droits de l'auteur, rechargés maintenant (un droit retiré arrête l'import)
    const capabilities = await this.capabilities.load(tenantId, job.createdBy);
    const allowed =
      job.author.status === 'ACTIVE' && capabilities.has(IMPORT_KIND_PERMISSIONS[job.kind]);
    const context = {
      requestId: `import-${jobId}`,
      tenantId,
      userId: job.createdBy,
      // Les actions d'un import sont journalisées sous l'identifiant de l'import
      sessionId: jobId,
      tenantUser: { email: job.author.email, capabilities },
    };
    await RequestContext.run(context, async () => {
      try {
        if (!allowed) {
          await this.finish(
            jobId,
            'FAILED',
            'The author of the import is no longer allowed to import.',
          );
          return;
        }
        const encrypted = IMPORT_ENCRYPTED_KINDS.includes(job.kind);
        if (job.status === 'SIMULATING') {
          await this.simulate(jobId, this.handlers[job.kind], encrypted);
        } else await this.execute(jobId, this.handlers[job.kind], encrypted);
      } catch (error) {
        if (error instanceof LeaseLost) return;
        this.logger.error({ err: error, jobId }, 'Import interrupted');
        await this.finish(jobId, 'FAILED', 'The import was interrupted by an internal error.');
      }
    });
  }

  private async saveResults(results: RowResult[]) {
    if (!results.length) return;
    const now = new Date();
    await this.db.detached(() =>
      this.db.run(async (tx) => {
        for (const r of results) {
          await tx.importRow.update({
            where: { id: r.id },
            data: {
              status: r.status,
              errors: r.errors as unknown as Prisma.InputJsonValue,
              processedAt: now,
            },
          });
        }
      }),
    );
    results.length = 0;
  }

  /** Valeurs d'une ligne : déchiffrées pour un import de données restreintes (ADR-079) */
  private async values(
    tx: TenantTransaction,
    row: { id: string; data: Prisma.JsonValue },
    encrypted: boolean,
  ): Promise<Record<string, string>> {
    const data = row.data as Record<string, string>;
    if (!encrypted || typeof data?.['$enc'] !== 'string') return data;
    const plain = await this.cipher.decrypt(
      tx,
      currentTenantActor().tenantId,
      data['$enc'],
      rowContext(row.id),
    );
    return JSON.parse(plain) as Record<string, string>;
  }

  private async simulate(jobId: string, handler: ImportHandler, encrypted: boolean) {
    const rows = await this.db.run((tx) =>
      tx.importRow.findMany({
        where: { jobId, status: 'PENDING' },
        orderBy: { rowNumber: 'asc' },
        select: { id: true, data: true },
      }),
    );
    const results: RowResult[] = [];
    await this.db.unitOfWork(
      async (tx) => {
        for (const row of rows) {
          await tx.$executeRaw`SAVEPOINT import_row`;
          try {
            await handler.apply(tx, await this.values(tx, row, encrypted));
            await tx.$executeRaw`RELEASE SAVEPOINT import_row`;
            results.push({ id: row.id, status: 'VALID', errors: [] });
          } catch (error) {
            await tx.$executeRaw`ROLLBACK TO SAVEPOINT import_row`;
            results.push({
              id: row.id,
              status: 'INVALID',
              errors: toRowErrors(error, handler.columns),
            });
          }
          if (results.length >= SIMULATION_FLUSH) {
            await this.saveResults(results);
            if (!(await this.heartbeat(jobId))) throw new LeaseLost();
          }
        }
      },
      { dryRun: true, timeoutMs: this.config.IMPORTS_SIMULATION_TIMEOUT_MS },
    );
    await this.saveResults(results);
    const simulated = await this.db.run((tx) =>
      tx.importJob.updateMany({
        where: { id: jobId, status: 'SIMULATING', lockedBy: this.instance },
        data: { status: 'SIMULATED', simulatedAt: new Date(), lockedBy: null, heartbeatAt: null },
      }),
    );
    if (simulated.count) await this.notifyAuthor(jobId, 'import.simulated');
  }

  private async execute(jobId: string, handler: ImportHandler, encrypted: boolean) {
    await this.db.run((tx) =>
      tx.importJob.updateMany({
        where: { id: jobId, status: 'QUEUED' },
        data: { status: 'RUNNING', startedAt: new Date() },
      }),
    );
    for (;;) {
      if (this.stopping) throw new LeaseLost();
      if (!(await this.heartbeat(jobId))) throw new LeaseLost();
      const batch = await this.db.run((tx) =>
        tx.importRow.findMany({
          where: { jobId, status: 'VALID' },
          orderBy: { rowNumber: 'asc' },
          take: EXECUTION_BATCH,
          select: { id: true, data: true },
        }),
      );
      if (!batch.length) break;
      for (const row of batch) {
        try {
          // L'effet de la ligne et son statut APPLIED sont validés ENSEMBLE
          await this.db.unitOfWork(async (tx) => {
            const entityId = await handler.apply(tx, await this.values(tx, row, encrypted));
            await tx.importRow.update({
              where: { id: row.id },
              data: { status: 'APPLIED', entityId, errors: [], processedAt: new Date() },
            });
          });
        } catch (error) {
          await this.saveResults([
            { id: row.id, status: 'FAILED', errors: toRowErrors(error, handler.columns) },
          ]);
        }
      }
    }
    const failed = await this.db.run((tx) =>
      tx.importRow.count({ where: { jobId, status: 'FAILED' } }),
    );
    await this.finish(jobId, failed ? 'COMPLETED_WITH_ERRORS' : 'COMPLETED', null);
  }

  private async finish(
    jobId: string,
    status: 'COMPLETED' | 'COMPLETED_WITH_ERRORS' | 'FAILED',
    error: string | null,
  ) {
    const finished = await this.db.detached(() =>
      this.db.run((tx) =>
        tx.importJob.updateMany({
          where: { id: jobId, status: { in: ['SIMULATING', 'QUEUED', 'RUNNING'] } },
          data: { status, error, completedAt: new Date(), lockedBy: null, heartbeatAt: null },
        }),
      ),
    );
    if (finished.count) {
      appMetrics.jobDone('imports', status);
      await this.notifyAuthor(jobId, 'import.completed');
    }
  }

  /** L'auteur de l'import est prévenu de la fin de la simulation ou de l'import (ADR-066) */
  private async notifyAuthor(jobId: string, eventType: 'import.simulated' | 'import.completed') {
    try {
      await this.db.detached(() =>
        this.db.run(async (tx) => {
          const job = await tx.importJob.findUniqueOrThrow({
            where: { id: jobId },
            select: { kind: true, fileName: true, totalRows: true, status: true, createdBy: true },
          });
          const counts = await tx.importRow.groupBy({
            by: ['status'],
            where: { jobId },
            _count: { _all: true },
          });
          const count = (...statuses: string[]) =>
            counts
              .filter((c) => statuses.includes(c.status))
              .reduce((sum, c) => sum + c._count._all, 0);
          await this.notifications.notify(tx, {
            eventType,
            recipients: [job.createdBy],
            values: {
              fileName: job.fileName,
              importType: { labels: KIND_LABELS[job.kind] },
              status: STATUS_LABELS[job.status] ? { labels: STATUS_LABELS[job.status]! } : null,
              totalRows: job.totalRows,
              validRows: count('VALID', 'APPLIED'),
              appliedRows: count('APPLIED'),
              errorRows: count('INVALID', 'FAILED', 'SKIPPED'),
            },
            link: `/app/imports/${jobId}`,
            entity: { type: 'import_job', id: jobId },
            dedupKey: `${eventType}:${jobId}`,
          });
        }),
      );
    } catch (error) {
      // Une notification manquée ne remet jamais en cause l'import lui-même
      this.logger.error({ err: error, jobId }, 'Import notification failed');
    }
  }
}
