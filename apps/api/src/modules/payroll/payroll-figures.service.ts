import type { TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import { PayrollCalculator, type ResultPayload } from './payroll-calculator.js';
import { correctionContext } from './payroll-corrections.service.js';

/** Totaux d'un bulletin qui fait foi (montants décimaux exacts en texte) */
export interface PayrollMonthFigure {
  employmentId: string;
  companyId: string;
  period: string;
  currency: string;
  gross: string;
  employerCost: string;
  net: string;
  employerContributions: string;
  /** Tous les totaux du bulletin (brut, imposable, cotisations, impôts, net, coût…) */
  totals: Record<string, string>;
}

/**
 * Chiffres de paie pour les indicateurs (ADR-077) — lecture seule, périodes CLÔTURÉES : le
 * bulletin de la clôture (rappels payés compris), remplacé par le dernier bulletin rectifié
 * approuvé, ou retiré s'il a été annulé (même règle que les déclarations, ADR-076).
 * L'appelant a déjà restreint `employmentIds` aux dossiers dont il peut lire les bulletins.
 */
@Injectable()
export class PayrollFiguresService {
  constructor(private readonly calculator: PayrollCalculator) {}

  async monthlyTotals(
    tx: TenantTransaction,
    employmentIds: readonly string[],
    from: string,
    to: string,
  ): Promise<PayrollMonthFigure[]> {
    if (!employmentIds.length) return [];
    const periods = await tx.payrollPeriod.findMany({
      where: { status: 'CLOSED', period: { gte: from, lte: to }, closedRunId: { not: null } },
      select: { id: true, companyId: true, period: true, closedRunId: true },
    });
    if (!periods.length) return [];
    const ids = [...employmentIds];
    const [results, corrections] = await Promise.all([
      tx.payrollResult.findMany({
        where: {
          runId: { in: periods.map((p) => p.closedRunId!) },
          employmentId: { in: ids },
          status: 'OK',
        },
        select: { id: true, runId: true, employmentId: true, payloadEnc: true },
      }),
      tx.payrollCorrection.findMany({
        where: {
          originPeriodId: { in: periods.map((p) => p.id) },
          employmentId: { in: ids },
          status: { in: ['APPROVED', 'SETTLED'] },
        },
        orderBy: { decidedAt: 'desc' },
        select: {
          id: true,
          originPeriodId: true,
          employmentId: true,
          kind: true,
          payloadEnc: true,
        },
      }),
    ]);
    const byRun = new Map(periods.map((p) => [p.closedRunId!, p]));
    const byId = new Map(periods.map((p) => [p.id, p]));
    const payloads = new Map<
      string,
      { period: (typeof periods)[number]; payload: ResultPayload }
    >();
    const key = (periodId: string, employmentId: string) => `${periodId}:${employmentId}`;
    for (const r of results) {
      const period = byRun.get(r.runId)!;
      if (!r.payloadEnc) continue;
      payloads.set(key(period.id, r.employmentId), {
        period,
        payload: await this.calculator.readPayload(tx, r.id, r.payloadEnc),
      });
    }
    const seen = new Set<string>();
    for (const c of corrections) {
      const k = key(c.originPeriodId, c.employmentId);
      if (seen.has(k)) continue; // le plus récent l'emporte
      seen.add(k);
      if (c.kind === 'CANCEL' || !c.payloadEnc) payloads.delete(k);
      else
        payloads.set(k, {
          period: byId.get(c.originPeriodId)!,
          payload: JSON.parse(
            await this.calculator.decrypt(tx, c.payloadEnc, correctionContext(c.id)),
          ) as ResultPayload,
        });
    }
    return [...payloads.entries()].map(([k, { period, payload }]) => ({
      employmentId: k.slice(k.indexOf(':') + 1),
      companyId: period.companyId,
      period: period.period,
      currency: payload.currency,
      gross: payload.totals['GROSS'] ?? '0',
      employerCost: payload.totals['EMPLOYER_COST'] ?? '0',
      net: payload.totals['NET_PAY'] ?? '0',
      employerContributions: payload.totals['EMPLOYER_CONTRIBUTIONS'] ?? '0',
      totals: { ...payload.totals },
    }));
  }
}
