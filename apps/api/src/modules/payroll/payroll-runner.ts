import { randomUUID } from 'node:crypto';
import { Prisma, type TenantTransaction } from '@ghr/database';
import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { v7 as uuidv7 } from 'uuid';
import { APP_CONFIG, type AppConfig } from '../../config/app-config.js';
import { CapabilityService } from '../../core/authorization/capability.service.js';
import { RequestContext } from '../../core/context/request-context.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { NotificationsService } from '../notifications/index.js';
import { PayrollCalculator, type RunContext, resultContext } from './payroll-calculator.js';
import { PayrollCorrectionsService } from './payroll-corrections.service.js';
import { PayrollDeclarationsService } from './payroll-declarations.service.js';
import { monthBounds } from './payroll-definition.js';
import { storedContent } from './payroll-rules.service.js';
import { appMetrics } from '../../core/observability/metrics.js';

/** Bail d'un calcul : au-delà sans signe de vie, une autre instance le reprend */
const LEASE_MS = 60_000;
const BATCH = 25;

class LeaseLost extends Error {}

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

/**
 * Calculs de paie par lots (ADR-063), DANS L'API (choix utilisateur : les clés de données ne
 * quittent pas l'API) ; la table `payroll_runs` est la file d'attente.
 * - Un calcul est pris sous BAIL (instance + battement de cœur) et repris après un arrêt.
 * - Un bulletin par contrat et par calcul (contrainte unique) : une reprise ne recalcule pas
 *   ce qui est fait, et un contrat en erreur n'arrête pas les autres.
 * - Exécuté avec les DROITS du demandeur, rechargés au traitement : droit retiré = arrêt.
 * - La version de règles est figée au lancement ; le calcul ne lit que les données du mois.
 */
@Injectable()
export class PayrollRunner implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly instance = `api-${randomUUID()}`;
  private readonly pending = new Set<string>();
  private queue: Promise<void> = Promise.resolve();
  private timer: NodeJS.Timeout | undefined;
  private stopping = false;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly db: TenantDatabase,
    private readonly capabilities: CapabilityService,
    private readonly calculator: PayrollCalculator,
    private readonly logger: PinoLogger,
    private readonly notifications: NotificationsService,
    private readonly corrections: PayrollCorrectionsService,
    private readonly declarations: PayrollDeclarationsService,
  ) {
    this.logger.setContext(PayrollRunner.name);
  }

  onApplicationBootstrap(): void {
    if (!this.config.PAYROLL_RUNNER_ENABLED) return;
    const tick = () => {
      if (this.stopping) return;
      void this.sweep()
        .catch((error: unknown) => this.logger.error({ err: error }, 'Payroll sweep failed'))
        .finally(() => {
          if (!this.stopping) this.timer = setTimeout(tick, this.config.PAYROLL_SWEEP_INTERVAL_MS);
        });
    };
    this.timer = setTimeout(tick, Math.min(2000, this.config.PAYROLL_SWEEP_INTERVAL_MS));
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearTimeout(this.timer);
    await this.queue;
  }

  /** Lancement : traitement immédiat sur cette instance */
  schedule(tenantId: string, runId: string): void {
    if (!this.config.PAYROLL_RUNNER_ENABLED || this.stopping) return;
    const key = `${tenantId}:${runId}`;
    if (this.pending.has(key)) return;
    this.pending.add(key);
    this.queue = this.queue
      .then(() => this.process(tenantId, runId))
      .catch((error: unknown) => this.logger.error({ err: error, runId }, 'Payroll run failed'))
      .finally(() => this.pending.delete(key));
  }

  /** Calculs à reprendre (bail libre ou expiré), pour chaque client actif */
  async sweep(): Promise<void> {
    const tenants = await this.prisma.client.tenant.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true },
    });
    for (const { id: tenantId } of tenants) {
      if (this.stopping) return;
      const runs = await this.inTenant(tenantId, (tx) =>
        tx.payrollRun.findMany({
          where: {
            status: { in: ['QUEUED', 'RUNNING'] },
            OR: [{ lockedBy: null }, { heartbeatAt: { lt: new Date(Date.now() - LEASE_MS) } }],
          },
          select: { id: true },
          orderBy: { createdAt: 'asc' },
        }),
      );
      for (const run of runs) this.schedule(tenantId, run.id);
      await this.remindDeclarations(tenantId).catch((error: unknown) =>
        this.logger.warn({ err: error, tenantId }, 'Declaration reminders failed'),
      );
    }
  }

  /** Heure de la dernière relance par client (au plus une fois par heure et par instance ; les
   * notifications elles-mêmes sont dédoublonnées) */
  private readonly remindedOn = new Map<string, string>();

  /** Relances des déclarations à déposer (ADR-076) : responsables couvrant la société */
  async remindDeclarations(tenantId: string, force = false): Promise<void> {
    const hour = new Date().toISOString().slice(0, 13);
    const today = hour.slice(0, 10);
    if (!force && this.remindedOn.get(tenantId) === hour) return;
    this.remindedOn.set(tenantId, hour);
    if (!(await this.capabilities.modules(tenantId)).has('payroll')) return;
    await this.inTenant(tenantId, async (tx) => {
      const due = await this.declarations.dueSoon(tx, tenantId);
      if (!due.length) return;
      const permission = 'payroll.declaration:manage';
      const day0 = new Date(`${today}T00:00:00.000Z`);
      const assignments = await tx.userRoleAssignment.findMany({
        where: {
          status: 'ACTIVE',
          validFrom: { lte: day0 },
          OR: [{ validTo: null }, { validTo: { gt: day0 } }],
          user: { status: 'ACTIVE' },
          role: { isActive: true, permissions: { some: { permissionCode: permission } } },
        },
        select: { userId: true },
      });
      const users = [...new Set(assignments.map((a) => a.userId))];
      const scopes = new Map<
        string,
        ReturnType<Awaited<ReturnType<CapabilityService['load']>>['scopesFor']>
      >();
      for (const userId of users)
        scopes.set(userId, (await this.capabilities.load(tenantId, userId)).scopesFor(permission));
      for (const d of due) {
        const recipients = users.filter((u) =>
          scopes
            .get(u)!
            .some(
              (s) =>
                s.type === 'TENANT' ||
                (s.type === 'COUNTRY' && s.refCode === d.company.countryCode) ||
                (s.type === 'COMPANY' && s.refId === d.company.id),
            ),
        );
        const phase = d.dueDate < today ? 'overdue' : 'soon';
        await this.notifications.notify(tx, {
          eventType: 'payroll.declaration_due',
          tenantId,
          recipients,
          values: {
            companyName: d.company.tradeName ?? d.company.legalName,
            declaration: { labels: d.label },
            period: d.period,
            dueDate: { date: d.dueDate },
          },
          link: '/app/payroll?tab=declarations',
          entity: { type: 'company', id: d.company.id },
          dedupKey: `payroll.declaration_due:${d.key}:${phase}`,
        });
      }
    });
  }

  private inTenant<T>(tenantId: string, fn: (tx: TenantTransaction) => Promise<T>): Promise<T> {
    return RequestContext.run({ requestId: `payroll-sweep-${randomUUID()}`, tenantId }, () =>
      this.db.run(fn),
    );
  }

  private heartbeat(runId: string): Promise<boolean> {
    return this.db.detached(() =>
      this.db.run(async (tx) => {
        const renewed = await tx.payrollRun.updateMany({
          where: { id: runId, lockedBy: this.instance, status: 'RUNNING' },
          data: { heartbeatAt: new Date() },
        });
        return renewed.count === 1;
      }),
    );
  }

  private async process(tenantId: string, runId: string): Promise<void> {
    if (this.stopping) return;
    const run = await this.inTenant(tenantId, async (tx) => {
      const claimed = await tx.payrollRun.updateMany({
        where: {
          id: runId,
          status: { in: ['QUEUED', 'RUNNING'] },
          OR: [
            { lockedBy: null },
            { lockedBy: this.instance },
            { heartbeatAt: { lt: new Date(Date.now() - LEASE_MS) } },
          ],
        },
        data: { lockedBy: this.instance, heartbeatAt: new Date() },
      });
      if (claimed.count !== 1) return null;
      return tx.payrollRun.findUniqueOrThrow({
        where: { id: runId },
        include: { period: { include: { company: true } } },
      });
    });
    if (!run) return;

    const author = await this.inTenant(tenantId, (tx) =>
      tx.user.findUnique({ where: { id: run.createdBy }, select: { email: true, status: true } }),
    );
    // Droits du demandeur, rechargés maintenant (un droit retiré arrête le calcul)
    const capabilities = await this.capabilities.load(tenantId, run.createdBy);
    const company = run.period.company;
    const allowed =
      author?.status === 'ACTIVE' &&
      capabilities
        .scopesFor('payroll.period:manage')
        .some(
          (s) =>
            s.type === 'TENANT' ||
            (s.type === 'COUNTRY' && s.refCode === company.countryCode) ||
            (s.type === 'COMPANY' && s.refId === company.id),
        );
    const context = {
      requestId: `payroll-run-${runId}`,
      tenantId,
      userId: run.createdBy,
      sessionId: runId,
      tenantUser: { email: author?.email ?? '', capabilities },
    };
    await RequestContext.run(context, async () => {
      try {
        if (!allowed) {
          await this.finish(
            runId,
            'FAILED',
            'The requester is no longer allowed to run the payroll.',
          );
          return;
        }
        await this.execute(
          runId,
          run.periodId,
          run.versionId,
          run.period.period,
          run.period.companyId,
        );
      } catch (error) {
        if (error instanceof LeaseLost) return;
        this.logger.error({ err: error, runId }, 'Payroll run interrupted');
        await this.finish(runId, 'FAILED', 'The calculation was interrupted by an internal error.');
      }
    });
  }

  private async execute(
    runId: string,
    periodId: string,
    versionId: string,
    period: string,
    companyId: string,
  ) {
    const { start, end } = monthBounds(period);
    const employments = await this.db.run((tx) =>
      tx.employment.findMany({
        where: {
          companyId,
          hireDate: { lte: day(end) },
          OR: [{ terminationDate: null }, { terminationDate: { gte: day(start) } }],
        },
        orderBy: { employeeNumber: 'asc' },
        select: { id: true, hireDate: true, seniorityDate: true, terminationDate: true },
      }),
    );
    await this.db.run((tx) =>
      tx.payrollRun.updateMany({
        where: { id: runId, lockedBy: this.instance },
        data: { status: 'RUNNING', startedAt: new Date(), total: employments.length },
      }),
    );

    const ctx = await this.db.run(async (tx): Promise<RunContext> => {
      const version = await tx.payrollRuleSetVersion.findUniqueOrThrow({
        where: { id: versionId },
        include: { ruleSet: true },
      });
      const content = storedContent(version.content);
      return {
        versionId,
        revision: version.version,
        content,
        prepared: this.calculator.prepared(version.id, version.version, content),
        currency: version.ruleSet.currency,
        period,
        variables: await this.calculator.variables(tx, periodId),
      };
    });

    const done = new Set(
      (
        await this.db.run((tx) =>
          tx.payrollResult.findMany({ where: { runId }, select: { employmentId: true } }),
        )
      ).map((r) => r.employmentId),
    );
    const todo = employments.filter((e) => !done.has(e.id));
    for (let i = 0; i < todo.length; i += BATCH) {
      if (this.stopping) throw new LeaseLost();
      if (!(await this.heartbeat(runId))) throw new LeaseLost();
      for (const employment of todo.slice(i, i + BATCH)) {
        // Le bulletin d'un contrat est enregistré dans sa propre transaction
        await this.db.run(async (tx) => {
          const base = await this.calculator.compute(tx, ctx, employment);
          // Rappels inclus et régularisations de corrections approuvées (ADR-075)
          const computed =
            base.status === 'OK'
              ? await this.corrections.applyAdjustments(
                  tx,
                  { id: periodId, period, companyId },
                  runId,
                  employment,
                  base.payload,
                )
              : base;
          const id = uuidv7();
          try {
            await tx.payrollResult.create({
              data: {
                id,
                tenantId: RequestContext.get()?.tenantId as string,
                runId,
                employmentId: employment.id,
                status: computed.status,
                ...(computed.status === 'OK'
                  ? {
                      payloadEnc: await this.calculator.encrypt(
                        tx,
                        JSON.stringify(computed.payload),
                        resultContext(id),
                      ),
                    }
                  : { errorCode: computed.code, errorSubject: computed.subject }),
              },
            });
          } catch (error) {
            // Déjà calculé par une tentative précédente : rien à refaire
            if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
              return;
            }
            throw error;
          }
        });
      }
      await this.counters(runId);
    }
    const { failed } = await this.counters(runId);
    await this.finish(runId, failed ? 'COMPLETED_WITH_ERRORS' : 'COMPLETED', null);
  }

  private async counters(runId: string) {
    return this.db.run(async (tx) => {
      const [processed, failed] = await Promise.all([
        tx.payrollResult.count({ where: { runId } }),
        tx.payrollResult.count({ where: { runId, status: 'ERROR' } }),
      ]);
      await tx.payrollRun.updateMany({ where: { id: runId }, data: { processed, failed } });
      return { processed, failed };
    });
  }

  private async finish(
    runId: string,
    status: 'COMPLETED' | 'COMPLETED_WITH_ERRORS' | 'FAILED',
    error: string | null,
  ) {
    await this.db.detached(() =>
      this.db.run(async (tx) => {
        const finished = await tx.payrollRun.updateMany({
          where: { id: runId, status: { in: ['QUEUED', 'RUNNING'] } },
          data: { status, error, completedAt: new Date(), lockedBy: null, heartbeatAt: null },
        });
        if (finished.count) {
          appMetrics.jobDone('payroll', status);
          await this.notifyLauncher(tx, runId, status);
        }
      }),
    );
  }

  /** La personne qui a lancé le calcul est prévenue de sa fin (ADR-066), sans aucun montant */
  private async notifyLauncher(
    tx: TenantTransaction,
    runId: string,
    status: 'COMPLETED' | 'COMPLETED_WITH_ERRORS' | 'FAILED',
  ) {
    const run = await tx.payrollRun.findUniqueOrThrow({
      where: { id: runId },
      select: {
        createdBy: true,
        total: true,
        failed: true,
        period: {
          select: {
            id: true,
            period: true,
            company: { select: { legalName: true, tradeName: true } },
          },
        },
      },
    });
    const labels = {
      COMPLETED: { fr: 'terminé', en: 'completed', ar: 'مكتمل' },
      COMPLETED_WITH_ERRORS: {
        fr: 'terminé avec erreurs',
        en: 'completed with errors',
        ar: 'مكتمل مع أخطاء',
      },
      FAILED: { fr: 'en échec', en: 'failed', ar: 'فاشل' },
    }[status];
    await this.notifications.notify(tx, {
      eventType: 'payroll.run_completed',
      recipients: [run.createdBy],
      values: {
        companyName: run.period.company.tradeName ?? run.period.company.legalName,
        period: { month: run.period.period },
        status: { labels },
        employeeCount: run.total,
        errorCount: run.failed,
      },
      link: `/app/payroll/periods/${run.period.id}`,
      entity: { type: 'payroll_run', id: runId },
      dedupKey: `payroll.run_completed:${runId}`,
    });
  }
}
