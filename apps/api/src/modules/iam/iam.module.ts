import { Module } from '@nestjs/common';
import { BuilderModule } from '../builder/index.js';
import { WorkflowModule } from '../workflow/index.js';
import { AssignmentWorkflowHandler } from './assignments/assignment-workflow.handler.js';
import { AssignmentsService } from './assignments/assignments.service.js';
import { AccountController, TenantAuthController } from './auth/tenant-auth.controller.js';
import { TenantAuthService } from './auth/tenant-auth.service.js';
import {
  RolesController,
  SecurityPolicyController,
  TenantAuditController,
  UsersController,
} from './iam-admin.controller.js';
import { RolesService } from './roles/roles.service.js';
import { SecurityPolicyService, TenantAuditService } from './security/security-policy.service.js';
import { UsersService } from './users/users.service.js';

/**
 * Identité & accès des utilisateurs clients (niveau 2 — docs/04 §1) :
 * authentification /api/v1/auth/*, compte /api/v1/account/*, administration /api/v1/iam/*,
 * journal /api/v1/audit/logs. Accès base via le rôle ghr_app, sous contexte RLS du tenant.
 */
@Module({
  imports: [WorkflowModule, BuilderModule],
  controllers: [
    TenantAuthController,
    AccountController,
    UsersController,
    RolesController,
    SecurityPolicyController,
    TenantAuditController,
  ],
  providers: [
    TenantAuthService,
    UsersService,
    AssignmentsService,
    AssignmentWorkflowHandler,
    RolesService,
    SecurityPolicyService,
    TenantAuditService,
  ],
  // Invitation du compte d'une recrue (conversion d'un candidat, ADR-072)
  exports: [UsersService],
})
export class IamModule {}
