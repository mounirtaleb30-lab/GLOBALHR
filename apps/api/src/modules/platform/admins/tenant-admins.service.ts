import {
  ErrorCode,
  type InviteAdmin,
  type InvitationIssued,
  type TenantAdmin,
} from '@ghr/contracts';
import { Prisma, setTenantContext } from '@ghr/database';
import { Inject, Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { APP_CONFIG, type AppConfig } from '../../../config/app-config.js';
import { PlatformPrismaService } from '../../../core/database/platform-prisma.service.js';
import {
  BusinessRuleError,
  ConflictError,
  ResourceNotFoundError,
} from '../../../core/errors/domain-error.js';
import { invitationState, issueInvitation } from '../../invitations/index.js';
import { NotificationsService } from '../../notifications/index.js';
import { currentPlatformActor } from '../shared/actor.js';
import { PlatformAuditService } from '../shared/platform-audit.service.js';
import { PlatformSettingsService } from '../shared/platform-settings.service.js';
import { recordTenantAudit } from '../shared/tenant-audit.js';
import { TENANT_ADMIN_ROLE } from '../shared/system-roles.js';

type Tx = Prisma.TransactionClient;

/** Colonnes de `users` accessibles au rôle ghr_platform (jamais password_hash) */
const USER_COLUMNS = {
  id: true,
  email: true,
  displayName: true,
  status: true,
  createdAt: true,
} as const;

@Injectable()
export class TenantAdminsService {
  constructor(
    private readonly db: PlatformPrismaService,
    private readonly audit: PlatformAuditService,
    private readonly settings: PlatformSettingsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly notifications: NotificationsService,
  ) {}

  private issueInvitation(
    tx: Tx,
    p: {
      tenantId: string;
      tenantSlug: string;
      userId: string;
      locale: string;
      ttlHours: number;
      email: string;
    },
  ): Promise<InvitationIssued> {
    return issueInvitation(tx, {
      ...p,
      webOrigin: this.config.WEB_ORIGIN,
      createdByPlatformUserId: currentPlatformActor().userId,
      notifications: this.notifications,
    });
  }
  /** Crée un administrateur client invité (dans une transaction au contexte tenant positionné) */
  async inviteInTransaction(
    tx: Tx,
    p: {
      tenantId: string;
      tenantSlug: string;
      locale: string;
      admin: InviteAdmin;
      ttlHours: number;
      adminRoleId: string;
    },
  ): Promise<InvitationIssued> {
    const userId = uuidv7();
    try {
      await tx.user.create({
        data: {
          id: userId,
          tenantId: p.tenantId,
          email: p.admin.email,
          displayName: p.admin.displayName,
          status: 'INVITED',
          locale: p.locale,
        },
        select: { id: true },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictError('A user with this email already exists in this tenant.');
      }
      throw error;
    }
    const assignmentId = uuidv7();
    await tx.userRoleAssignment.create({
      data: {
        id: assignmentId,
        tenantId: p.tenantId,
        userId,
        roleId: p.adminRoleId,
        validFrom: new Date(new Date().toISOString().slice(0, 10)),
      },
      select: { id: true },
    });
    await tx.assignmentScope.create({
      data: { tenantId: p.tenantId, assignmentId, scopeType: 'TENANT' },
      select: { id: true },
    });
    await recordTenantAudit(tx, {
      tenantId: p.tenantId,
      action: 'user.invited',
      entityType: 'user',
      entityId: userId,
      after: { email: p.admin.email, role: TENANT_ADMIN_ROLE },
    });
    return this.issueInvitation(tx, {
      tenantId: p.tenantId,
      tenantSlug: p.tenantSlug,
      userId,
      locale: p.locale,
      ttlHours: p.ttlHours,
      email: p.admin.email,
    });
  }

  private async loadTenant(tenantId: string) {
    const tenant = await this.db.client.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true, slug: true, status: true, defaultLocale: true },
    });
    if (!tenant) throw new ResourceNotFoundError();
    return tenant;
  }

  private assertWritable(status: string): void {
    if (status === 'ARCHIVED') {
      throw new BusinessRuleError(
        ErrorCode.INVALID_STATE_TRANSITION,
        'An archived tenant cannot be modified.',
      );
    }
  }

  async invite(tenantId: string, admin: InviteAdmin): Promise<InvitationIssued> {
    const tenant = await this.loadTenant(tenantId);
    this.assertWritable(tenant.status);
    const today = new Date(new Date().toISOString().slice(0, 10));
    const license = await this.db.client.license.findFirst({
      where: {
        tenantId,
        status: 'ACTIVE',
        startsOn: { lte: today },
        OR: [{ endsOn: null }, { endsOn: { gt: today } }],
      },
      orderBy: { startsOn: 'desc' },
      select: { maxUsers: true },
    });
    if (!license)
      throw new BusinessRuleError(
        ErrorCode.LICENSE_QUOTA_EXCEEDED,
        'The tenant has no active license.',
      );
    const { ttlHours } = { ttlHours: (await this.settings.all())['invitations.ttlHours'] };

    const issued = await this.db.client.$transaction(async (tx) => {
      await setTenantContext(tx, { tenantId });
      const users = await tx.user.count({ where: { status: { not: 'DISABLED' } } });
      if (users >= license.maxUsers) {
        throw new BusinessRuleError(
          ErrorCode.LICENSE_QUOTA_EXCEEDED,
          `User quota reached (${license.maxUsers}).`,
        );
      }
      const role = await tx.role.findUnique({
        where: { tenantId_code: { tenantId, code: TENANT_ADMIN_ROLE } },
        select: { id: true },
      });
      if (!role) throw new ResourceNotFoundError('Tenant administrator role is missing.');
      const result = await this.inviteInTransaction(tx, {
        tenantId,
        tenantSlug: tenant.slug,
        locale: tenant.defaultLocale,
        admin,
        ttlHours,
        adminRoleId: role.id,
      });
      await this.audit.record(
        {
          action: 'tenant.admin.invite',
          outcome: 'SUCCESS',
          tenantId,
          entityType: 'user',
          entityId: result.userId,
          after: { email: admin.email },
        },
        tx,
      );
      return result;
    });
    return issued;
  }

  async list(tenantId: string): Promise<TenantAdmin[]> {
    await this.loadTenant(tenantId);
    return this.db.client.$transaction(async (tx) => {
      await setTenantContext(tx, { tenantId });
      const users = await tx.user.findMany({
        where: { roleAssignments: { some: { role: { code: TENANT_ADMIN_ROLE } } } },
        select: {
          ...USER_COLUMNS,
          invitations: {
            where: { purpose: 'ACTIVATION' },
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { expiresAt: true, acceptedAt: true, revokedAt: true },
          },
        },
        orderBy: { createdAt: 'asc' },
      });
      return users.map((u) => {
        const inv = u.invitations[0];
        const state = invitationState(inv);
        return {
          userId: u.id,
          email: u.email,
          displayName: u.displayName,
          status: u.status,
          invitation: { state, expiresAt: inv?.expiresAt.toISOString() ?? null },
          createdAt: u.createdAt.toISOString(),
        } satisfies TenantAdmin;
      });
    });
  }

  /** Nouveau lien : les invitations en cours sont révoquées */
  async reissue(tenantId: string, userId: string): Promise<InvitationIssued> {
    const tenant = await this.loadTenant(tenantId);
    this.assertWritable(tenant.status);
    const ttlHours = (await this.settings.all())['invitations.ttlHours'];
    return this.db.client.$transaction(async (tx) => {
      await setTenantContext(tx, { tenantId });
      const user = await tx.user.findFirst({
        where: { id: userId, roleAssignments: { some: { role: { code: TENANT_ADMIN_ROLE } } } },
        select: USER_COLUMNS,
      });
      if (!user) throw new ResourceNotFoundError();
      if (user.status !== 'INVITED') {
        throw new BusinessRuleError(
          ErrorCode.INVALID_STATE_TRANSITION,
          'Only invited users can receive a new invitation.',
        );
      }
      await tx.userInvitation.updateMany({
        where: { userId, purpose: 'ACTIVATION', acceptedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      const issued = await this.issueInvitation(tx, {
        tenantId,
        tenantSlug: tenant.slug,
        userId,
        locale: tenant.defaultLocale,
        ttlHours,
        email: user.email,
      });
      await recordTenantAudit(tx, {
        tenantId,
        action: 'user.invitation_reissued',
        entityType: 'user',
        entityId: userId,
      });
      await this.audit.record(
        {
          action: 'tenant.admin.reinvite',
          outcome: 'SUCCESS',
          tenantId,
          entityType: 'user',
          entityId: userId,
        },
        tx,
      );
      return issued;
    });
  }

  /** Révoque l'invitation ; un administrateur jamais activé est désactivé */
  async revoke(tenantId: string, userId: string): Promise<void> {
    const tenant = await this.loadTenant(tenantId);
    this.assertWritable(tenant.status);
    await this.db.client.$transaction(async (tx) => {
      await setTenantContext(tx, { tenantId });
      const user = await tx.user.findFirst({
        where: { id: userId, roleAssignments: { some: { role: { code: TENANT_ADMIN_ROLE } } } },
        select: USER_COLUMNS,
      });
      if (!user) throw new ResourceNotFoundError();
      await tx.userInvitation.updateMany({
        where: { userId, purpose: 'ACTIVATION', acceptedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (user.status === 'INVITED') {
        await tx.user.update({
          where: { tenantId_id: { tenantId, id: userId } },
          data: { status: 'DISABLED' },
          select: { id: true },
        });
      }
      await recordTenantAudit(tx, {
        tenantId,
        action: 'user.invitation_revoked',
        entityType: 'user',
        entityId: userId,
      });
      await this.audit.record(
        {
          action: 'tenant.admin.revoke',
          outcome: 'SUCCESS',
          tenantId,
          entityType: 'user',
          entityId: userId,
          before: { status: user.status },
        },
        tx,
      );
    });
  }
}
