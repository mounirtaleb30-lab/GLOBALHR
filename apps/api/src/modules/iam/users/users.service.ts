import {
  ENFORCED_SCOPE_TYPES,
  ErrorCode,
  type Assignment,
  type InvitationIssued,
  type InviteUser,
  type SetTemporaryPassword,
  TEMPORARY_PASSWORD_TTL_HOURS,
  type TemporaryPasswordIssued,
  type UserDetail,
  type UserSummary,
  type updateUserSchema,
  type userListQuerySchema,
} from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import { Inject, Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import type { z } from 'zod';
import { APP_CONFIG, type AppConfig } from '../../../config/app-config.js';
import { recordUserAudit } from '../../../core/audit/tenant-audit.js';
import { CapabilityService } from '../../../core/authorization/capability.service.js';
import { TenantDatabase } from '../../../core/database/tenant-database.js';
import {
  BusinessRuleError,
  ConflictError,
  DomainError,
  ResourceNotFoundError,
} from '../../../core/errors/domain-error.js';
import {
  type CursorPage,
  cursorArgs,
  iso,
  isoDay,
  toCursorPage,
} from '../../../core/http/pagination.js';
import {
  type InvitationPurpose,
  PASSWORD_RESET_TTL_HOURS,
  invitationState,
  issueInvitation,
} from '../../invitations/index.js';
import {
  generateTemporaryPassword,
  hashPassword,
  passwordPolicyViolations,
} from '../../../core/security/password.js';
import { EntityAttributesService } from '../../builder/index.js';
import { NotificationsService } from '../../notifications/index.js';
import {
  type TenantActor,
  assertAdminsRemain,
  assertNotSelf,
  assertOutranks,
  currentTenantActor,
  todayDate,
} from '../shared/actor.js';
import { tenantSecurityPolicy } from '../shared/password-policy.js';

/**
 * Validité des invitations émises par l'administration client. Le paramètre plateforme
 * `invitations.ttlHours` (même valeur par défaut) régit celles du SuperAdmin : la table des
 * paramètres éditeur n'est pas lisible par le rôle applicatif (ADR-036).
 */
export const TENANT_INVITATION_TTL_HOURS = 72;

const labels = (value: Prisma.JsonValue) => value as Record<string, string>;

const activeAssignmentFilter = (): Prisma.UserRoleAssignmentWhereInput => {
  const today = todayDate();
  return {
    status: 'ACTIVE',
    validFrom: { lte: today },
    OR: [{ validTo: null }, { validTo: { gt: today } }],
    role: { isActive: true },
  };
};

const summarySelect = {
  id: true,
  email: true,
  displayName: true,
  status: true,
  mfaEnabledAt: true,
  lockedUntil: true,
  lastLoginAt: true,
  createdAt: true,
} satisfies Prisma.UserSelect;

type SummaryRow = Prisma.UserGetPayload<{ select: typeof summarySelect }> & {
  roleAssignments: { role: { id: string; code: string; labels: Prisma.JsonValue } }[];
};

/** Statut affiché : un compte actif dont le verrouillage court est présenté « LOCKED » */
const displayStatus = (u: {
  status: UserSummary['status'];
  lockedUntil: Date | null;
}): UserSummary['status'] =>
  u.status === 'ACTIVE' && u.lockedUntil && u.lockedUntil > new Date() ? 'LOCKED' : u.status;

function toSummary(u: SummaryRow): UserSummary {
  const roles = new Map(
    u.roleAssignments.map((a) => [
      a.role.id,
      { id: a.role.id, code: a.role.code, labels: labels(a.role.labels) },
    ]),
  );
  return {
    id: u.id,
    email: u.email,
    displayName: u.displayName,
    status: displayStatus(u),
    mfaEnabled: u.mfaEnabledAt !== null,
    lastLoginAt: iso(u.lastLoginAt),
    createdAt: u.createdAt.toISOString(),
    roles: [...roles.values()],
  };
}

export const assignmentInclude = {
  role: { select: { id: true, code: true, labels: true, isPrivileged: true, isActive: true } },
  scopes: {
    select: { scopeType: true, refId: true, refCode: true },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.UserRoleAssignmentInclude;

type AssignmentRow = Prisma.UserRoleAssignmentGetPayload<{ include: typeof assignmentInclude }>;

export function toAssignment(a: AssignmentRow): Assignment {
  const today = todayDate();
  return {
    id: a.id,
    userId: a.userId,
    role: {
      id: a.role.id,
      code: a.role.code,
      labels: labels(a.role.labels),
      isPrivileged: a.role.isPrivileged,
    },
    validFrom: isoDay(a.validFrom)!,
    validTo: isoDay(a.validTo),
    status: a.status,
    origin: a.origin,
    workflowInstanceId: a.workflowInstanceId,
    active:
      a.status === 'ACTIVE' &&
      a.role.isActive &&
      a.validFrom <= today &&
      (a.validTo === null || a.validTo > today),
    scopes: a.scopes.map((s) => ({
      type: s.scopeType,
      refId: s.refId,
      refCode: s.refCode,
      enforced: ENFORCED_SCOPE_TYPES.includes(s.scopeType),
    })),
  };
}

@Injectable()
export class UsersService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly capabilities: CapabilityService,
    private readonly attributes: EntityAttributesService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly notifications: NotificationsService,
  ) {}

  private summaryArgs() {
    return {
      select: {
        ...summarySelect,
        roleAssignments: {
          where: activeAssignmentFilter(),
          select: { role: { select: { id: true, code: true, labels: true } } },
        },
      },
    };
  }

  async list(query: z.infer<typeof userListQuerySchema>): Promise<CursorPage<UserSummary>> {
    const rows = await this.db.run((tx) =>
      tx.user.findMany({
        ...cursorArgs(query, 'createdAt'),
        where: {
          ...(query.status === 'LOCKED'
            ? { status: 'ACTIVE', lockedUntil: { gt: new Date() } }
            : query.status
              ? { status: query.status }
              : {}),
          ...(query.q
            ? {
                OR: [
                  { email: { contains: query.q, mode: 'insensitive' } },
                  { displayName: { contains: query.q, mode: 'insensitive' } },
                ],
              }
            : {}),
        },
        ...this.summaryArgs(),
      }),
    );
    return toCursorPage(rows, query.limit, toSummary);
  }

  private async loadUser(tx: TenantTransaction, id: string) {
    const user = await tx.user.findUnique({ where: { id }, ...this.summaryArgs() });
    if (!user) throw new ResourceNotFoundError();
    return user;
  }

  /** Le module « builder » (champs personnalisés) est-il activé pour ce tenant ? */
  private async builderEnabled(): Promise<boolean> {
    return (await this.capabilities.modules(currentTenantActor().tenantId)).has('builder');
  }

  async get(id: string): Promise<UserDetail> {
    const withAttributes = await this.builderEnabled();
    return this.db.run(async (tx) => {
      const user = await this.loadUser(tx, id);
      const extra = await tx.user.findUniqueOrThrow({
        where: { id },
        select: {
          locale: true,
          customAttributes: true,
          mustChangePassword: true,
          temporaryPasswordExpiresAt: true,
          roleAssignments: {
            include: assignmentInclude,
            orderBy: [{ validFrom: 'desc' }, { id: 'desc' }],
          },
          invitations: {
            where: { purpose: 'ACTIVATION' },
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { expiresAt: true, acceptedAt: true, revokedAt: true },
          },
        },
      });
      const inv = extra.invitations[0];
      return {
        ...toSummary(user),
        locale: extra.locale,
        lockedUntil:
          user.lockedUntil && user.lockedUntil > new Date() ? user.lockedUntil.toISOString() : null,
        mustChangePassword: extra.mustChangePassword,
        temporaryPasswordExpiresAt: iso(extra.temporaryPasswordExpiresAt),
        assignments: extra.roleAssignments.map(toAssignment),
        invitation: { state: invitationState(inv), expiresAt: iso(inv?.expiresAt) },
        attributes: withAttributes
          ? await this.attributes.read(tx, 'USER', extra.customAttributes)
          : null,
      };
    });
  }

  /** Quota de la licence active : comptes non désactivés */
  private async assertQuota(tx: TenantTransaction, tenantId: string): Promise<void> {
    const today = todayDate();
    const license = await tx.license.findFirst({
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
        'The workspace has no active license.',
      );
    const used = await tx.user.count({ where: { status: { not: 'DISABLED' } } });
    if (used >= license.maxUsers) {
      throw new BusinessRuleError(
        ErrorCode.LICENSE_QUOTA_EXCEEDED,
        `User quota reached (${license.maxUsers}).`,
      );
    }
  }

  private async issue(
    tx: TenantTransaction,
    actor: TenantActor,
    user: { id: string; email: string; locale: string | null },
    purpose: InvitationPurpose = 'ACTIVATION',
  ) {
    const tenant = await tx.tenant.findUniqueOrThrow({
      where: { id: actor.tenantId },
      select: { slug: true, defaultLocale: true },
    });
    return issueInvitation(tx, {
      webOrigin: this.config.WEB_ORIGIN,
      tenantId: actor.tenantId,
      tenantSlug: tenant.slug,
      userId: user.id,
      email: user.email,
      locale: user.locale ?? tenant.defaultLocale,
      ttlHours: purpose === 'ACTIVATION' ? TENANT_INVITATION_TTL_HOURS : PASSWORD_RESET_TTL_HOURS,
      createdBy: actor.userId,
      purpose,
      notifications: this.notifications,
    });
  }

  /**
   * Lien de réinitialisation du mot de passe d'un compte ACTIF (oubli). Le mot de passe actuel
   * reste valable jusqu'à l'usage du lien ; la double authentification n'est pas contournée.
   * Un nouveau lien révoque le précédent.
   */
  async issuePasswordReset(id: string): Promise<InvitationIssued> {
    const actor = currentTenantActor();
    assertNotSelf(actor, id); // son propre mot de passe se change depuis « Mon compte »
    await this.assertCanActOn(actor, id);
    return this.db.run(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id },
        select: { id: true, email: true, locale: true, status: true, passwordHash: true },
      });
      if (!user) throw new ResourceNotFoundError();
      if (user.status !== 'ACTIVE' || !user.passwordHash) {
        throw new BusinessRuleError(
          ErrorCode.INVALID_STATE_TRANSITION,
          'A password reset link can only be issued for an active account.',
        );
      }
      await tx.userInvitation.updateMany({
        where: { userId: id, purpose: 'PASSWORD_RESET', acceptedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      const issued = await this.issue(tx, actor, user, 'PASSWORD_RESET');
      await recordUserAudit(tx, actor.tenantId, {
        action: 'user.password_reset_issued',
        entityType: 'user',
        entityId: id,
        after: { expiresAt: issued.expiresAt },
      });
      return issued;
    });
  }

  /**
   * Mot de passe provisoire fixé par l'administrateur (ADR-069), pour un compte actif ou encore
   * invité (activation sans e-mail). Saisi ou généré, il est communiqué hors application,
   * expire après 72 h et doit être remplacé à la prochaine connexion — après la double
   * authentification, jamais contournée. Les sessions, liens et étapes de connexion en cours
   * sont fermés.
   */
  async setTemporaryPassword(
    id: string,
    input: SetTemporaryPassword,
  ): Promise<TemporaryPasswordIssued> {
    const actor = currentTenantActor();
    assertNotSelf(actor, id); // son propre mot de passe se change depuis « Mon compte »
    await this.assertCanActOn(actor, id);
    return this.db.run(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id },
        select: { id: true, email: true, status: true },
      });
      if (!user) throw new ResourceNotFoundError();
      if (user.status !== 'ACTIVE' && user.status !== 'INVITED') {
        throw new BusinessRuleError(
          ErrorCode.INVALID_STATE_TRANSITION,
          'A temporary password can only be set for an active or invited account.',
        );
      }
      const policy = await tenantSecurityPolicy(tx, actor.tenantId);
      // Politique de base seulement : comparer à l'historique révélerait d'anciens mots de passe
      const password =
        input.password ?? generateTemporaryPassword(policy.passwordMinLength, user.email);
      const violations = passwordPolicyViolations({
        password,
        email: user.email,
        minLength: policy.passwordMinLength,
      });
      if (violations.length) {
        throw new BusinessRuleError(
          ErrorCode.PASSWORD_POLICY_VIOLATION,
          violations.join('; '),
          400,
        );
      }
      const now = new Date();
      const expiresAt = new Date(now.getTime() + TEMPORARY_PASSWORD_TTL_HOURS * 3_600_000);
      await tx.user.update({
        where: { id },
        data: {
          passwordHash: await hashPassword(password),
          mustChangePassword: true,
          temporaryPasswordExpiresAt: expiresAt,
          failedLoginCount: 0,
          lockedUntil: null,
          ...(user.status === 'INVITED' ? { status: 'ACTIVE' as const } : {}),
          updatedBy: actor.userId,
        },
      });
      await tx.userInvitation.updateMany({
        where: { userId: id, acceptedAt: null, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.userAuthChallenge.updateMany({
        where: { userId: id, consumedAt: null },
        data: { consumedAt: now },
      });
      await this.revokeSessionsOf(tx, id, 'temporary_password');
      await recordUserAudit(tx, actor.tenantId, {
        action: 'user.temporary_password_set',
        entityType: 'user',
        entityId: id,
        after: {
          expiresAt: expiresAt.toISOString(),
          generated: input.password === undefined,
          activated: user.status === 'INVITED',
        },
      });
      await this.notifications.notify(tx, {
        eventType: 'security.temporary_password',
        recipients: [id],
        values: { expiresAt: { datetime: expiresAt.toISOString() } },
        link: '/app',
        entity: { type: 'user', id },
        dedupKey: `security.temporary_password:${id}:${now.getTime()}`,
      });
      return {
        password: input.password === undefined ? password : null,
        expiresAt: expiresAt.toISOString(),
      };
    });
  }

  async invite(input: InviteUser): Promise<InvitationIssued> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      await this.assertQuota(tx, actor.tenantId);
      const id = uuidv7();
      try {
        await tx.user.create({
          data: {
            id,
            tenantId: actor.tenantId,
            email: input.email,
            displayName: input.displayName,
            locale: input.locale ?? null,
            status: 'INVITED',
            createdBy: actor.userId,
          },
          select: { id: true },
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new ConflictError('A user with this email already exists in this workspace.');
        }
        throw error;
      }
      const issued = await this.issue(tx, actor, {
        id,
        email: input.email,
        locale: input.locale ?? null,
      });
      await recordUserAudit(tx, actor.tenantId, {
        action: 'user.invited',
        entityType: 'user',
        entityId: id,
        after: { email: input.email },
      });
      return issued;
    });
  }

  async reinvite(id: string): Promise<InvitationIssued> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id },
        select: { id: true, email: true, locale: true, status: true },
      });
      if (!user) throw new ResourceNotFoundError();
      if (user.status !== 'INVITED') {
        throw new BusinessRuleError(
          ErrorCode.INVALID_STATE_TRANSITION,
          'Only invited users can receive a new invitation.',
        );
      }
      await tx.userInvitation.updateMany({
        where: { userId: id, purpose: 'ACTIVATION', acceptedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      const issued = await this.issue(tx, actor, user);
      await recordUserAudit(tx, actor.tenantId, {
        action: 'user.invitation_reissued',
        entityType: 'user',
        entityId: id,
      });
      return issued;
    });
  }

  async revokeInvitation(id: string): Promise<void> {
    const actor = currentTenantActor();
    await this.db.run(async (tx) => {
      const user = await tx.user.findUnique({ where: { id }, select: { status: true } });
      if (!user) throw new ResourceNotFoundError();
      if (user.status !== 'INVITED') {
        throw new BusinessRuleError(
          ErrorCode.INVALID_STATE_TRANSITION,
          'This user has no pending invitation.',
        );
      }
      await tx.userInvitation.updateMany({
        where: { userId: id, purpose: 'ACTIVATION', acceptedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await tx.user.update({
        where: { id },
        data: { status: 'DISABLED', updatedBy: actor.userId, version: { increment: 1 } },
      });
      await recordUserAudit(tx, actor.tenantId, {
        action: 'user.invitation_revoked',
        entityType: 'user',
        entityId: id,
      });
    });
  }

  async update(id: string, input: z.infer<typeof updateUserSchema>): Promise<UserDetail> {
    const actor = currentTenantActor();
    if (input.customAttributes && !(await this.builderEnabled())) {
      throw new DomainError(
        ErrorCode.MODULE_DISABLED,
        403,
        'Custom fields are not enabled for your workspace.',
      );
    }
    await this.db.run(async (tx) => {
      const before = await tx.user.findUnique({
        where: { id },
        select: { displayName: true, locale: true, customAttributes: true },
      });
      if (!before) throw new ResourceNotFoundError();
      const customAttributes = input.customAttributes
        ? await this.attributes.validate(
            tx,
            'USER',
            input.customAttributes,
            before.customAttributes,
          )
        : undefined;
      await tx.user.update({
        where: { id },
        data: {
          ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
          ...(input.locale !== undefined ? { locale: input.locale } : {}),
          ...(customAttributes ? { customAttributes } : {}),
          updatedBy: actor.userId,
          version: { increment: 1 },
        },
      });
      await recordUserAudit(tx, actor.tenantId, {
        action: 'user.updated',
        entityType: 'user',
        entityId: id,
        before,
        after: input,
      });
    });
    return this.get(id);
  }

  private revokeSessionsOf(
    tx: TenantTransaction,
    userId: string,
    reason: string,
    keepSessionId?: string,
  ) {
    return tx.userSession.updateMany({
      where: { userId, revokedAt: null, ...(keepSessionId ? { id: { not: keepSessionId } } : {}) },
      data: { revokedAt: new Date(), revokeReason: reason },
    });
  }

  /** Garde commune aux actions sur la sécurité d'un compte tiers */
  private async assertCanActOn(actor: TenantActor, id: string): Promise<void> {
    assertOutranks(actor, await this.capabilities.load(actor.tenantId, id));
  }

  async deactivate(id: string): Promise<UserDetail> {
    const actor = currentTenantActor();
    assertNotSelf(actor, id);
    await this.assertCanActOn(actor, id);
    await this.db.run(async (tx) => {
      const user = await tx.user.findUnique({ where: { id }, select: { status: true } });
      if (!user) throw new ResourceNotFoundError();
      if (user.status === 'DISABLED') {
        throw new BusinessRuleError(
          ErrorCode.INVALID_STATE_TRANSITION,
          'This user is already deactivated.',
        );
      }
      await assertAdminsRemain(tx, { userId: id });
      await tx.user.update({
        where: { id },
        data: { status: 'DISABLED', updatedBy: actor.userId, version: { increment: 1 } },
      });
      await tx.userInvitation.updateMany({
        where: { userId: id, acceptedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      const { count } = await this.revokeSessionsOf(tx, id, 'user_deactivated');
      await recordUserAudit(tx, actor.tenantId, {
        action: 'user.deactivated',
        entityType: 'user',
        entityId: id,
        before: { status: user.status },
        after: { revokedSessions: count },
      });
    });
    this.capabilities.invalidateTenant(actor.tenantId);
    return this.get(id);
  }

  async reactivate(id: string): Promise<UserDetail> {
    const actor = currentTenantActor();
    await this.db.run(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id },
        select: { status: true, passwordHash: true },
      });
      if (!user) throw new ResourceNotFoundError();
      if (user.status !== 'DISABLED') {
        throw new BusinessRuleError(
          ErrorCode.INVALID_STATE_TRANSITION,
          'Only deactivated users can be reactivated.',
        );
      }
      await this.assertQuota(tx, actor.tenantId);
      // Jamais activé : il redevient « invité » (un nouveau lien devra être émis)
      const status = user.passwordHash ? 'ACTIVE' : 'INVITED';
      await tx.user.update({
        where: { id },
        data: {
          status,
          failedLoginCount: 0,
          lockedUntil: null,
          updatedBy: actor.userId,
          version: { increment: 1 },
        },
      });
      await recordUserAudit(tx, actor.tenantId, {
        action: 'user.reactivated',
        entityType: 'user',
        entityId: id,
        after: { status },
      });
    });
    this.capabilities.invalidateTenant(actor.tenantId);
    return this.get(id);
  }

  async unlock(id: string): Promise<UserDetail> {
    const actor = currentTenantActor();
    await this.db.run(async (tx) => {
      const user = await tx.user.findUnique({ where: { id }, select: { lockedUntil: true } });
      if (!user) throw new ResourceNotFoundError();
      await tx.user.update({
        where: { id },
        data: { lockedUntil: null, failedLoginCount: 0, updatedBy: actor.userId },
      });
      await recordUserAudit(tx, actor.tenantId, {
        action: 'user.unlocked',
        entityType: 'user',
        entityId: id,
      });
    });
    return this.get(id);
  }

  /** L'utilisateur devra se réenrôler à sa prochaine connexion (si la politique l'exige) */
  async resetMfa(id: string): Promise<UserDetail> {
    const actor = currentTenantActor();
    assertNotSelf(actor, id);
    await this.assertCanActOn(actor, id);
    await this.db.run(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id },
        select: { mfaEnabledAt: true, mfaSecretEnc: true },
      });
      if (!user) throw new ResourceNotFoundError();
      if (!user.mfaEnabledAt && !user.mfaSecretEnc) {
        throw new BusinessRuleError(
          ErrorCode.INVALID_STATE_TRANSITION,
          'Two-factor authentication is not configured for this user.',
        );
      }
      await tx.user.update({
        where: { id },
        data: {
          mfaSecretEnc: null,
          mfaEnabledAt: null,
          mfaEnabled: false,
          mfaLastUsedStep: null,
          updatedBy: actor.userId,
        },
      });
      await tx.userRecoveryCode.deleteMany({ where: { userId: id } });
      await this.revokeSessionsOf(tx, id, 'mfa_reset');
      await recordUserAudit(tx, actor.tenantId, {
        action: 'user.mfa_reset',
        entityType: 'user',
        entityId: id,
      });
    });
    return this.get(id);
  }

  /** Ferme toutes les sessions de l'utilisateur (la session courante de l'acteur est conservée) */
  async revokeSessions(id: string): Promise<{ revoked: number }> {
    const actor = currentTenantActor();
    await this.assertCanActOn(actor, id);
    return this.db.run(async (tx) => {
      const user = await tx.user.findUnique({ where: { id }, select: { id: true } });
      if (!user) throw new ResourceNotFoundError();
      const { count } = await this.revokeSessionsOf(tx, id, 'admin_revoked', actor.sessionId);
      await recordUserAudit(tx, actor.tenantId, {
        action: 'user.sessions_revoked',
        entityType: 'user',
        entityId: id,
        after: { count },
      });
      return { revoked: count };
    });
  }
}
