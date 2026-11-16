import type { InvitationIssued } from '@ghr/contracts';
import type { Prisma } from '@ghr/database';
import { randomToken, sha256 } from '../../core/security/crypto.js';
import type { NotificationsService } from '../notifications/index.js';

export type InvitationPurpose = 'ACTIVATION' | 'PASSWORD_RESET';

/** Page web qui consomme le lien (le jeton reste dans le fragment) */
const PAGE: Record<InvitationPurpose, string> = {
  ACTIVATION: 'activation',
  PASSWORD_RESET: 'reset-password',
};

/** Validité d'un lien de réinitialisation (plus courte qu'une invitation : compte déjà actif) */
export const PASSWORD_RESET_TTL_HOURS = 24;

/**
 * Émission d'une invitation (partagée par l'espace SuperAdmin et l'administration client).
 *
 * - jeton 256 bits ; seul son SHA-256 est stocké ;
 * - lien d'activation : tenant et jeton dans le FRAGMENT (#), jamais envoyés aux serveurs
 *   ni journalisés (ADR-034) ; le tenant permet de retrouver l'invitation sous RLS ;
 * - événement « User.Invited » pour la notification, SANS le jeton.
 *
 * À appeler dans une transaction au contexte tenant positionné.
 */
export async function issueInvitation(
  tx: Prisma.TransactionClient,
  p: {
    webOrigin: string;
    tenantId: string;
    tenantSlug: string;
    userId: string;
    email: string;
    locale: string;
    ttlHours: number;
    createdBy?: string | null;
    createdByPlatformUserId?: string | null;
    /** Par défaut : activation d'un compte invité */
    purpose?: InvitationPurpose;
    /** Envoi du lien par e-mail au titulaire (ADR-066) */
    notifications: NotificationsService;
  },
): Promise<InvitationIssued> {
  const purpose = p.purpose ?? 'ACTIVATION';
  const token = randomToken();
  const expiresAt = new Date(Date.now() + p.ttlHours * 3_600_000);
  const invitation = await tx.userInvitation.create({
    data: {
      tenantId: p.tenantId,
      userId: p.userId,
      purpose,
      tokenHash: new Uint8Array(sha256(token)),
      expiresAt,
      createdBy: p.createdBy ?? null,
      createdByPlatformUserId: p.createdByPlatformUserId ?? null,
    },
    select: { id: true },
  });
  await tx.outboxEvent.createMany({
    data: [
      {
        tenantId: p.tenantId,
        aggregateType: 'user',
        aggregateId: p.userId,
        eventType: purpose === 'ACTIVATION' ? 'User.Invited' : 'User.PasswordResetIssued',
        payload: { userId: p.userId, email: p.email, expiresAt: expiresAt.toISOString() },
      },
    ],
  });
  const fragment = new URLSearchParams({ tenant: p.tenantSlug, token }).toString();
  const url = `${p.webOrigin}/${p.locale}/${PAGE[purpose]}#${fragment}`;
  // Par e-mail quand l'envoi est configuré : le lien n'est alors JAMAIS remis à l'administrateur
  const delivery = await p.notifications.deliverLink(tx, {
    tenantId: p.tenantId,
    userId: p.userId,
    eventType: purpose === 'ACTIVATION' ? 'security.invitation' : 'security.password_reset',
    url,
    expiresAt,
    dedupKey: `invitation:${invitation.id}`,
  });
  return {
    userId: p.userId,
    email: p.email,
    delivery,
    invitationUrl: delivery === 'MANUAL' ? url : null,
    expiresAt: expiresAt.toISOString(),
  };
}

/** État lisible d'une invitation */
export function invitationState(
  inv: { expiresAt: Date; acceptedAt: Date | null; revokedAt: Date | null } | undefined,
  now = new Date(),
): 'PENDING' | 'EXPIRED' | 'ACCEPTED' | 'REVOKED' | 'NONE' {
  if (!inv) return 'NONE';
  if (inv.acceptedAt) return 'ACCEPTED';
  if (inv.revokedAt) return 'REVOKED';
  return inv.expiresAt <= now ? 'EXPIRED' : 'PENDING';
}
