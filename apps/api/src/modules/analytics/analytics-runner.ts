import {
  type AnalyticsIndicatorCode,
  analyticsQuerySchema,
  indicatorDefinition,
  shiftMonths,
  targetStatus,
} from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { randomUUID } from 'node:crypto';
import { APP_CONFIG, type AppConfig } from '../../config/app-config.js';
import { CapabilityService } from '../../core/authorization/capability.service.js';
import { RequestContext } from '../../core/context/request-context.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { NotificationsService } from '../notifications/index.js';
import { formatValue } from './analytics-export.js';
import { INDICATOR_LABELS, TEXT } from './analytics-labels.js';
import { AnalyticsService } from './analytics.service.js';

const HOUR = 3_600_000;
const DASHBOARD = 'analytics.dashboard:read' as const;

/**
 * Alertes du tableau de bord (ADR-077) : une fois par jour et par client (jour réservé par une
 * mise à jour conditionnelle), chaque objectif « avec alerte » est évalué sur le DERNIER MOIS
 * COMPLET (état actuel pour un indicateur instantané), sur tout son périmètre (société ou
 * client). En alerte, les utilisateurs du tableau de bord dont le périmètre couvre tout ce
 * périmètre sont prévenus — une fois par objectif et par mois.
 */
@Injectable()
export class AnalyticsRunner implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> = Promise.resolve();
  private stopping = false;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly db: TenantDatabase,
    private readonly capabilities: CapabilityService,
    private readonly analytics: AnalyticsService,
    private readonly notifications: NotificationsService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(AnalyticsRunner.name);
  }

  onApplicationBootstrap(): void {
    if (!this.config.ANALYTICS_RUNNER_ENABLED) return;
    const tick = () => {
      if (this.stopping) return;
      this.running = this.sweep()
        .catch((error: unknown) => this.logger.error({ err: error }, 'Analytics sweep failed'))
        .finally(() => {
          if (!this.stopping) this.timer = setTimeout(tick, HOUR);
        });
    };
    this.timer = setTimeout(tick, 45_000);
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearTimeout(this.timer);
    await this.running;
  }

  async sweep(): Promise<void> {
    const tenants = await this.prisma.client.tenant.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true },
    });
    for (const { id } of tenants) {
      if (this.stopping) return;
      try {
        if (await this.claim(id)) await this.evaluate(id);
      } catch (error) {
        this.logger.warn({ err: error, tenantId: id }, 'Analytics alerts failed');
      }
    }
  }

  /** Réserve la journée pour ce client (une seule instance évalue) */
  private claim(tenantId: string): Promise<boolean> {
    return this.inTenant(tenantId, async (tx) => {
      const today = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
      const updated = await tx.analyticsSettings.updateMany({
        where: { tenantId, OR: [{ lastAlertRun: null }, { lastAlertRun: { lt: today } }] },
        data: { lastAlertRun: today },
      });
      if (updated.count === 1) return true;
      if (await tx.analyticsSettings.findUnique({ where: { tenantId } })) return false;
      try {
        await tx.analyticsSettings.create({ data: { tenantId, lastAlertRun: today } });
        return true;
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
          return false;
        throw error;
      }
    });
  }

  /** Évalue les objectifs avec alerte du client ; renvoie le nombre d'alertes envoyées */
  evaluate(tenantId: string, month?: string): Promise<number> {
    return this.inTenant(tenantId, async (tx) => {
      const targets = await tx.analyticsTarget.findMany({
        where: { alertEnabled: true },
        include: { company: true },
      });
      if (!targets.length) return 0;
      const viewer = await this.analytics.systemViewer(tenantId);
      const evaluated = month ?? shiftMonths(new Date().toISOString().slice(0, 7), -1);
      let sent = 0;
      for (const target of targets) {
        const code = target.indicator as AnalyticsIndicatorCode;
        if (!viewer.allowed.has(code)) continue;
        const result = await this.analytics.compute(
          tx,
          viewer,
          analyticsQuerySchema.parse({
            range: { from: evaluated, to: evaluated },
            filters: { companyIds: target.companyId ? [target.companyId] : [] },
            compare: 'NONE',
            indicators: [code],
          }),
        );
        const r = result.indicators[0];
        if (!r) continue;
        const value = r.value;
        // Un seul mois : la valeur d'un flux EST sa moyenne mensuelle
        const compared = value;
        const rule = {
          comparator: target.comparator,
          target: Number(target.target),
          alertThreshold: target.alertThreshold === null ? null : Number(target.alertThreshold),
        };
        const status = targetStatus(compared, rule);
        await tx.analyticsTarget.update({
          where: { id: target.id },
          data: {
            lastEvaluatedMonth: status ? evaluated : null,
            lastStatus: status,
            lastValue: compared,
          },
        });
        if (status !== 'ALERT') continue;
        const recipients = await this.recipients(tx, tenantId, code, target.company);
        if (!recipients.length) continue;
        const scope = target.company
          ? (target.company.tradeName ?? target.company.legalName)
          : {
              labels: {
                fr: TEXT.fr.allCompanies,
                en: TEXT.en.allCompanies,
                ar: TEXT.ar.allCompanies,
              },
            };
        await this.notifications.notify(tx, {
          eventType: 'analytics.threshold_breached',
          tenantId,
          recipients,
          values: {
            indicator: { labels: INDICATOR_LABELS[code] },
            scope,
            period:
              r.aggregation === 'SNAPSHOT' ? new Date().toISOString().slice(0, 10) : evaluated,
            value: formatValue(r, compared, 'fr'),
            target: `${rule.comparator === 'AT_MOST' ? '≤' : '≥'} ${formatValue(r, rule.target, 'fr')}`,
          },
          link: '/app/analytics',
          entity: { type: 'analytics_target', id: target.id },
          dedupKey: `analytics.threshold_breached:${target.id}:${evaluated}`,
        });
        sent += 1;
      }
      return sent;
    });
  }

  /**
   * Destinataires : utilisateurs actifs du tableau de bord qui détiennent la permission de
   * l'indicateur sur TOUT le périmètre de l'objectif (client entier, ou la société).
   */
  private async recipients(
    tx: TenantTransaction,
    tenantId: string,
    code: AnalyticsIndicatorCode,
    company: { id: string; countryCode: string } | null,
  ): Promise<string[]> {
    const permission = indicatorDefinition(code).permission;
    const today = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
    const rows = await tx.userRoleAssignment.findMany({
      where: {
        status: 'ACTIVE',
        validFrom: { lte: today },
        OR: [{ validTo: null }, { validTo: { gt: today } }],
        user: { status: 'ACTIVE' },
        role: { isActive: true, permissions: { some: { permissionCode: DASHBOARD } } },
      },
      select: { userId: true },
    });
    const out: string[] = [];
    for (const userId of [...new Set(rows.map((r) => r.userId))].slice(0, 200)) {
      const caps = await this.capabilities.load(tenantId, userId);
      if (!caps.has(DASHBOARD) || !caps.has(permission)) continue;
      const covers = caps
        .scopesFor(permission)
        .some(
          (s) =>
            s.type === 'TENANT' ||
            (company !== null &&
              ((s.type === 'COMPANY' && s.refId === company.id) ||
                (s.type === 'COUNTRY' && s.refCode === company.countryCode))),
        );
      if (covers) out.push(userId);
      if (out.length >= 50) break;
    }
    return out;
  }

  private inTenant<T>(tenantId: string, fn: (tx: TenantTransaction) => Promise<T>): Promise<T> {
    return RequestContext.run({ requestId: `analytics-${randomUUID()}`, tenantId }, () =>
      this.db.run(fn),
    );
  }
}
