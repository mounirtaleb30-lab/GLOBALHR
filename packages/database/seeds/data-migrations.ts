/**
 * Reprises de données PONCTUELLES (exécutées une seule fois par base, à la suite des migrations,
 * par `pnpm db:seed` et `pnpm db:sync`) : elles appliquent une nouvelle règle aux données déjà
 * présentes, avec le même code que l'application et un audit SYSTEM. Une reprise exécutée est
 * enregistrée dans `platform.data_migrations` et n'est jamais rejouée — une décision prise
 * ensuite par un administrateur (ex. retrait d'un rôle) est donc respectée.
 */
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { grantSelfServiceTx } from '../src/self-service.js';
import { recordSystemAuditTx } from '../src/system-audit.js';
import { runInTenantContext } from '../src/tenant-context.js';

interface DataMigration {
  name: string;
  run: (prisma: PrismaClient) => Promise<number>;
}

/** ADR-060 : libre-service des comptes DÉJÀ reliés à leur dossier collaborateur */
async function employeeSelfService(prisma: PrismaClient): Promise<number> {
  const tenants = await prisma.tenant.findMany({ select: { id: true } });
  let granted = 0;
  for (const { id: tenantId } of tenants) {
    granted += await runInTenantContext(
      prisma,
      { tenantId },
      async (tx) => {
        const linked = await tx.employee.findMany({
          where: { userId: { not: null } },
          select: { id: true, userId: true },
        });
        let count = 0;
        for (const { id: employeeId, userId } of linked) {
          const result = await grantSelfServiceTx(tx, tenantId, userId!, null);
          if (!result) continue;
          count++;
          await recordSystemAuditTx(tx, tenantId, {
            module: 'iam',
            action: 'assignment.created',
            entityType: 'user',
            entityId: userId!,
            after: {
              assignmentId: result.assignmentId,
              role: 'EMPLOYEE',
              scopes: [{ type: 'SELF' }],
              automatic: true,
              reason: 'employee_record_linked',
              employeeId,
            },
          });
        }
        return count;
      },
      { timeoutMs: 60_000 },
    );
  }
  return granted;
}

const DATA_MIGRATIONS: DataMigration[] = [
  { name: '20261108_employee_self_service', run: employeeSelfService },
];

/** Exécute les reprises non encore appliquées ; renvoie leurs noms */
export async function runDataMigrations(
  prisma: PrismaClient,
): Promise<{ name: string; changed: number }[]> {
  const done = new Set(
    (await prisma.dataMigration.findMany({ select: { name: true } })).map((m) => m.name),
  );
  const applied: { name: string; changed: number }[] = [];
  for (const migration of DATA_MIGRATIONS) {
    if (done.has(migration.name)) continue;
    const changed = await migration.run(prisma);
    // Enregistrée après succès ; une exécution concurrente reste sans effet (règle idempotente)
    await prisma.dataMigration.createMany({
      data: [{ name: migration.name }],
      skipDuplicates: true,
    });
    applied.push({ name: migration.name, changed });
  }
  return applied;
}
