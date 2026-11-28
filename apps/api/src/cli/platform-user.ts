/**
 * Gestion des comptes SuperAdmin en ligne de commande (accès serveur requis).
 *
 *   Créer      : pnpm --filter @ghr/api platform:user -- create --email a@b.ma --name "Nom" [--role SUPPORT]
 *   Réinitialiser le mot de passe (déverrouille le compte) :
 *                pnpm --filter @ghr/api platform:user -- reset-password --email a@b.ma
 *   Réinitialiser la MFA (perte du téléphone ET des codes de secours) :
 *                pnpm --filter @ghr/api platform:user -- reset-mfa --email a@b.ma
 *
 * Le mot de passe temporaire est affiché UNE SEULE FOIS ; il doit être changé à la
 * première connexion, et l'enrôlement MFA est obligatoire. Chaque action est journalisée.
 */
import { randomInt } from 'node:crypto';
import { parseArgs } from 'node:util';
import { createPrismaClient } from '@ghr/database';
import { loadWorkspaceEnv } from '@ghr/server-kit';
import { v7 as uuidv7 } from 'uuid';
import { canonicalJson } from '../modules/platform/shared/platform-audit.service.js';
import { sha256 } from '../core/security/crypto.js';
import { hashPassword } from '../core/security/password.js';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789-_!@#%';
const temporaryPassword = () =>
  Array.from({ length: 24 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');

async function main(): Promise<void> {
  // pnpm transmet le « -- » de « pnpm … platform:user -- create … » : il ne doit pas clore les options
  const args = process.argv.slice(2);
  if (args[0] === '--') args.shift();
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      email: { type: 'string' },
      name: { type: 'string' },
      role: { type: 'string', default: 'SUPERADMIN' },
    },
  });
  const command = positionals[0];
  const email = values.email?.trim().toLowerCase();
  if (!command || !['create', 'reset-password', 'reset-mfa'].includes(command) || !email) {
    throw new Error(
      'Usage: platform-user <create|reset-password|reset-mfa> --email <email> [--name <name>] [--role SUPERADMIN|SUPPORT]',
    );
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Invalid email');

  loadWorkspaceEnv(import.meta.dirname);
  const url = process.env['PLATFORM_DATABASE_URL'];
  if (!url) throw new Error('PLATFORM_DATABASE_URL is not defined');
  const prisma = createPrismaClient({ connectionString: url, applicationName: 'ghr-cli' });

  const audit = async (action: string, entityId: string) => {
    const row = {
      id: uuidv7(),
      occurredAt: new Date(),
      actorUserId: null,
      actorEmail: `cli:${process.env['USERNAME'] ?? process.env['USER'] ?? 'unknown'}`,
      ip: null,
      requestId: null,
      action,
      entityType: 'platform_user',
      entityId,
      tenantId: null,
      outcome: 'SUCCESS' as const,
      beforeData: undefined,
      afterData: { email },
    };
    await prisma.platformAuditLog.createMany({
      data: [{ ...row, rowHash: new Uint8Array(sha256(canonicalJson(row))) }],
    });
  };

  try {
    const password = temporaryPassword();
    if (command === 'create') {
      if (!values.name?.trim()) throw new Error('--name is required');
      if (values.role !== 'SUPERADMIN' && values.role !== 'SUPPORT')
        throw new Error('--role must be SUPERADMIN or SUPPORT');
      const existing = await prisma.platformUser.findUnique({
        where: { email },
        select: { id: true },
      });
      if (existing)
        throw new Error('An account with this email already exists (use reset-password)');
      const user = await prisma.platformUser.create({
        data: {
          email,
          displayName: values.name.trim(),
          role: values.role,
          passwordHash: await hashPassword(password),
          mustChangePassword: true,
        },
      });
      await audit('platform.user.create', user.id);
      console.log(`Compte ${values.role} créé : ${email}`);
    } else {
      const user = await prisma.platformUser.findUnique({ where: { email }, select: { id: true } });
      if (!user) throw new Error('Unknown account');
      if (command === 'reset-password') {
        await prisma.platformUser.update({
          where: { id: user.id },
          data: {
            passwordHash: await hashPassword(password),
            mustChangePassword: true,
            failedLoginCount: 0,
            lockedUntil: null,
          },
        });
      } else {
        await prisma.platformUser.update({
          where: { id: user.id },
          data: { mfaSecretEnc: null, mfaEnabledAt: null, mfaLastUsedStep: null },
        });
        await prisma.platformRecoveryCode.deleteMany({ where: { userId: user.id } });
      }
      await prisma.platformSession.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date(), revokeReason: command },
      });
      await audit(`platform.user.${command.replace('-', '_')}`, user.id);
      console.log(
        command === 'reset-mfa'
          ? `MFA réinitialisée pour ${email} : nouvel enrôlement à la prochaine connexion.`
          : `Mot de passe réinitialisé pour ${email}.`,
      );
      if (command === 'reset-mfa') return;
    }
    console.log('');
    console.log(`  Mot de passe temporaire (affiché une seule fois) : ${password}`);
    console.log('  → À changer à la première connexion ; l’enrôlement MFA (TOTP) est obligatoire.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(`✖ ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
