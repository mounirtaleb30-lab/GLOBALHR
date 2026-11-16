import { randomUUID } from 'node:crypto';
import { reminderRunSchema } from '@ghr/contracts';
import type { TenantTransaction } from '@ghr/database';
import {
  Controller,
  HttpCode,
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
  Post,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PinoLogger } from 'nestjs-pino';
import { APP_CONFIG, type AppConfig } from '../../config/app-config.js';
import { TenantAccess } from '../../core/auth/access.decorators.js';
import { RequestContext } from '../../core/context/request-context.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { openApiSchema } from '../../core/openapi/zod-openapi.js';
import { NotificationsService } from '../notifications/index.js';
import { WorkflowService } from './workflow.service.js';

const DAY = 86_400_000;

/**
 * Relances des validations (ADR-066) : une tâche ouverte depuis N jours relance son
 * destinataire (et ses délégataires du moment), puis tous les M jours, au plus K fois —
 * réglages du client. Chaque relance est enregistrée (tâche, numéro) : jamais deux fois,
 * même avec plusieurs instances de l'API.
 */
@Injectable()
export class WorkflowReminders implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer: NodeJS.Timeout | undefined;
  private stopping = false;
  private running: Promise<unknown> = Promise.resolve();

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly db: TenantDatabase,
    private readonly workflows: WorkflowService,
    private readonly notifications: NotificationsService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(WorkflowReminders.name);
  }

  onApplicationBootstrap(): void {
    if (!this.config.NOTIFICATIONS_REMINDERS_ENABLED) return;
    const tick = () => {
      if (this.stopping) return;
      this.running = this.sweep()
        .catch((error: unknown) => this.logger.error({ err: error }, 'Reminder sweep failed'))
        .finally(() => {
          if (!this.stopping)
            this.timer = setTimeout(tick, this.config.NOTIFICATIONS_REMINDER_INTERVAL_MS);
        });
    };
    this.timer = setTimeout(tick, 30_000);
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearTimeout(this.timer);
    await this.running;
  }

  async sweep(): Promise<number> {
    const tenants = await this.prisma.client.tenant.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true },
    });
    let total = 0;
    for (const { id: tenantId } of tenants) {
      if (this.stopping) break;
      total += await RequestContext.run({ requestId: `reminders-${randomUUID()}`, tenantId }, () =>
        this.db.run((tx) => this.remind(tx)),
      );
    }
    return total;
  }

  /** Relances dues du client courant (dans la transaction donnée) */
  async remind(tx: TenantTransaction, now = new Date()): Promise<number> {
    const settings = await this.notifications.reminderSettings(tx);
    if (settings.reminderAfterDays === 0) return 0;
    const tasks = await tx.workflowTask.findMany({
      where: {
        status: 'OPEN',
        instance: { status: 'RUNNING' },
        createdAt: { lte: new Date(now.getTime() - settings.reminderAfterDays * DAY) },
      },
      select: {
        id: true,
        tenantId: true,
        instanceId: true,
        nodeKey: true,
        assigneeUserId: true,
        dueAt: true,
        createdAt: true,
        _count: { select: { reminders: true } },
      },
      orderBy: { createdAt: 'asc' },
      take: 500,
    });
    let sent = 0;
    for (const task of tasks) {
      const done = task._count.reminders;
      if (done >= settings.reminderMax) continue;
      const age = (now.getTime() - task.createdAt.getTime()) / DAY;
      if (age < settings.reminderAfterDays + done * settings.reminderRepeatDays) continue;
      const number = done + 1;
      const created = await tx.workflowTaskReminder.createMany({
        data: [{ tenantId: task.tenantId, taskId: task.id, number }],
        skipDuplicates: true,
      });
      if (!created.count) continue; // déjà relancée par une autre instance
      const { instance, values } = await this.workflows.notificationValues(
        tx,
        task.instanceId,
        task.nodeKey,
      );
      await this.notifications.notify(tx, {
        eventType: 'workflow.task_reminder',
        ...(await this.workflows.taskRecipients(
          tx,
          [task.assigneeUserId],
          instance.excludedUserIds,
        )),
        values: {
          ...values,
          dueDate: task.dueAt ? { date: task.dueAt.toISOString() } : null,
          pendingDays: Math.floor(age),
          reminderNumber: number,
        },
        link: '/app/tasks',
        entity: { type: 'workflow_instance', id: task.instanceId },
        dedupKey: `reminder:${task.id}:${number}`,
      });
      sent++;
    }
    return sent;
  }
}

/** Relances à la demande (administration) : /api/v1/workflow/reminders/run */
@ApiTags('notifications')
@Controller({ path: 'workflow/reminders' })
export class WorkflowRemindersController {
  constructor(
    private readonly reminders: WorkflowReminders,
    private readonly db: TenantDatabase,
  ) {}

  @Post('run')
  @HttpCode(200)
  @TenantAccess('notification.settings:manage')
  @ApiOperation({ summary: 'Envoie maintenant les relances dues (sinon : toutes les heures)' })
  @ApiOkResponse({ schema: openApiSchema(reminderRunSchema) })
  async run() {
    return { reminders: await this.db.run((tx) => this.reminders.remind(tx)) };
  }
}
