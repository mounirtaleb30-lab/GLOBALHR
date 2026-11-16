import {
  ErrorCode,
  WORKFLOW_SUBJECTS,
  type WorkflowInstanceDto,
  type WorkflowSubjectType,
  type WorkflowTaskDto,
  subjectVariableSchema,
} from '@ghr/contracts';
import type { Prisma, TenantTransaction } from '@ghr/database';
import {
  type ApproverRule,
  type Effect,
  type InstanceState,
  type WorkflowGraph,
  WorkflowError,
  WorkflowRuntime,
} from '@ghr/workflow-engine';
import { Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { CapabilityService } from '../../core/authorization/capability.service.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import {
  BusinessRuleError,
  DomainError,
  ResourceNotFoundError,
} from '../../core/errors/domain-error.js';
import { managersOfEmployment, primaryEmploymentOfUser } from './hierarchy.js';
import { type CursorPage, cursorArgs, iso, toCursorPage } from '../../core/http/pagination.js';
import { NotificationsService } from '../notifications/index.js';
import { type CompletionStatus, WorkflowSubjectRegistry } from './subjects.js';

const todayDate = () => new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
const labels = (value: Prisma.JsonValue) => value as Record<string, string>;

/** Page du demandeur pour suivre sa demande (notifications, ADR-066) */
const REQUEST_LINKS: Record<string, string> = {
  ROLE_ASSIGNMENT: '/app/users',
  EMPLOYEE_MOVEMENT: '/app/employees',
  LEAVE_REQUEST: '/app/leave',
  LEAVE_CANCELLATION: '/app/leave',
  TRAINING_REQUEST: '/app/training',
};
/** Demandes dont la personne concernée est aussi prévenue de l'issue (ses absences) */
const NOTIFY_CONCERNED = new Set(['LEAVE_REQUEST', 'LEAVE_CANCELLATION', 'TRAINING_REQUEST']);

export interface StartWorkflowInput {
  definitionId: string;
  versionId: string;
  instanceId?: string;
  subjectType: WorkflowSubjectType;
  subjectId: string;
  initiatorUserId: string;
  /** Données de l'objet utilisées par les conditions (figées) */
  context: Record<string, string | number | boolean | null>;
  /** Utilisateurs qui ne peuvent pas valider (demandeur, bénéficiaire…) */
  excludedUserIds: string[];
}

/**
 * Exécution des workflows (hôte du moteur pur) : persistance de l'état, réalisation des
 * effets (tâches), décisions, historique et notification du module propriétaire de l'objet.
 */
@Injectable()
export class WorkflowService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly registry: WorkflowSubjectRegistry,
    private readonly capabilities: CapabilityService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Définition active (avec une version publiée) pour un type d'objet, s'il y en a une */
  async activeDefinitionFor(tx: TenantTransaction, subjectType: WorkflowSubjectType) {
    const definition = await tx.workflowDefinition.findFirst({
      where: { subjectType, isActive: true, versions: { some: { status: 'PUBLISHED' } } },
      select: {
        id: true,
        versions: {
          where: { status: 'PUBLISHED' },
          orderBy: { versionNumber: 'desc' },
          take: 1,
          select: { id: true },
        },
      },
    });
    return definition
      ? { definitionId: definition.id, versionId: definition.versions[0]!.id }
      : null;
  }

  /**
   * Validateurs résolus À L'EXÉCUTION, à date : rôle (attributions actives aujourd'hui,
   * comptes actifs), utilisateur désigné, manager (N+1 / N+2) du demandeur ou du collaborateur
   * concerné (affectations en vigueur, ADR-054). Les personnes exclues (séparation des tâches)
   * ne sont jamais retenues. Responsable d'unité : non disponible — jamais d'attribution
   * arbitraire.
   */
  private async resolver(
    tx: TenantTransaction,
    graph: WorkflowGraph,
    excluded: string[],
    subject: { subjectType: string; subjectId: string; initiatorUserId: string | null },
  ) {
    const rules = graph.nodes.flatMap((n) =>
      n.type === 'approval' ? [...n.approvers, ...(n.escalation ?? [])] : [],
    );
    const today = todayDate();
    const resolved = new Map<string, string[]>();
    for (const rule of rules) {
      const key = JSON.stringify(rule);
      if (resolved.has(key)) continue;
      let users: string[] = [];
      if (rule.type === 'ROLE') {
        const rows = await tx.userRoleAssignment.findMany({
          where: {
            status: 'ACTIVE',
            validFrom: { lte: today },
            OR: [{ validTo: null }, { validTo: { gt: today } }],
            role: { code: rule.roleCode, isActive: true },
            user: { status: 'ACTIVE' },
          },
          select: { userId: true },
        });
        users = rows.map((r) => r.userId);
      } else if (rule.type === 'USER') {
        const user = await tx.user.findUnique({
          where: { id: rule.userId },
          select: { id: true, status: true },
        });
        users = user?.status === 'ACTIVE' ? [user.id] : [];
      } else if (rule.type === 'INITIATOR_MANAGER' && subject.initiatorUserId) {
        const employment = await primaryEmploymentOfUser(tx, subject.initiatorUserId, today);
        users = employment ? await managersOfEmployment(tx, employment, rule.level, today) : [];
      } else if (rule.type === 'SUBJECT_MANAGER') {
        const handler = this.registry.get(subject.subjectType);
        const employment = handler.subjectEmployment
          ? await handler.subjectEmployment(tx, subject.subjectId)
          : null;
        users = employment ? await managersOfEmployment(tx, employment, rule.level, today) : [];
      }
      resolved.set(
        key,
        [...new Set(users)].filter((u) => !excluded.includes(u)),
      );
    }
    return (rule: ApproverRule) => resolved.get(JSON.stringify(rule)) ?? [];
  }

  private async runtime(
    tx: TenantTransaction,
    instance: {
      versionId: string;
      subjectType: string;
      subjectId: string;
      initiatorUserId: string | null;
      excludedUserIds: string[];
    },
  ) {
    const version = await tx.workflowVersion.findUniqueOrThrow({
      where: { id: instance.versionId },
      select: { graph: true },
    });
    const graph = version.graph as unknown as WorkflowGraph;
    const resolve = await this.resolver(tx, graph, instance.excludedUserIds, instance);
    return new WorkflowRuntime(
      graph,
      subjectVariableSchema(instance.subjectType as WorkflowSubjectType),
      resolve,
    );
  }

  /** Délégants dont l'utilisateur peut traiter les tâches maintenant (délégations actives) */
  private async delegatorsOf(tx: TenantTransaction, userId: string): Promise<string[]> {
    const now = new Date();
    const rows = await tx.delegation.findMany({
      where: { toUserId: userId, revokedAt: null, startsAt: { lte: now }, endsAt: { gt: now } },
      select: { fromUserId: true },
    });
    return rows.map((r) => r.fromUserId);
  }

  /**
   * Personnes concernées par une demande, évaluées À LA DÉCISION : exclusions figées au
   * démarrage + compte lié AUJOURD'HUI au collaborateur concerné (un compte relié au dossier
   * après le dépôt ne décide pas davantage sur sa propre demande).
   */
  private async concernedUsers(
    tx: TenantTransaction,
    instance: { subjectType: string; subjectId: string; excludedUserIds: string[] },
  ): Promise<Set<string>> {
    const users = new Set(instance.excludedUserIds);
    const handler = this.registry.get(instance.subjectType);
    const employmentId = handler.subjectEmployment
      ? await handler.subjectEmployment(tx, instance.subjectId)
      : null;
    if (employmentId) {
      const employment = await tx.employment.findUnique({
        where: { id: employmentId },
        select: { employee: { select: { userId: true } } },
      });
      if (employment?.employee.userId) users.add(employment.employee.userId);
    }
    return users;
  }

  /** Réalise les effets demandés par le moteur ; renvoie le statut final s'il y en a un */
  private async applyEffects(
    tx: TenantTransaction,
    instance: { id: string; tenantId: string; subjectType: string; subjectId: string },
    state: InstanceState,
    effects: Effect[],
    actorUserId: string,
  ): Promise<CompletionStatus | null> {
    let completed: CompletionStatus | null = null;
    const now = new Date();
    const tasksCreated: { nodeKey: string; assignees: string[]; dueAt: Date | null }[] = [];
    for (const effect of effects) {
      switch (effect.type) {
        case 'CREATE_TASKS': {
          const dueAt = effect.slaHours
            ? new Date(now.getTime() + effect.slaHours * 3_600_000)
            : null;
          await tx.workflowTask.createMany({
            data: effect.assignees.map((assigneeUserId) => ({
              tenantId: instance.tenantId,
              instanceId: instance.id,
              nodeKey: effect.nodeKey,
              assigneeUserId,
              dueAt,
            })),
          });
          await this.event(tx, instance, 'TASKS_CREATED', effect.nodeKey, actorUserId, {
            assignees: effect.assignees,
          });
          tasksCreated.push({ nodeKey: effect.nodeKey, assignees: effect.assignees, dueAt });
          break;
        }
        case 'CANCEL_TASKS':
          await tx.workflowTask.updateMany({
            where: { instanceId: instance.id, nodeKey: effect.nodeKey, status: 'OPEN' },
            data: { status: 'CANCELLED', decidedAt: now },
          });
          break;
        case 'COMPLETED':
          completed = effect.status;
          break;
        default:
          // Nœuds non proposés par l'éditeur (notification, attente, action) : refus explicite
          throw new WorkflowError('INVALID_GRAPH', `Unsupported effect ${effect.type}`);
      }
    }
    await tx.workflowInstance.update({
      where: { id: instance.id },
      data: {
        state: state as unknown as Prisma.InputJsonValue,
        status: state.status,
        error: state.error ?? null,
        ...(completed ? { completedAt: now } : {}),
      },
    });
    if (completed) {
      await this.event(tx, instance, 'COMPLETED', null, actorUserId, {
        status: completed,
        error: state.error ?? null,
      });
      await this.registry.get(instance.subjectType).onCompleted(tx, instance.subjectId, completed);
      await this.notifyCompleted(tx, instance.id, completed);
    } else {
      // Instance toujours en cours : les nouveaux validateurs sont prévenus
      for (const t of tasksCreated) {
        await this.notifyTasks(tx, instance.id, t.nodeKey, t.assignees, t.dueAt);
      }
    }
    return completed;
  }

  // -------------------------------------------------------------------------
  // Notifications (ADR-066)
  // -------------------------------------------------------------------------
  /** Variables communes des notifications d'une demande (type, objet, demandeur, étape) */
  async notificationValues(tx: TenantTransaction, instanceId: string, nodeKey: string | null) {
    const instance = await tx.workflowInstance.findUniqueOrThrow({
      where: { id: instanceId },
      select: {
        subjectType: true,
        subjectId: true,
        initiatorUserId: true,
        excludedUserIds: true,
        version: { select: { graph: true } },
      },
    });
    const graph = instance.version.graph as unknown as WorkflowGraph;
    const node = nodeKey ? graph.nodes.find((n) => n.key === nodeKey) : undefined;
    const initiator = instance.initiatorUserId
      ? await tx.user.findUnique({
          where: { id: instance.initiatorUserId },
          select: { displayName: true },
        })
      : null;
    const subject = WORKFLOW_SUBJECTS[instance.subjectType as WorkflowSubjectType];
    return {
      instance,
      values: {
        requestType: subject ? { labels: subject.labels } : instance.subjectType,
        summary: await this.registry.get(instance.subjectType).summarize(tx, instance.subjectId),
        initiatorName: initiator?.displayName ?? null,
        stepName: node ? { labels: node.labels as Record<string, string> } : null,
      },
    };
  }

  /** Destinataires d'une tâche : son titulaire et ses délégataires du moment */
  async taskRecipients(tx: TenantTransaction, assignees: string[], excluded: string[]) {
    const now = new Date();
    const delegates = await tx.delegation.findMany({
      where: {
        fromUserId: { in: assignees },
        revokedAt: null,
        startsAt: { lte: now },
        endsAt: { gt: now },
      },
      select: { toUserId: true },
    });
    return {
      recipients: [...assignees, ...delegates.map((d) => d.toUserId)],
      exclude: excluded,
    };
  }

  private async notifyTasks(
    tx: TenantTransaction,
    instanceId: string,
    nodeKey: string,
    assignees: string[],
    dueAt: Date | null,
  ) {
    if (!assignees.length) return;
    const { instance, values } = await this.notificationValues(tx, instanceId, nodeKey);
    await this.notifications.notify(tx, {
      eventType: 'workflow.task_assigned',
      ...(await this.taskRecipients(tx, assignees, instance.excludedUserIds)),
      values: { ...values, dueDate: dueAt ? { date: dueAt.toISOString() } : null },
      link: '/app/tasks',
      entity: { type: 'workflow_instance', id: instanceId },
      dedupKey: `task:${instanceId}:${nodeKey}`,
    });
  }

  /** Issue d'une demande : son demandeur (et la personne concernée pour ses absences) */
  private async notifyCompleted(
    tx: TenantTransaction,
    instanceId: string,
    status: CompletionStatus,
  ) {
    if (status === 'CANCELLED') return; // retrait par le demandeur lui-même
    const { instance, values } = await this.notificationValues(tx, instanceId, null);
    const last = await tx.workflowTask.findFirst({
      where: { instanceId, status: { in: ['APPROVED', 'REJECTED'] } },
      orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }],
      select: { assigneeUserId: true, decidedBy: true, comment: true },
    });
    const decider = last
      ? await tx.user.findUnique({
          where: { id: last.decidedBy ?? last.assigneeUserId },
          select: { displayName: true },
        })
      : null;
    let concerned: string | null = null;
    if (NOTIFY_CONCERNED.has(instance.subjectType)) {
      const handler = this.registry.get(instance.subjectType);
      const employmentId = handler.subjectEmployment
        ? await handler.subjectEmployment(tx, instance.subjectId)
        : null;
      concerned = employmentId
        ? ((
            await tx.employment.findUnique({
              where: { id: employmentId },
              select: { employee: { select: { userId: true } } },
            })
          )?.employee.userId ?? null)
        : null;
    }
    await this.notifications.notify(tx, {
      eventType:
        status === 'APPROVED'
          ? 'workflow.request_approved'
          : status === 'REJECTED'
            ? 'workflow.request_rejected'
            : 'workflow.request_failed',
      recipients: [instance.initiatorUserId, concerned],
      values: {
        ...values,
        decidedByName: decider?.displayName ?? null,
        comment: last?.comment ?? null,
      },
      link: REQUEST_LINKS[instance.subjectType] ?? '/app',
      entity: { type: 'workflow_instance', id: instanceId },
      dedupKey: `instance:${instanceId}:completed`,
    });
  }

  private event(
    tx: TenantTransaction,
    instance: { id: string; tenantId: string },
    type: string,
    nodeKey: string | null,
    actorUserId: string | null,
    payload: object,
  ) {
    return tx.workflowEvent.create({
      data: {
        tenantId: instance.tenantId,
        instanceId: instance.id,
        type,
        nodeKey,
        actorUserId,
        payload: payload as Prisma.InputJsonValue,
      },
      select: { id: true },
    });
  }

  /** Démarre une instance DANS la transaction de l'appelant (création de l'objet comprise) */
  async start(tx: TenantTransaction, input: StartWorkflowInput) {
    const actor = currentTenantActor();
    const runtime = await this.runtime(tx, input);
    const { state, effects } = runtime.start(input.context);
    const instance = {
      id: input.instanceId ?? uuidv7(),
      tenantId: actor.tenantId,
      subjectType: input.subjectType,
      subjectId: input.subjectId,
    };
    await tx.workflowInstance.create({
      data: {
        ...instance,
        versionId: input.versionId,
        initiatorUserId: input.initiatorUserId,
        status: 'RUNNING',
        state: state as unknown as Prisma.InputJsonValue,
        context: input.context,
        excludedUserIds: input.excludedUserIds,
      },
      select: { id: true },
    });
    await this.event(tx, instance, 'STARTED', null, input.initiatorUserId, {
      versionId: input.versionId,
    });
    const completed = await this.applyEffects(tx, instance, state, effects, input.initiatorUserId);
    return { instanceId: instance.id, status: completed ?? 'RUNNING' };
  }

  /** Annule une instance en cours (ex. retrait de l'objet par son demandeur) */
  async cancel(tx: TenantTransaction, instanceId: string) {
    const actor = currentTenantActor();
    const instance = await this.lock(tx, instanceId);
    if (instance.status !== 'RUNNING') return;
    const runtime = await this.runtime(tx, instance);
    const { state, effects } = runtime.apply(
      instance.state as unknown as InstanceState,
      { type: 'CANCEL' },
      {},
    );
    await this.applyEffects(tx, instance, state, effects, actor.userId);
  }

  /** Verrou de l'instance : les décisions concurrentes sont sérialisées */
  private async lock(tx: TenantTransaction, instanceId: string) {
    await tx.$queryRaw`SELECT id FROM workflow_instances WHERE id = ${instanceId}::uuid FOR UPDATE`;
    const instance = await tx.workflowInstance.findUnique({ where: { id: instanceId } });
    if (!instance) throw new ResourceNotFoundError();
    return instance;
  }

  /**
   * Décision sur une tâche : son destinataire, ou son DÉLÉGATAIRE pendant une délégation
   * active (T3-11). Le délégataire ne décide jamais sur ce qui le concerne (personnes exclues)
   * ni deux fois à la même étape (s'il y a lui-même une tâche).
   */
  async decide(
    taskId: string,
    decision: 'APPROVE' | 'REJECT',
    comment?: string,
  ): Promise<WorkflowTaskDto> {
    const actor = currentTenantActor();
    const completed = await this.db.run(async (tx) => {
      const task = await tx.workflowTask.findUnique({ where: { id: taskId } });
      if (!task) throw new ResourceNotFoundError();
      const onBehalf = task.assigneeUserId !== actor.userId;
      if (onBehalf && !(await this.delegatorsOf(tx, actor.userId)).includes(task.assigneeUserId)) {
        throw new ResourceNotFoundError();
      }
      const instance = await this.lock(tx, task.instanceId);
      const fresh = await tx.workflowTask.findUniqueOrThrow({ where: { id: taskId } });
      if (fresh.status !== 'OPEN' || instance.status !== 'RUNNING') {
        throw new BusinessRuleError(
          ErrorCode.INVALID_STATE_TRANSITION,
          'This task is no longer open.',
        );
      }
      if ((await this.concernedUsers(tx, instance)).has(actor.userId)) {
        throw new DomainError(
          ErrorCode.SOD_VIOLATION,
          403,
          'You cannot decide on a request that concerns you.',
        );
      }
      if (onBehalf) {
        const ownTask = await tx.workflowTask.count({
          where: { instanceId: instance.id, nodeKey: task.nodeKey, assigneeUserId: actor.userId },
        });
        if (ownTask) {
          throw new DomainError(
            ErrorCode.SOD_VIOLATION,
            403,
            'You already take part in this step: you cannot also decide on behalf of another approver.',
          );
        }
      }
      const runtime = await this.runtime(tx, instance);
      // Le moteur raisonne sur le DESTINATAIRE ; l'auteur réel est tracé à part
      const { state, effects } = runtime.apply(
        instance.state as unknown as InstanceState,
        { type: 'DECISION', nodeKey: task.nodeKey, userId: task.assigneeUserId, decision },
        instance.context as Record<string, unknown>,
      );
      // Décision enregistrée AVANT les effets (qui annulent les autres tâches de l'étape)
      await tx.workflowTask.update({
        where: { id: taskId },
        data: {
          status: decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
          decidedAt: new Date(),
          decidedBy: onBehalf ? actor.userId : null,
          comment: comment ?? null,
        },
      });
      await this.event(tx, instance, 'DECIDED', task.nodeKey, actor.userId, {
        decision,
        comment: comment ?? null,
        ...(onBehalf ? { onBehalfOf: task.assigneeUserId } : {}),
      });
      await recordUserAudit(tx, actor.tenantId, {
        module: 'workflow',
        action: 'workflow.task_decided',
        entityType: 'workflow_instance',
        entityId: instance.id,
        after: {
          nodeKey: task.nodeKey,
          decision,
          ...(onBehalf ? { onBehalfOf: task.assigneeUserId } : {}),
        },
      });
      return this.applyEffects(tx, instance, state, effects, actor.userId);
    });
    if (completed) this.capabilities.invalidateTenant(actor.tenantId);
    return this.task(taskId);
  }

  // -------------------------------------------------------------------------
  // Lecture : centre de tâches, suivi des instances
  // -------------------------------------------------------------------------
  private async describe(tx: TenantTransaction, instanceIds: string[]) {
    const instances = await tx.workflowInstance.findMany({
      where: { id: { in: instanceIds } },
      select: {
        id: true,
        subjectType: true,
        subjectId: true,
        initiatorUserId: true,
        version: {
          select: { graph: true, versionNumber: true, definition: { select: { labels: true } } },
        },
      },
    });
    const userIds = [
      ...new Set(instances.map((i) => i.initiatorUserId).filter((v): v is string => !!v)),
    ];
    const users = new Map(
      (
        await tx.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, displayName: true },
        })
      ).map((u) => [u.id, u.displayName]),
    );
    const result = new Map<
      string,
      {
        summary: string;
        initiator: string | null;
        definitionLabels: Record<string, string>;
        graph: WorkflowGraph;
        versionNumber: number;
      }
    >();
    for (const i of instances) {
      result.set(i.id, {
        summary: await this.registry.get(i.subjectType).summarize(tx, i.subjectId),
        initiator: i.initiatorUserId ? (users.get(i.initiatorUserId) ?? null) : null,
        definitionLabels: labels(i.version.definition.labels),
        graph: i.version.graph as unknown as WorkflowGraph,
        versionNumber: i.version.versionNumber,
      });
    }
    return result;
  }

  private toTaskDto(
    task: {
      id: string;
      instanceId: string;
      nodeKey: string;
      status: WorkflowTaskDto['status'];
      dueAt: Date | null;
      createdAt: Date;
    },
    info: {
      summary: string;
      initiator: string | null;
      definitionLabels: Record<string, string>;
      graph: WorkflowGraph;
    },
    subjectType: string,
    onBehalfOf: string | null = null,
  ): WorkflowTaskDto {
    const node = info.graph.nodes.find((n) => n.key === task.nodeKey);
    return {
      id: task.id,
      instanceId: task.instanceId,
      nodeKey: task.nodeKey,
      stepLabels: node ? (node.labels as Record<string, string>) : { fr: task.nodeKey },
      definitionLabels: info.definitionLabels,
      subjectType,
      subjectSummary: info.summary,
      initiator: info.initiator,
      status: task.status,
      dueAt: iso(task.dueAt),
      createdAt: task.createdAt.toISOString(),
      onBehalfOf,
    };
  }

  private async displayNames(tx: TenantTransaction, ids: string[]) {
    return new Map(
      (
        await tx.user.findMany({
          where: { id: { in: [...new Set(ids)] } },
          select: { id: true, displayName: true },
        })
      ).map((u) => [u.id, u.displayName]),
    );
  }

  async myTasks(query: {
    status: 'OPEN' | 'DONE';
    limit: number;
    cursor?: string | undefined;
  }): Promise<CursorPage<WorkflowTaskDto>> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      // À traiter : mes tâches + celles de mes délégants (délégation active), hors demandes
      // qui me concernent. Traitées : celles que j'ai décidées, pour moi ou par délégation.
      const delegators = query.status === 'OPEN' ? await this.delegatorsOf(tx, actor.userId) : [];
      const where: Prisma.WorkflowTaskWhereInput =
        query.status === 'OPEN'
          ? {
              status: 'OPEN',
              OR: [
                { assigneeUserId: actor.userId },
                {
                  assigneeUserId: { in: delegators },
                  instance: { NOT: { excludedUserIds: { has: actor.userId } } },
                },
              ],
            }
          : {
              status: { in: ['APPROVED', 'REJECTED'] },
              OR: [{ assigneeUserId: actor.userId, decidedBy: null }, { decidedBy: actor.userId }],
            };
      const rows = await tx.workflowTask.findMany({
        ...cursorArgs(query, 'createdAt'),
        where,
        include: {
          instance: { select: { subjectType: true, subjectId: true, excludedUserIds: true } },
        },
      });
      // Tâches que je ne pourrais pas décider (demande qui me concerne, appréciée à date) :
      // masquées, le curseur restant celui de la page brute
      const hidden = new Set<string>();
      if (query.status === 'OPEN') {
        const concerned = new Map<string, Set<string>>();
        for (const r of rows) {
          if (!concerned.has(r.instanceId)) {
            concerned.set(r.instanceId, await this.concernedUsers(tx, r.instance));
          }
          if (concerned.get(r.instanceId)!.has(actor.userId)) hidden.add(r.id);
        }
      }
      const info = await this.describe(tx, [...new Set(rows.map((r) => r.instanceId))]);
      const names = await this.displayNames(
        tx,
        rows.filter((r) => r.assigneeUserId !== actor.userId).map((r) => r.assigneeUserId),
      );
      const page = toCursorPage(rows, query.limit, (r) =>
        this.toTaskDto(
          r,
          info.get(r.instanceId)!,
          r.instance.subjectType,
          r.assigneeUserId !== actor.userId ? (names.get(r.assigneeUserId) ?? null) : null,
        ),
      );
      return { ...page, data: page.data.filter((d) => !hidden.has(d.id)) };
    });
  }

  private task(taskId: string): Promise<WorkflowTaskDto> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const task = await tx.workflowTask.findUniqueOrThrow({
        where: { id: taskId },
        include: { instance: { select: { subjectType: true } } },
      });
      const info = await this.describe(tx, [task.instanceId]);
      const onBehalfOf =
        task.assigneeUserId !== actor.userId
          ? ((await this.displayNames(tx, [task.assigneeUserId])).get(task.assigneeUserId) ?? null)
          : null;
      return this.toTaskDto(
        task,
        info.get(task.instanceId)!,
        task.instance.subjectType,
        onBehalfOf,
      );
    });
  }

  /**
   * Détail d'une instance : visible du demandeur, des destinataires de ses tâches et des
   * détenteurs de workflow.instance:read ; sinon introuvable (aucune fuite d'existence).
   */
  async instance(instanceId: string): Promise<WorkflowInstanceDto> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const instance = await tx.workflowInstance.findUnique({
        where: { id: instanceId },
        include: { tasks: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } },
      });
      if (!instance) throw new ResourceNotFoundError();
      const delegators = await this.delegatorsOf(tx, actor.userId);
      const involved =
        instance.initiatorUserId === actor.userId ||
        instance.tasks.some(
          (t) =>
            t.assigneeUserId === actor.userId ||
            t.decidedBy === actor.userId ||
            delegators.includes(t.assigneeUserId),
        );
      if (!involved && !actor.capabilities.has('workflow.instance:read'))
        throw new ResourceNotFoundError();
      const info = (await this.describe(tx, [instance.id])).get(instance.id)!;
      const assignees = new Map(
        (
          await tx.user.findMany({
            where: { id: { in: instance.tasks.map((t) => t.assigneeUserId) } },
            select: { id: true, displayName: true },
          })
        ).map((u) => [u.id, u.displayName]),
      );
      return {
        id: instance.id,
        definitionLabels: info.definitionLabels,
        versionNumber: info.versionNumber,
        subjectType: instance.subjectType,
        subjectSummary: info.summary,
        status: instance.status,
        error: instance.error,
        startedAt: instance.startedAt.toISOString(),
        completedAt: iso(instance.completedAt),
        path: (instance.state as unknown as InstanceState).path,
        tasks: instance.tasks.map((t) => ({
          nodeKey: t.nodeKey,
          assignee: assignees.get(t.assigneeUserId) ?? t.assigneeUserId,
          status: t.status,
          decidedAt: iso(t.decidedAt),
          comment: t.comment,
        })),
      };
    });
  }

  /** Suivi des instances (workflow.instance:read), du plus récent au plus ancien */
  async instances(query: {
    limit: number;
    cursor?: string | undefined;
    status?: WorkflowInstanceDto['status'] | undefined;
  }): Promise<CursorPage<WorkflowInstanceDto>> {
    const page = await this.db.run(async (tx) =>
      toCursorPage(
        await tx.workflowInstance.findMany({
          ...cursorArgs(query, 'startedAt'),
          where: query.status ? { status: query.status } : {},
          select: { id: true },
        }),
        query.limit,
        (r) => r.id,
      ),
    );
    const data: WorkflowInstanceDto[] = [];
    for (const id of page.data) data.push(await this.instance(id));
    return { data, page: page.page };
  }
}
