export * from './generated/prisma/client.js';
export { createPrismaClient, type DatabaseClientOptions } from './client.js';
export {
  AUDIT_HASH_VERSION,
  SEAL_DELAY_MS,
  auditRowHash,
  canonicalJson,
  normalizeIp,
  sealHash,
  sealTenantAudit,
  toAuditJson,
  verifyTenantAudit,
  type AuditRowContent,
  type IntegrityIssue,
  type IntegrityReport,
} from './audit-integrity.js';
export {
  MIGRATIONS_DIR,
  compareMigrations,
  listExpectedMigrations,
  type MigrationStatus,
  type SchemaVersion,
} from './migrations.js';
export { lockOrgStructure, refreshOrgClosure, refreshOrgClosureIfStale } from './org-structure.js';
export { disableLeaversAccess, disableLeaversAccessTx } from './leavers.js';
export {
  runInTenantContext,
  setTenantContext,
  InvalidTenantContextError,
  type TenantContext,
  type TenantTransaction,
  type TenantTransactionOptions,
} from './tenant-context.js';
