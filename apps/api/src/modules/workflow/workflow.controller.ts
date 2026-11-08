import {
  PAGINATION_DEFAULT_LIMIT,
  PAGINATION_MAX_LIMIT,
  WORKFLOW_SUBJECTS,
  createWorkflowDefinitionSchema,
  decideTaskSchema,
  pageOf,
  saveDraftSchema,
  simulateWorkflowSchema,
  simulationResultSchema,
  updateWorkflowDefinitionSchema,
  workflowDefinitionDetailSchema,
  workflowDefinitionSchema,
  workflowInstanceSchema,
  workflowTaskSchema,
} from '@ghr/contracts';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { RecentAuth, TenantAccess } from '../../core/auth/access.decorators.js';
import { openApiSchema } from '../../core/openapi/zod-openapi.js';
import { WorkflowDefinitionsService } from './workflow-definitions.service.js';
import { WorkflowService } from './workflow.service.js';

const uuid = { schema: z.uuid() };
const limit = z.coerce
  .number()
  .int()
  .min(1)
  .max(PAGINATION_MAX_LIMIT)
  .default(PAGINATION_DEFAULT_LIMIT);
const taskQuery = z.object({
  status: z.enum(['OPEN', 'DONE']).default('OPEN'),
  limit,
  cursor: z.uuid().optional(),
});
const instanceQuery = z.object({
  status: z.enum(['RUNNING', 'APPROVED', 'REJECTED', 'CANCELLED', 'ERROR']).optional(),
  limit,
  cursor: z.uuid().optional(),
});

/** Conception des workflows : /api/v1/workflow/definitions */
@ApiTags('workflow · definitions')
@Controller({ path: 'workflow' })
export class WorkflowDefinitionsController {
  constructor(private readonly definitions: WorkflowDefinitionsService) {}

  @Get('subjects')
  @TenantAccess('workflow.definition:read')
  @ApiOperation({ summary: 'Objets pouvant suivre un workflow, et leurs variables' })
  subjects() {
    return WORKFLOW_SUBJECTS;
  }

  @Get('definitions')
  @TenantAccess('workflow.definition:read')
  @ApiOkResponse({ schema: openApiSchema(z.array(workflowDefinitionSchema)) })
  list() {
    return this.definitions.list();
  }

  @Post('definitions')
  @TenantAccess('workflow.definition:manage')
  @ApiOperation({ summary: 'Crée un workflow (inactif) avec un brouillon de départ' })
  @ApiCreatedResponse({ schema: openApiSchema(workflowDefinitionDetailSchema) })
  create(
    @Body({ schema: createWorkflowDefinitionSchema })
    body: z.infer<typeof createWorkflowDefinitionSchema>,
  ) {
    return this.definitions.create(body);
  }

  @Get('definitions/:id')
  @TenantAccess('workflow.definition:read')
  @ApiOkResponse({ schema: openApiSchema(workflowDefinitionDetailSchema) })
  get(@Param('id', uuid) id: string) {
    return this.definitions.get(id);
  }

  @Patch('definitions/:id')
  @TenantAccess('workflow.definition:manage')
  @RecentAuth()
  @ApiOperation({ summary: 'Libellés et activation (une seule définition active par objet)' })
  @ApiOkResponse({ schema: openApiSchema(workflowDefinitionDetailSchema) })
  update(
    @Param('id', uuid) id: string,
    @Body({ schema: updateWorkflowDefinitionSchema })
    body: z.infer<typeof updateWorkflowDefinitionSchema>,
  ) {
    return this.definitions.update(id, body);
  }

  @Put('definitions/:id/draft')
  @TenantAccess('workflow.definition:manage')
  @ApiOperation({
    summary: 'Enregistre le brouillon (anomalies renvoyées, publication bloquée tant qu’il y en a)',
  })
  @ApiOkResponse({ schema: openApiSchema(workflowDefinitionDetailSchema) })
  saveDraft(
    @Param('id', uuid) id: string,
    @Body({ schema: saveDraftSchema }) body: z.infer<typeof saveDraftSchema>,
  ) {
    return this.definitions.saveDraft(id, body.graph);
  }

  @Delete('definitions/:id/draft')
  @TenantAccess('workflow.definition:manage')
  @ApiOkResponse({ schema: openApiSchema(workflowDefinitionDetailSchema) })
  discardDraft(@Param('id', uuid) id: string) {
    return this.definitions.discardDraft(id);
  }

  @Post('definitions/:id/publish')
  @HttpCode(200)
  @TenantAccess('workflow.definition:manage')
  @RecentAuth()
  @ApiOperation({ summary: 'Publie le brouillon en version immuable' })
  @ApiOkResponse({ schema: openApiSchema(workflowDefinitionDetailSchema) })
  publish(@Param('id', uuid) id: string) {
    return this.definitions.publish(id);
  }

  @Post('definitions/:id/simulate')
  @HttpCode(200)
  @TenantAccess('workflow.definition:read')
  @ApiOperation({ summary: 'Simule un parcours (validateurs fictifs, décisions scriptées)' })
  @ApiOkResponse({ schema: openApiSchema(simulationResultSchema) })
  simulate(
    @Param('id', uuid) id: string,
    @Body({ schema: simulateWorkflowSchema }) body: z.infer<typeof simulateWorkflowSchema>,
  ) {
    return this.definitions.simulate(id, body.context, body.decisions);
  }
}

/** Centre de tâches et suivi : /api/v1/workflow/tasks, /api/v1/workflow/instances */
@ApiTags('workflow · tasks')
@Controller({ path: 'workflow' })
export class WorkflowTasksController {
  constructor(private readonly workflow: WorkflowService) {}

  @Get('tasks')
  @TenantAccess()
  @ApiOperation({ summary: 'Mes tâches (à traiter ou traitées)' })
  @ApiOkResponse({ schema: openApiSchema(pageOf(workflowTaskSchema)) })
  tasks(@Query({ schema: taskQuery }) query: z.infer<typeof taskQuery>) {
    return this.workflow.myTasks(query);
  }

  @Post('tasks/:id/decision')
  @HttpCode(200)
  @TenantAccess()
  @ApiOperation({ summary: 'Approuve ou refuse une tâche dont je suis destinataire' })
  @ApiOkResponse({ schema: openApiSchema(workflowTaskSchema) })
  decide(
    @Param('id', uuid) id: string,
    @Body({ schema: decideTaskSchema }) body: z.infer<typeof decideTaskSchema>,
  ) {
    return this.workflow.decide(id, body.decision, body.comment);
  }

  @Get('instances')
  @TenantAccess('workflow.instance:read')
  @ApiOkResponse({ schema: openApiSchema(pageOf(workflowInstanceSchema)) })
  instances(@Query({ schema: instanceQuery }) query: z.infer<typeof instanceQuery>) {
    return this.workflow.instances(query);
  }

  @Get('instances/:id')
  @TenantAccess()
  @ApiOperation({
    summary: 'Détail d’une instance (demandeur, destinataires ou permission de suivi)',
  })
  @ApiOkResponse({ schema: openApiSchema(workflowInstanceSchema) })
  instance(@Param('id', uuid) id: string) {
    return this.workflow.instance(id);
  }
}
