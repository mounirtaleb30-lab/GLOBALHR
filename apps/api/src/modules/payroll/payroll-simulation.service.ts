import {
  ErrorCode,
  type PayrollSimulationResult,
  type payrollSimulationSchema,
} from '@ghr/contracts';
import { PayrollCalculationError, calculatePayroll } from '@ghr/payroll-engine';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import {
  DomainError,
  ResourceNotFoundError,
  ValidationFailedError,
} from '../../core/errors/domain-error.js';
import { accessibleAmong } from '../employee/index.js';
import { PayProfilesService } from './pay-profiles.service.js';
import { PreparedPayrollCache, contentIssues, monthBounds } from './payroll-definition.js';
import { declaredHostInputs, declaredRecurringInputs, hostInputs } from './payroll-inputs.js';
import { PayItemsService } from './pay-items.service.js';
import { countryAllowed } from './payroll-access.js';
import { definitionInvalid, storedContent } from './payroll-rules.service.js';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const RESTRICTED = 'employee.record:read_restricted' as const;
const SIMULATE = 'payroll.simulation:run' as const;

const calculationFailed = (code: string, path: string, message: string) =>
  new DomainError(ErrorCode.PAYROLL_CALCULATION_FAILED, 422, message, [{ path, code, message }]);

/**
 * Simulation d'un bulletin (ADR-062) : une version (brouillon ou publiée), un mois, et soit un
 * contrat — dont le dossier fournit les entrées EMPLOYEE (salaire C3 : lecture journalisée) —
 * soit des entrées toutes saisies. Rien n'est enregistré : c'est un calcul « à blanc ».
 */
@Injectable()
export class PayrollSimulationService {
  private readonly cache = new PreparedPayrollCache();

  constructor(
    private readonly db: TenantDatabase,
    private readonly profiles: PayProfilesService,
    private readonly items: PayItemsService,
  ) {}

  async simulate(input: z.infer<typeof payrollSimulationSchema>): Promise<PayrollSimulationResult> {
    const actor = currentTenantActor();
    const { end } = monthBounds(input.period);
    return this.db.run(async (tx) => {
      const version = await tx.payrollRuleSetVersion.findUnique({
        where: { id: input.versionId },
        include: { ruleSet: true },
      });
      // Règles d'un pays du périmètre de lecture (sinon : introuvables)
      if (
        !version ||
        !(await countryAllowed(tx, 'payroll.rules:read', version.ruleSet.countryCode))
      ) {
        throw new ResourceNotFoundError();
      }
      const content = storedContent(version.content);
      const issues = contentIssues(content);
      if (issues.length) throw definitionInvalid(issues);

      const sourceOf = new Map(content.inputs.map((i) => [i.code, i.source]));
      const inputs: Record<string, unknown> = {};
      for (const [code, value] of Object.entries(input.inputs)) {
        if (!sourceOf.has(code)) {
          throw calculationFailed('UNKNOWN_INPUT', `inputs.${code}`, `Unknown input ${code}`);
        }
        if (input.employmentId && sourceOf.get(code) !== 'VARIABLE') {
          // Les données du dossier ne se surchargent pas : la simulation reflète le dossier
          throw new ValidationFailedError([
            {
              path: `inputs.${code}`,
              code: 'provided_by_record',
              message: `${code} comes from the employee record`,
            },
          ]);
        }
        inputs[code] = value;
      }

      let employmentId: string | null = null;
      if (input.employmentId) {
        const employment = await tx.employment.findUnique({ where: { id: input.employmentId } });
        if (!employment) throw new ResourceNotFoundError();
        const [canSimulate, canRead] = await Promise.all([
          accessibleAmong(tx, SIMULATE, [employment.employeeId]),
          accessibleAmong(tx, RESTRICTED, [employment.employeeId]),
        ]);
        if (!canSimulate.has(employment.employeeId) || !canRead.has(employment.employeeId)) {
          throw new ResourceNotFoundError();
        }
        // Les règles d'un pays ne s'appliquent qu'aux contrats des sociétés de ce pays
        const company = await tx.company.findUniqueOrThrow({
          where: { id: employment.companyId },
          select: { countryCode: true, legalName: true },
        });
        if (company.countryCode !== version.ruleSet.countryCode) {
          throw calculationFailed(
            'COUNTRY_MISMATCH',
            'employmentId',
            `${company.legalName} (${company.countryCode}) is not paid with the ${version.ruleSet.countryCode} payroll rules.`,
          );
        }
        const host = await hostInputs(
          tx,
          this.profiles,
          employment,
          input.period,
          version.ruleSet.currency,
        );
        if (!host.ok) throw calculationFailed(host.code, 'employmentId', host.message);
        Object.assign(inputs, declaredHostInputs(content, host.values));
        Object.assign(
          inputs,
          declaredRecurringInputs(content, await this.items.at(tx, employment.id, host.reference)),
        );
        employmentId = employment.id;
        await recordUserAudit(tx, actor.tenantId, {
          module: 'payroll',
          action: 'payroll.simulation_run',
          entityType: 'employee',
          entityId: employment.employeeId,
          after: { employmentId, versionId: version.id, period: input.period },
        });
      }

      let result;
      try {
        const prepared = this.cache.get(version.id, version.version, content);
        result = calculatePayroll(prepared, inputs, { trace: input.trace });
      } catch (error) {
        if (error instanceof PayrollCalculationError) {
          throw calculationFailed(error.code, error.subject, error.message);
        }
        throw error;
      }

      // Version en vigueur pour le mois : la dernière publiée dont l'effet précède la fin du mois
      const inForce = await tx.payrollRuleSetVersion.findFirst({
        where: {
          ruleSetId: version.ruleSetId,
          status: 'PUBLISHED',
          effectiveFrom: { lte: new Date(`${end}T00:00:00.000Z`) },
        },
        orderBy: { effectiveFrom: 'desc' },
        select: { id: true },
      });
      const warnings: PayrollSimulationResult['warnings'] = [];
      if (version.status === 'DRAFT') warnings.push('DRAFT');
      if (version.status !== 'DRAFT' && inForce?.id !== version.id) warnings.push('NOT_EFFECTIVE');
      if (version.status === 'DRAFT' && iso(version.effectiveFrom) > end)
        warnings.push('NOT_EFFECTIVE');

      const meta = new Map(content.components.map((c) => [c.code, c]));
      return {
        versionId: version.id,
        period: input.period,
        employmentId,
        currency: version.ruleSet.currency,
        lines: result.lines.map((line) => {
          const component = meta.get(line.code);
          return {
            ...line,
            label: component?.label ?? { fr: line.code, en: line.code, ar: line.code },
            legalReference: component?.legalReference ?? null,
          };
        }),
        skipped: result.skipped,
        inactive: result.inactive,
        totals: result.totals,
        inputs: result.inputs,
        warnings,
      };
    });
  }
}
