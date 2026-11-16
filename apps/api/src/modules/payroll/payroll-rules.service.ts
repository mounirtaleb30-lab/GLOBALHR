import {
  type CreatePayrollRuleSetInput,
  ErrorCode,
  PAYROLL_RULES_FILE_FORMAT,
  type PayrollRulesFile,
  type PayrollContent,
  type PayrollIssue,
  type PayrollPackInfo,
  type PayrollRuleSet,
  type PayrollVersionDetail,
  type PayrollVersionSummary,
  type createPayrollDraftSchema,
  type installPayrollPackSchema,
  payrollContentSchema,
  type updatePayrollDraftSchema,
  type validatePayrollVersionSchema,
} from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import { PAYROLL_PACKS } from '@ghr/payroll-engine';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import {
  BusinessRuleError,
  ConflictError,
  DomainError,
  ForbiddenError,
  ResourceNotFoundError,
  ValidationFailedError,
} from '../../core/errors/domain-error.js';
import { allowedCountries, countryAllowed } from './payroll-access.js';
import { contentIssues, emptyContent, packContent } from './payroll-definition.js';

type VersionRow = Prisma.PayrollRuleSetVersionGetPayload<object>;

const READ = 'payroll.rules:read';
const MANAGE = 'payroll.rules:manage';
const VALIDATE = 'payroll.rules:validate';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const json = (content: PayrollContent) => content as unknown as Prisma.InputJsonValue;
/** Contenu stocké : relu par le schéma (rejette toute altération hors application) */
export const storedContent = (value: Prisma.JsonValue): PayrollContent =>
  payrollContentSchema.parse(value);

export const definitionInvalid = (issues: PayrollIssue[]) =>
  new DomainError(
    ErrorCode.PAYROLL_DEFINITION_INVALID,
    422,
    'The payroll rules contain errors.',
    issues.map((i) => ({ path: i.path, code: i.code, message: i.message })),
  );

const stale = () =>
  new ConflictError('This version was changed by someone else: reload it before saving.');

/**
 * Règles de paie (ADR-062) : installation d'un pack pays, brouillon unique par jeu de règles,
 * publication (contrôle complet par le moteur) en version IMMUABLE, validation par un expert
 * DIFFÉRENT du publieur et du dernier auteur (séparation des tâches, aussi garantie en base).
 */
@Injectable()
export class PayrollRulesService {
  constructor(private readonly db: TenantDatabase) {}

  private audit(tx: TenantTransaction, action: string, entityId: string, after: unknown) {
    return recordUserAudit(tx, currentTenantActor().tenantId, {
      module: 'payroll',
      action,
      entityType: 'payroll_rule_set_version',
      entityId,
      after,
    });
  }

  private async summaries(
    tx: TenantTransaction,
    rows: readonly VersionRow[],
  ): Promise<PayrollVersionSummary[]> {
    const ids = [
      ...new Set(
        rows.flatMap((r) => [r.publishedBy, r.validatedBy, r.contentUpdatedBy]).filter(Boolean),
      ),
    ] as string[];
    const users = ids.length
      ? await tx.user.findMany({
          where: { id: { in: ids } },
          select: { id: true, displayName: true },
        })
      : [];
    const names = new Map(users.map((u) => [u.id, u.displayName]));
    const ref = (id: string | null) => (id ? { id, displayName: names.get(id) ?? '—' } : null);
    return rows.map((r) => ({
      id: r.id,
      ruleSetId: r.ruleSetId,
      versionNumber: r.versionNumber,
      status: r.status,
      validationStatus: r.validationStatus,
      effectiveFrom: iso(r.effectiveFrom),
      source: r.source,
      notes: r.notes,
      publishedAt: r.publishedAt?.toISOString() ?? null,
      publishedBy: ref(r.publishedBy),
      validatedAt: r.validatedAt?.toISOString() ?? null,
      validatedBy: ref(r.validatedBy),
      validationComment: r.validationComment,
      contentUpdatedBy: ref(r.contentUpdatedBy),
      updatedAt: r.updatedAt.toISOString(),
      version: r.version,
    }));
  }

  private async detailOf(tx: TenantTransaction, row: VersionRow): Promise<PayrollVersionDetail> {
    const [summary] = await this.summaries(tx, [row]);
    const content = storedContent(row.content);
    return {
      ...(summary as PayrollVersionSummary),
      content,
      issues: contentIssues(content),
    };
  }

  /**
   * Version d'un jeu de règles dont le PAYS est couvert par le périmètre de la permission ;
   * hors périmètre de lecture : « introuvable » ; lisible mais pas modifiable : refus explicite.
   */
  private async loadVersion(
    tx: TenantTransaction,
    id: string,
    permission: string = READ,
  ): Promise<VersionRow> {
    const row = await tx.payrollRuleSetVersion.findUnique({
      where: { id },
      include: { ruleSet: { select: { countryCode: true } } },
    });
    if (!row) throw new ResourceNotFoundError();
    const country = row.ruleSet.countryCode;
    if (!(await countryAllowed(tx, permission, country))) {
      if (permission !== READ && (await countryAllowed(tx, READ, country))) {
        throw new ForbiddenError('Your scope does not cover the payroll rules of this country.');
      }
      throw new ResourceNotFoundError();
    }
    const { ruleSet: _ruleSet, ...version } = row;
    return version;
  }

  // -------------------------------------------------------------------------
  // Lecture
  // -------------------------------------------------------------------------
  async packs(): Promise<PayrollPackInfo[]> {
    const { installed, manageable } = await this.db.run(async (tx) => ({
      installed: await tx.payrollRuleSet.findMany({
        select: { countryCode: true, versions: { select: { source: true } } },
      }),
      manageable: await allowedCountries(tx, MANAGE),
    }));
    const byCountry = new Map(
      installed.map((r) => [r.countryCode, r.versions.map((v) => v.source)]),
    );
    const covers = (country: string) => manageable === 'ALL' || manageable.has(country);
    return Object.values(PAYROLL_PACKS).map((pack) => ({
      canInstall: !byCountry.has(pack.country) && covers(pack.country),
      code: pack.code,
      version: pack.version,
      country: pack.country,
      currency: pack.currency,
      label: pack.label,
      effectiveFrom: pack.effectiveFrom,
      legalReference: pack.legalReference,
      installed: byCountry.has(pack.country),
      updateAvailable:
        byCountry.has(pack.country) &&
        !(byCountry.get(pack.country) ?? []).includes(`${pack.code}@${pack.version}`),
    }));
  }

  async ruleSets(): Promise<PayrollRuleSet[]> {
    return this.db.run(async (tx) => {
      const sets = await tx.payrollRuleSet.findMany({
        orderBy: { code: 'asc' },
        include: { versions: { orderBy: { versionNumber: 'desc' } } },
      });
      const [readable, manageable, validable] = await Promise.all([
        allowedCountries(tx, READ),
        allowedCountries(tx, MANAGE),
        allowedCountries(tx, VALIDATE),
      ]);
      const covers = (allowed: 'ALL' | Set<string>, country: string) =>
        allowed === 'ALL' || allowed.has(country);
      const out: PayrollRuleSet[] = [];
      for (const set of sets) {
        // Seulement les pays du périmètre de lecture
        if (!covers(readable, set.countryCode)) continue;
        out.push({
          id: set.id,
          code: set.code,
          labels: set.labels as PayrollRuleSet['labels'],
          countryCode: set.countryCode,
          currency: set.currency,
          sourcePack: set.sourcePack,
          canManage: covers(manageable, set.countryCode),
          canValidate: covers(validable, set.countryCode),
          versions: await this.summaries(tx, set.versions),
        });
      }
      return out;
    });
  }

  async version(id: string): Promise<PayrollVersionDetail> {
    return this.db.run(async (tx) => this.detailOf(tx, await this.loadVersion(tx, id)));
  }

  // -------------------------------------------------------------------------
  // Installation d'un pack, brouillons
  // -------------------------------------------------------------------------
  async installPack(
    input: z.infer<typeof installPayrollPackSchema>,
  ): Promise<PayrollVersionDetail> {
    const pack = PAYROLL_PACKS[input.packCode];
    if (!pack) throw new ResourceNotFoundError('Unknown payroll pack.');
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      if (!(await countryAllowed(tx, MANAGE, pack.country))) {
        throw new ForbiddenError('Your scope does not cover the payroll rules of this country.');
      }
      try {
        const set = await tx.payrollRuleSet.create({
          data: {
            tenantId: actor.tenantId,
            code: pack.code,
            labels: pack.label,
            countryCode: pack.country,
            currency: pack.currency,
            sourcePack: `${pack.code}@${pack.version}`,
            createdBy: actor.userId,
          },
        });
        const row = await tx.payrollRuleSetVersion.create({
          data: {
            tenantId: actor.tenantId,
            ruleSetId: set.id,
            versionNumber: 1,
            effectiveFrom: day(input.effectiveFrom ?? pack.effectiveFrom),
            content: json(packContent(pack)),
            source: `${pack.code}@${pack.version}`,
            notes: null,
            contentUpdatedBy: null,
            createdBy: actor.userId,
          },
        });
        await this.audit(tx, 'payroll.pack_installed', row.id, {
          pack: `${pack.code}@${pack.version}`,
          ruleSetId: set.id,
        });
        return this.detailOf(tx, row);
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new ConflictError('Payroll rules are already installed for this country.');
        }
        throw error;
      }
    });
  }

  async createDraft(
    ruleSetId: string,
    input: z.infer<typeof createPayrollDraftSchema>,
  ): Promise<PayrollVersionDetail> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const set = await tx.payrollRuleSet.findUnique({ where: { id: ruleSetId } });
      if (!set || !(await countryAllowed(tx, READ, set.countryCode))) {
        throw new ResourceNotFoundError();
      }
      if (!(await countryAllowed(tx, MANAGE, set.countryCode))) {
        throw new ForbiddenError('Your scope does not cover the payroll rules of this country.');
      }
      if (input.fromPack) return this.draftFromPack(tx, set, input.effectiveFrom);
      const from = input.fromVersionId
        ? await tx.payrollRuleSetVersion.findFirst({
            where: { id: input.fromVersionId, ruleSetId },
          })
        : await tx.payrollRuleSetVersion.findFirst({
            where: { ruleSetId, status: 'PUBLISHED' },
            orderBy: [{ effectiveFrom: 'desc' }, { versionNumber: 'desc' }],
          });
      if (!from) throw new ResourceNotFoundError('No version to copy.');
      const last = await tx.payrollRuleSetVersion.aggregate({
        where: { ruleSetId },
        _max: { versionNumber: true },
      });
      try {
        const row = await tx.payrollRuleSetVersion.create({
          data: {
            tenantId: actor.tenantId,
            ruleSetId,
            versionNumber: (last._max.versionNumber ?? 0) + 1,
            effectiveFrom: day(input.effectiveFrom),
            content: json(storedContent(from.content)),
            source: `v${from.versionNumber}`,
            createdBy: actor.userId,
          },
        });
        await this.audit(tx, 'payroll.draft_created', row.id, {
          from: from.id,
          effectiveFrom: input.effectiveFrom,
        });
        return this.detailOf(tx, row);
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new ConflictError('A draft already exists for these payroll rules.');
        }
        throw error;
      }
    });
  }

  /** Brouillon reprenant la DERNIÈRE version du pack pays (mise à jour du pack, à valider) */
  private async draftFromPack(
    tx: TenantTransaction,
    set: { id: string; countryCode: string },
    effectiveFrom: string,
  ): Promise<PayrollVersionDetail> {
    const actor = currentTenantActor();
    const pack = Object.values(PAYROLL_PACKS).find((p) => p.country === set.countryCode);
    if (!pack) throw new ResourceNotFoundError('No payroll pack for this country.');
    const last = await tx.payrollRuleSetVersion.aggregate({
      where: { ruleSetId: set.id },
      _max: { versionNumber: true },
    });
    try {
      const row = await tx.payrollRuleSetVersion.create({
        data: {
          tenantId: actor.tenantId,
          ruleSetId: set.id,
          versionNumber: (last._max.versionNumber ?? 0) + 1,
          effectiveFrom: day(effectiveFrom),
          content: json(packContent(pack)),
          source: `${pack.code}@${pack.version}`,
          createdBy: actor.userId,
        },
      });
      await this.audit(tx, 'payroll.draft_created', row.id, {
        pack: `${pack.code}@${pack.version}`,
        effectiveFrom,
      });
      return this.detailOf(tx, row);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictError('A draft already exists for these payroll rules.');
      }
      throw error;
    }
  }

  /**
   * Jeu de règles construit par le client pour un pays (sans pack) : socle vide, copie d'une
   * version lisible (autre pays…) ou fichier importé. Premier brouillon « à valider ».
   */
  async createRuleSet(input: CreatePayrollRuleSetInput): Promise<PayrollVersionDetail> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const country = await tx.country.findUnique({ where: { code: input.countryCode } });
      if (!country?.isActive) {
        throw new ValidationFailedError([
          { path: 'countryCode', code: 'unknown_country', message: 'Unknown country.' },
        ]);
      }
      if (!(await countryAllowed(tx, MANAGE, country.code))) {
        throw new ForbiddenError('Your scope does not cover the payroll rules of this country.');
      }
      const currency = input.currency ?? country.defaultCurrency;
      if (!(await tx.currency.findUnique({ where: { code: currency } }))?.isActive) {
        throw new ValidationFailedError([
          { path: 'currency', code: 'unknown_currency', message: 'Unknown currency.' },
        ]);
      }
      let content: PayrollContent;
      let source: string;
      switch (input.start.type) {
        case 'EMPTY':
          content = emptyContent();
          source = 'empty';
          break;
        case 'COPY': {
          const from = await this.loadVersion(tx, input.start.versionId, READ);
          const fromSet = await tx.payrollRuleSet.findUniqueOrThrow({
            where: { id: from.ruleSetId },
          });
          content = storedContent(from.content);
          source = `copy:${fromSet.countryCode} v${from.versionNumber}`;
          break;
        }
        case 'IMPORT':
          content = input.start.content;
          source = 'import';
          break;
      }
      try {
        const set = await tx.payrollRuleSet.create({
          data: {
            tenantId: actor.tenantId,
            code: country.code,
            labels: input.labels,
            countryCode: country.code,
            currency,
            sourcePack: null,
            createdBy: actor.userId,
          },
        });
        const row = await tx.payrollRuleSetVersion.create({
          data: {
            tenantId: actor.tenantId,
            ruleSetId: set.id,
            versionNumber: 1,
            effectiveFrom: day(input.effectiveFrom),
            content: json(content),
            source,
            contentUpdatedBy: actor.userId,
            createdBy: actor.userId,
          },
        });
        await this.audit(tx, 'payroll.rule_set_created', row.id, {
          countryCode: country.code,
          currency,
          source,
        });
        return this.detailOf(tx, row);
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new ConflictError('Payroll rules already exist for this country.');
        }
        throw error;
      }
    });
  }

  /** Fichier d'échange d'une version (réutilisation dans un autre espace, revue par l'expert) */
  async exportVersion(id: string): Promise<PayrollRulesFile> {
    return this.db.run(async (tx) => {
      const row = await this.loadVersion(tx, id, READ);
      const set = await tx.payrollRuleSet.findUniqueOrThrow({ where: { id: row.ruleSetId } });
      return {
        format: PAYROLL_RULES_FILE_FORMAT,
        formatVersion: 1,
        countryCode: set.countryCode,
        currency: set.currency,
        labels: set.labels as PayrollRulesFile['labels'],
        source: `${set.code} v${row.versionNumber} (${row.status}, ${row.validationStatus})`,
        exportedAt: new Date().toISOString(),
        content: storedContent(row.content),
      };
    });
  }

  async updateDraft(
    id: string,
    input: z.infer<typeof updatePayrollDraftSchema>,
  ): Promise<PayrollVersionDetail> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const row = await this.loadVersion(tx, id, MANAGE);
      if (row.status !== 'DRAFT') {
        throw new BusinessRuleError(
          ErrorCode.INVALID_STATE_TRANSITION,
          'Only a draft can be modified.',
        );
      }
      const contentChanged =
        JSON.stringify(storedContent(row.content)) !== JSON.stringify(input.content);
      const updated = await tx.payrollRuleSetVersion.updateMany({
        where: { id, version: input.version, status: 'DRAFT' },
        data: {
          content: json(input.content),
          effectiveFrom: day(input.effectiveFrom),
          ...(input.notes === undefined ? {} : { notes: input.notes }),
          ...(contentChanged ? { contentUpdatedBy: actor.userId } : {}),
          updatedBy: actor.userId,
          version: { increment: 1 },
        },
      });
      if (!updated.count) throw stale();
      await this.audit(tx, 'payroll.draft_updated', id, {
        effectiveFrom: input.effectiveFrom,
        contentChanged,
      });
      return this.detailOf(tx, await this.loadVersion(tx, id, MANAGE));
    });
  }

  async deleteDraft(id: string): Promise<void> {
    await this.db.run(async (tx) => {
      const row = await this.loadVersion(tx, id, MANAGE);
      if (row.status !== 'DRAFT') {
        throw new BusinessRuleError(
          ErrorCode.INVALID_STATE_TRANSITION,
          'A published version cannot be deleted.',
        );
      }
      // Un jeu de règles garde au moins une version (premier brouillon d'un pack inclus)
      const others = await tx.payrollRuleSetVersion.count({
        where: { ruleSetId: row.ruleSetId, id: { not: id } },
      });
      if (!others) {
        throw new BusinessRuleError(
          ErrorCode.INVALID_STATE_TRANSITION,
          'The only version of a rule set cannot be deleted.',
        );
      }
      await tx.payrollRuleSetVersion.delete({ where: { id } });
      await this.audit(tx, 'payroll.draft_deleted', id, { versionNumber: row.versionNumber });
    });
  }

  // -------------------------------------------------------------------------
  // Publication, validation
  // -------------------------------------------------------------------------
  async publish(id: string, expectedVersion: number): Promise<PayrollVersionDetail> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const row = await this.loadVersion(tx, id, MANAGE);
      if (row.version !== expectedVersion) throw stale();
      if (row.status !== 'DRAFT') {
        throw new BusinessRuleError(ErrorCode.INVALID_STATE_TRANSITION, 'Already published.');
      }
      const issues = contentIssues(storedContent(row.content));
      if (issues.length) throw definitionInvalid(issues);
      // Une version publiée à la même date d'effet est REMPLACÉE (retirée, conservée)
      const replaced = await tx.payrollRuleSetVersion.updateMany({
        where: { ruleSetId: row.ruleSetId, status: 'PUBLISHED', effectiveFrom: row.effectiveFrom },
        data: { status: 'RETIRED', updatedBy: actor.userId, version: { increment: 1 } },
      });
      const updated = await tx.payrollRuleSetVersion.updateMany({
        where: { id, version: expectedVersion, status: 'DRAFT' },
        data: {
          status: 'PUBLISHED',
          validationStatus: 'TO_VALIDATE',
          publishedAt: new Date(),
          publishedBy: actor.userId,
          updatedBy: actor.userId,
          version: { increment: 1 },
        },
      });
      if (!updated.count) throw stale();
      await this.audit(tx, 'payroll.version_published', id, {
        effectiveFrom: iso(row.effectiveFrom),
        replaced: replaced.count,
      });
      return this.detailOf(tx, await this.loadVersion(tx, id, MANAGE));
    });
  }

  async validate(
    id: string,
    input: z.infer<typeof validatePayrollVersionSchema>,
  ): Promise<PayrollVersionDetail> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const row = await this.loadVersion(tx, id, VALIDATE);
      if (row.version !== input.version) throw stale();
      if (row.status !== 'PUBLISHED' || row.validationStatus !== 'TO_VALIDATE') {
        throw new BusinessRuleError(
          ErrorCode.INVALID_STATE_TRANSITION,
          'Only a published version awaiting validation can be validated.',
        );
      }
      if (actor.userId === row.publishedBy || actor.userId === row.contentUpdatedBy) {
        throw new DomainError(
          ErrorCode.SOD_VIOLATION,
          403,
          'The payroll expert cannot validate rules they published or edited.',
        );
      }
      await tx.payrollRuleSetVersion.update({
        where: { id },
        data: {
          validationStatus: 'VALIDATED',
          validatedAt: new Date(),
          validatedBy: actor.userId,
          validationComment: input.comment,
          updatedBy: actor.userId,
          version: { increment: 1 },
        },
      });
      await this.audit(tx, 'payroll.version_validated', id, { comment: input.comment });
      return this.detailOf(tx, await this.loadVersion(tx, id, VALIDATE));
    });
  }
}
