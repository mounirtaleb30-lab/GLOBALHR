import { createPrismaClient, runInTenantContext } from '@ghr/database';
import { SecretBox } from './crypto.js';
import { TenantDataCipher } from './tenant-data-cipher.js';

export interface RotationCounts {
  dataKeys: number;
  tenantTotp: number;
  emails: number;
  connectors: number;
  platformTotp: number;
}

/**
 * Rechiffrement après changement de la clé maître (ADR-080) : chaque valeur encore scellée
 * par une clé PRÉCÉDENTE l'est désormais par la clé courante. Idempotent et reprenable ;
 * `check` : compte sans rien modifier.
 */
export async function rotateMasterKey(options: {
  ownerUrl: string;
  platformUrl: string;
  current: Buffer;
  previous: Buffer[];
  check: boolean;
}): Promise<RotationCounts> {
  const { current, previous, check, ownerUrl, platformUrl } = options;
  const box = new SecretBox(current, previous);
  const cipher = new TenantDataCipher(current, previous);

  const owner = createPrismaClient({ connectionString: ownerUrl, applicationName: 'ghr-rotate' });
  const platform = createPrismaClient({
    connectionString: platformUrl,
    applicationName: 'ghr-rotate',
  });
  const counts: RotationCounts = {
    dataKeys: 0,
    tenantTotp: 0,
    emails: 0,
    connectors: 0,
    platformTotp: 0,
  };
  /** Valeur SecretBox à rechiffrer ? (null : déjà sous la clé courante) */
  const reseal = (payload: string, context: string) =>
    box.isCurrent(payload, context) ? null : box.encrypt(box.decrypt(payload, context), context);
  try {
    const tenants = await platform.tenant.findMany({ select: { id: true } });
    for (const { id: tenantId } of tenants) {
      await runInTenantContext(owner, { tenantId }, async (tx) => {
        const keys = await tx.$queryRaw<{ version: number; wrapped_key: string }[]>`
          SELECT version, wrapped_key FROM tenant_data_keys WHERE tenant_id = ${tenantId}::uuid`;
        for (const k of keys) {
          const next = cipher.rewrap(tenantId, k.version, k.wrapped_key);
          if (next === null) continue;
          counts.dataKeys++;
          if (!check) {
            await tx.$executeRaw`UPDATE tenant_data_keys SET wrapped_key = ${next}
              WHERE tenant_id = ${tenantId}::uuid AND version = ${k.version}`;
          }
        }
        const users = await tx.$queryRaw<{ id: string; mfa_secret_enc: string }[]>`
          SELECT id, mfa_secret_enc FROM users WHERE mfa_secret_enc IS NOT NULL`;
        for (const u of users) {
          const next = reseal(u.mfa_secret_enc, `user:${tenantId}:${u.id}:totp`);
          if (next === null) continue;
          counts.tenantTotp++;
          if (!check) {
            await tx.$executeRaw`UPDATE users SET mfa_secret_enc = ${next} WHERE id = ${u.id}::uuid`;
          }
        }
        const mails = await tx.$queryRaw<{ id: string; content_enc: string }[]>`
          SELECT id, content_enc FROM email_messages WHERE content_enc IS NOT NULL`;
        for (const m of mails) {
          const next = reseal(m.content_enc, `email:${tenantId}:${m.id}`);
          if (next === null) continue;
          counts.emails++;
          if (!check) {
            await tx.$executeRaw`UPDATE email_messages SET content_enc = ${next} WHERE id = ${m.id}::uuid`;
          }
        }
        const connectors = await tx.$queryRaw<{ id: string; secret_enc: string }[]>`
          SELECT id, secret_enc FROM time_connectors WHERE secret_enc IS NOT NULL`;
        for (const c of connectors) {
          const next = reseal(c.secret_enc, `time-connector:${tenantId}:${c.id}`);
          if (next === null) continue;
          counts.connectors++;
          if (!check) {
            await tx.$executeRaw`UPDATE time_connectors SET secret_enc = ${next} WHERE id = ${c.id}::uuid`;
          }
        }
      });
    }
    const admins = await platform.platformUser.findMany({
      where: { mfaSecretEnc: { not: null } },
      select: { id: true, mfaSecretEnc: true },
    });
    for (const a of admins) {
      const next = reseal(a.mfaSecretEnc!, `platform-user:${a.id}:totp`);
      if (next === null) continue;
      counts.platformTotp++;
      if (!check) {
        await platform.platformUser.update({ where: { id: a.id }, data: { mfaSecretEnc: next } });
      }
    }
  } finally {
    await Promise.all([owner.$disconnect(), platform.$disconnect()]);
  }
  return counts;
}
