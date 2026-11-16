import type { PayrollContent, PayrollResultDetail } from '@ghr/contracts';
import type { TenantTransaction } from '@ghr/database';
import {
  PayrollCalculationError,
  type PreparedPayroll,
  calculatePayroll,
} from '@ghr/payroll-engine';
import { Injectable } from '@nestjs/common';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { TenantDataCipher } from '../../core/security/tenant-data-cipher.js';
import { PayItemsService } from './pay-items.service.js';
import { PayProfilesService } from './pay-profiles.service.js';
import { PreparedPayrollCache } from './payroll-definition.js';
import {
  type EmploymentRef,
  type InputOrigin,
  declaredHostInputs,
  declaredRecurringInputs,
  hostInputs,
} from './payroll-inputs.js';

/** Contenu chiffré d'un résultat (bulletin calculé et son explication) */
export type ResultPayload = Pick<
  PayrollResultDetail,
  'currency' | 'lines' | 'skipped' | 'inputs' | 'origins'
> & { totals: NonNullable<PayrollResultDetail['totals']>; inactive?: string[] };

export interface RunContext {
  versionId: string;
  revision: number;
  content: PayrollContent;
  prepared: PreparedPayroll;
  currency: string;
  period: string;
  /** Variables du mois déchiffrées, par contrat */
  variables: ReadonlyMap<string, Record<string, string>>;
}

export type Computed =
  { status: 'OK'; payload: ResultPayload } | { status: 'ERROR'; code: string; subject: string };

/** Contextes authentifiés du chiffrement (liés à la ligne : un contenu déplacé ne se lit pas) */
export const variableContext = (id: string) => `payroll-variable:${id}`;
export const resultContext = (id: string) => `payroll-result:${id}`;
export const cumulativeContext = (id: string) => `payroll-cumulative:${id}`;

/**
 * Calcul du bulletin d'un contrat pour une période (ADR-063), partagé par les calculs par lots
 * et par la lecture : entrées « dossier » fournies par la plateforme, variables du mois
 * (chiffrées), valeurs par défaut des règles ; l'origine de chaque entrée est conservée.
 */
@Injectable()
export class PayrollCalculator {
  private readonly cache = new PreparedPayrollCache();

  constructor(
    private readonly cipher: TenantDataCipher,
    private readonly profiles: PayProfilesService,
    private readonly items: PayItemsService,
  ) {}

  prepared(versionId: string, revision: number, content: PayrollContent): PreparedPayroll {
    return this.cache.get(versionId, revision, content);
  }

  encrypt(tx: TenantTransaction, value: string, context: string): Promise<string> {
    return this.cipher.encrypt(tx, currentTenantActor().tenantId, value, context);
  }

  decrypt(tx: TenantTransaction, value: string, context: string): Promise<string> {
    return this.cipher.decrypt(tx, currentTenantActor().tenantId, value, context);
  }

  async readPayload(tx: TenantTransaction, id: string, payloadEnc: string): Promise<ResultPayload> {
    return JSON.parse(await this.decrypt(tx, payloadEnc, resultContext(id))) as ResultPayload;
  }

  /** Variables déchiffrées d'une période (éventuellement limitées à certains contrats) */
  async variables(
    tx: TenantTransaction,
    periodId: string,
    employmentIds?: readonly string[],
  ): Promise<Map<string, Record<string, string>>> {
    const rows = await tx.payrollVariable.findMany({
      where: { periodId, ...(employmentIds ? { employmentId: { in: [...employmentIds] } } : {}) },
      orderBy: { code: 'asc' },
    });
    const out = new Map<string, Record<string, string>>();
    for (const row of rows) {
      const values = out.get(row.employmentId) ?? {};
      values[row.code] = await this.decrypt(tx, row.valueEnc, variableContext(row.id));
      out.set(row.employmentId, values);
    }
    return out;
  }

  async compute(
    tx: TenantTransaction,
    ctx: RunContext,
    employment: EmploymentRef,
  ): Promise<Computed> {
    const host = await hostInputs(tx, this.profiles, employment, ctx.period, ctx.currency);
    if (!host.ok) return { status: 'ERROR', code: host.code, subject: 'employment' };

    const inputs: Record<string, string> = declaredHostInputs(ctx.content, host.values);
    const origins: Record<string, InputOrigin> = {};
    for (const code of Object.keys(inputs)) {
      origins[code] = host.origins[code as keyof typeof host.origins] ?? 'RECORD';
    }
    // Éléments récurrents de la fiche (prime de transport…) en vigueur au dernier jour travaillé
    const recurring = declaredRecurringInputs(
      ctx.content,
      await this.items.at(tx, employment.id, host.reference),
    );
    for (const [code, value] of Object.entries(recurring)) {
      inputs[code] = value;
      origins[code] = 'RECORD';
    }
    const declared = new Map(ctx.content.inputs.map((i) => [i.code, i]));
    for (const [code, value] of Object.entries(ctx.variables.get(employment.id) ?? {})) {
      // Une variable devenue inconnue des règles (nouvelle version) est ignorée, pas devinée
      if (declared.get(code)?.source !== 'VARIABLE') continue;
      inputs[code] = value;
      origins[code] = 'VARIABLE';
    }
    for (const input of ctx.content.inputs) {
      if (!(input.code in origins)) origins[input.code] = 'DEFAULT';
    }

    try {
      const result = calculatePayroll(ctx.prepared, inputs);
      const meta = new Map(ctx.content.components.map((c) => [c.code, c]));
      return {
        status: 'OK',
        payload: {
          currency: ctx.currency,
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
          origins,
        },
      };
    } catch (error) {
      if (error instanceof PayrollCalculationError) {
        return { status: 'ERROR', code: error.code, subject: error.subject };
      }
      throw error;
    }
  }
}
