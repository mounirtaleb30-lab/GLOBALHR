import { Module } from '@nestjs/common';
import {
  AccountDelegationsController,
  DelegationsAdminController,
} from './delegations.controller.js';
import { DelegationsService } from './delegations.service.js';
import { WorkflowSubjectRegistry } from './subjects.js';
import { WorkflowDefinitionsController, WorkflowTasksController } from './workflow.controller.js';
import { WorkflowDefinitionsService } from './workflow-definitions.service.js';
import { WorkflowService } from './workflow.service.js';
import { WorkflowReminders, WorkflowRemindersController } from './workflow-reminders.js';

/**
 * Workflows (docs/03 §8.2, ADR-049 / ADR-054) : conception (définitions, versions immuables,
 * simulation), exécution (instances, tâches, validateurs hiérarchiques), centre de tâches et
 * délégations. Les modules métier démarrent les instances via WorkflowService et
 * enregistrent leur SubjectHandler.
 */
@Module({
  controllers: [
    WorkflowDefinitionsController,
    WorkflowTasksController,
    AccountDelegationsController,
    DelegationsAdminController,
    WorkflowRemindersController,
  ],
  providers: [
    WorkflowSubjectRegistry,
    WorkflowService,
    WorkflowDefinitionsService,
    DelegationsService,
    WorkflowReminders,
  ],
  exports: [WorkflowSubjectRegistry, WorkflowService],
})
export class WorkflowModule {}

export { type CompletionStatus, type SubjectHandler, WorkflowSubjectRegistry } from './subjects.js';
export { managersOfEmployment, primaryEmploymentOfUser } from './hierarchy.js';
export { WorkflowReminders } from './workflow-reminders.js';
export { type StartWorkflowInput, WorkflowService } from './workflow.service.js';
