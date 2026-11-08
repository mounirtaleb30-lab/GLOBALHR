import {
  type BuilderGraph,
  type CreateWorkflowDefinition,
  ErrorCode,
  type SimulationResultDto,
  TENANT_ADMIN_ROLE,
  type WorkflowDefinitionDetail,
  type WorkflowDefinitionDto,
  type WorkflowSubjectType,
  subjectVariableSchema,
  type updateWorkflowDefinitionSchema,
} from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import { ExpressionError } from '@ghr/expression-engine';
import { type GraphIssue, type WorkflowGraph, simulate, validateGraph } from '@ghr/workflow-engine';
import { Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import type { z } from 'zod';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import {
  BusinessRuleError,
  ConflictError,
  DomainError,
  ResourceNotFoundError,
  ValidationFailedError,
} from '../../core/errors/domain-error.js';

/** Graphe de départ : une validation par l'administrateur, puis approuvé / refusé */
function starterGraph(): BuilderGraph {
  return {
    nodes: [
      {
        key: 'start',
        type: 'start',
        labels: { fr: 'Début', en: 'Start', ar: 'البداية' },
        position: { x: 0, y: 120 },
      },
      {
        key: 'approval',
        type: 'approval',
        labels: { fr: 'Validation', en: 'Approval', ar: 'المصادقة' },
        approvers: [{ type: 'ROLE', roleCode: TENANT_ADMIN_ROLE }],
        mode: 'ANY',
        slaHours: 48,
        position: { x: 240, y: 120 },
      },
      {
        key: 'approved',
        type: 'end',
        result: 'APPROVED',
        labels: { fr: 'Approuvé', en: 'Approved', ar: 'مقبول' },
        position: { x: 500, y: 40 },
      },
      {
        key: 'rejected',
        type: 'end',
        result: 'REJECTED',
        labels: { fr: 'Refusé', en: 'Rejected', ar: 'مرفوض' },
        position: { x: 500, y: 200 },
      },
    ],
    transitions: [
      { from: 'start', to: 'approval' },
      { from: 'approval', to: 'approved', outcome: 'APPROVED' },
      { from: 'approval', to: 'rejected', outcome: 'REJECTED' },
    ],
  };
}

const json = (graph: BuilderGraph) => graph as unknown as Prisma.InputJsonValue;
const asGraph = (value: Prisma.JsonValue) => value as unknown as WorkflowGraph;

const invalid = (issues: GraphIssue[]) =>
  new DomainError(
    ErrorCode.WORKFLOW_INVALID,
    422,
    'The workflow contains errors.',
    issues.map((i) => ({ path: i.nodeKey ?? '', code: i.code, message: i.detail ?? i.code })),
  );

/**
 * Conception des workflows : définitions, brouillon unique, publication en version
 * IMMUABLE (les instances en cours restent sur leur version), simulation, activation.
 */
@Injectable()
export class WorkflowDefinitionsService {
  constructor(private readonly db: TenantDatabase) {}

  private issuesOf(subjectType: string, graph: WorkflowGraph): GraphIssue[] {
    return validateGraph(graph, subjectVariableSchema(subjectType as WorkflowSubjectType));
  }

  private async load(tx: TenantTransaction, id: string) {
    const definition = await tx.workflowDefinition.findUnique({
      where: { id },
      include: {
        versions: {
          orderBy: { versionNumber: 'desc' },
          include: { _count: { select: { instances: true } } },
        },
      },
    });
    if (!definition) throw new ResourceNotFoundError();
    return definition;
  }

  private summary(
    d: Awaited<ReturnType<WorkflowDefinitionsService['load']>>,
  ): WorkflowDefinitionDto {
    const current = d.versions.find((v) => v.status === 'PUBLISHED');
    return {
      id: d.id,
      code: d.code,
      labels: d.labels as Record<string, string>,
      subjectType: d.subjectType,
      isActive: d.isActive,
      currentVersion: current?.versionNumber ?? null,
      hasDraft: d.versions.some((v) => v.status === 'DRAFT'),
      updatedAt: d.updatedAt.toISOString(),
    };
  }

  private detail(
    d: Awaited<ReturnType<WorkflowDefinitionsService['load']>>,
  ): WorkflowDefinitionDetail {
    const draft = d.versions.find((v) => v.status === 'DRAFT');
    const current = d.versions.find((v) => v.status === 'PUBLISHED');
    const graph = asGraph((draft ?? current ?? d.versions[0])!.graph);
    return {
      ...this.summary(d),
      versions: d.versions.map((v) => ({
        id: v.id,
        versionNumber: v.versionNumber,
        status: v.status,
        publishedAt: v.publishedAt?.toISOString() ?? null,
        instanceCount: v._count.instances,
      })),
      graph: graph as unknown as BuilderGraph,
      editable: Boolean(draft),
      issues: draft ? this.issuesOf(d.subjectType, graph) : [],
    };
  }

  async list(): Promise<WorkflowDefinitionDto[]> {
    return this.db.run(async (tx) => {
      const rows = await tx.workflowDefinition.findMany({
        orderBy: [{ code: 'asc' }],
        include: {
          versions: {
            orderBy: { versionNumber: 'desc' },
            include: { _count: { select: { instances: true } } },
          },
        },
        take: 200,
      });
      return rows.map((d) => this.summary(d));
    });
  }

  get(id: string): Promise<WorkflowDefinitionDetail> {
    return this.db.run(async (tx) => this.detail(await this.load(tx, id)));
  }

  /** Création (inactive) avec un brouillon de départ */
  async create(input: CreateWorkflowDefinition): Promise<WorkflowDefinitionDetail> {
    const actor = currentTenantActor();
    const id = uuidv7();
    return this.db.run(async (tx) => {
      try {
        await tx.workflowDefinition.create({
          data: {
            id,
            tenantId: actor.tenantId,
            code: input.code,
            labels: input.labels,
            subjectType: input.subjectType,
            isActive: false,
            createdBy: actor.userId,
          },
          select: { id: true },
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new ConflictError('A workflow with this code already exists.');
        }
        throw error;
      }
      await tx.workflowVersion.create({
        data: {
          tenantId: actor.tenantId,
          definitionId: id,
          versionNumber: 1,
          graph: json(starterGraph()),
          createdBy: actor.userId,
        },
        select: { id: true },
      });
      await recordUserAudit(tx, actor.tenantId, {
        module: 'workflow',
        action: 'workflow.created',
        entityType: 'workflow_definition',
        entityId: id,
        after: { code: input.code, subjectType: input.subjectType },
      });
      return this.detail(await this.load(tx, id));
    });
  }

  /** Enregistre le brouillon (créé à partir de la version en vigueur s'il n'existe pas) */
  async saveDraft(id: string, graph: BuilderGraph): Promise<WorkflowDefinitionDetail> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const definition = await this.load(tx, id);
      const draft = definition.versions.find((v) => v.status === 'DRAFT');
      if (draft) {
        await tx.workflowVersion.update({
          where: { id: draft.id },
          data: { graph: json(graph), updatedBy: actor.userId },
        });
      } else {
        await tx.workflowVersion.create({
          data: {
            tenantId: actor.tenantId,
            definitionId: id,
            versionNumber: (definition.versions[0]?.versionNumber ?? 0) + 1,
            graph: json(graph),
            createdBy: actor.userId,
          },
          select: { id: true },
        });
      }
      return this.detail(await this.load(tx, id));
    });
  }

  async discardDraft(id: string): Promise<WorkflowDefinitionDetail> {
    return this.db.run(async (tx) => {
      const definition = await this.load(tx, id);
      const draft = definition.versions.find((v) => v.status === 'DRAFT');
      if (!draft)
        throw new BusinessRuleError(
          ErrorCode.INVALID_STATE_TRANSITION,
          'There is no draft to discard.',
        );
      if (definition.versions.length === 1) {
        throw new BusinessRuleError(
          ErrorCode.INVALID_STATE_TRANSITION,
          'The first version cannot be discarded.',
        );
      }
      await tx.workflowVersion.delete({ where: { id: draft.id } });
      return this.detail(await this.load(tx, id));
    });
  }

  /** Publication : le brouillon devient une version immuable ; la précédente est retirée */
  async publish(id: string): Promise<WorkflowDefinitionDetail> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const definition = await this.load(tx, id);
      const draft = definition.versions.find((v) => v.status === 'DRAFT');
      if (!draft)
        throw new BusinessRuleError(
          ErrorCode.INVALID_STATE_TRANSITION,
          'There is no draft to publish.',
        );
      const issues = this.issuesOf(definition.subjectType, asGraph(draft.graph));
      if (issues.length) throw invalid(issues);
      await tx.workflowVersion.updateMany({
        where: { definitionId: id, status: 'PUBLISHED' },
        data: { status: 'RETIRED' },
      });
      await tx.workflowVersion.update({
        where: { id: draft.id },
        data: { status: 'PUBLISHED', publishedAt: new Date(), publishedBy: actor.userId },
      });
      await recordUserAudit(tx, actor.tenantId, {
        module: 'workflow',
        action: 'workflow.published',
        entityType: 'workflow_definition',
        entityId: id,
        after: { versionNumber: draft.versionNumber },
      });
      return this.detail(await this.load(tx, id));
    });
  }

  /** Libellés, activation (une seule définition active par type d'objet, version publiée exigée) */
  async update(
    id: string,
    input: z.infer<typeof updateWorkflowDefinitionSchema>,
  ): Promise<WorkflowDefinitionDetail> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const definition = await this.load(tx, id);
      if (input.isActive === true && !definition.isActive) {
        if (!definition.versions.some((v) => v.status === 'PUBLISHED')) {
          throw new BusinessRuleError(
            ErrorCode.INVALID_STATE_TRANSITION,
            'Publish a version before activating the workflow.',
          );
        }
        const other = await tx.workflowDefinition.findFirst({
          where: { subjectType: definition.subjectType, isActive: true, id: { not: id } },
          select: { code: true },
        });
        if (other) {
          throw new BusinessRuleError(
            ErrorCode.INVALID_STATE_TRANSITION,
            `Another workflow (${other.code}) is already active for this subject.`,
          );
        }
      }
      await tx.workflowDefinition.update({
        where: { id },
        data: {
          ...(input.labels ? { labels: input.labels } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          updatedBy: actor.userId,
        },
      });
      await recordUserAudit(tx, actor.tenantId, {
        module: 'workflow',
        action: 'workflow.updated',
        entityType: 'workflow_definition',
        entityId: id,
        before: { isActive: definition.isActive },
        after: input,
      });
      return this.detail(await this.load(tx, id));
    });
  }

  /** Simulation du brouillon (ou de la version en vigueur) avec un contexte et des décisions */
  async simulate(
    id: string,
    context: Record<string, string | number | boolean | null>,
    decisions: Record<string, 'APPROVE' | 'REJECT'>,
  ): Promise<SimulationResultDto> {
    const detail = await this.get(id);
    const graph = detail.graph as unknown as WorkflowGraph;
    const issues = this.issuesOf(detail.subjectType, graph);
    if (issues.length) throw invalid(issues);
    let result: ReturnType<typeof simulate>;
    try {
      result = simulate(
        graph,
        subjectVariableSchema(detail.subjectType as WorkflowSubjectType),
        context,
        decisions,
      );
    } catch (error) {
      if (error instanceof ExpressionError) {
        throw new ValidationFailedError([
          {
            path: `context${error.subject ? `.${error.subject}` : ''}`,
            code: error.code,
            message: error.message,
          },
        ]);
      }
      throw error;
    }
    return {
      ...result,
      steps: result.steps.map((s) => ({
        nodeKey: s.nodeKey,
        effect: s.effect as unknown as Record<string, unknown>,
      })),
    };
  }
}
