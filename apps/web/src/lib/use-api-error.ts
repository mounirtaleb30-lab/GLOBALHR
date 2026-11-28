'use client';

import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import { ApiError } from './api-client';

/** Message utilisateur traduit pour une erreur API (code stable → libellé localisé) */
export function useApiErrorMessage(): (error: unknown) => string {
  const t = useTranslations('errors');
  return useCallback(
    (error: unknown) => {
      if (error instanceof ApiError) {
        // Règle de structure : message précis et traduit (le détail serveur est en anglais)
        const rule = error.fieldErrors[0]?.code;
        if (error.code === 'ORG_STRUCTURE_VIOLATION' && rule && t.has(`orgRules.${rule}`)) {
          return t(`orgRules.${rule}`);
        }
        if (
          error.code === 'PAYROLL_PERIOD_VIOLATION' &&
          rule &&
          t.has(`payrollPeriodRules.${rule}`)
        ) {
          return t(`payrollPeriodRules.${rule}`);
        }
        if (
          error.code === 'PAYROLL_EXPORT_VIOLATION' &&
          rule &&
          t.has(`payrollExportRules.${rule}`)
        ) {
          return t(`payrollExportRules.${rule}`);
        }
        if (error.code === 'PERFORMANCE_VIOLATION' && rule && t.has(`performanceRules.${rule}`)) {
          return t(`performanceRules.${rule}`);
        }
        if (error.code === 'TRAINING_VIOLATION' && rule && t.has(`trainingRules.${rule}`)) {
          return t(`trainingRules.${rule}`);
        }
        if (error.code === 'TALENT_VIOLATION' && rule && t.has(`talentRules.${rule}`)) {
          return t(`talentRules.${rule}`);
        }
        if (error.code === 'TIME_VIOLATION' && rule && t.has(`timeRules.${rule}`)) {
          return t(`timeRules.${rule}`);
        }
        if (error.code === 'RECRUITMENT_VIOLATION' && rule && t.has(`recruitmentRules.${rule}`)) {
          return t(`recruitmentRules.${rule}`);
        }
        if (error.code === 'REPORT_VIOLATION' && rule && t.has(`reportRules.${rule}`)) {
          return t(`reportRules.${rule}`);
        }
        if (error.code === 'MAIL_SERVER_VIOLATION' && rule && t.has(`mailServerRules.${rule}`)) {
          return t(`mailServerRules.${rule}`);
        }
        if (error.code === 'ANALYTICS_VIOLATION' && rule && t.has(`analyticsRules.${rule}`)) {
          return t(`analyticsRules.${rule}`);
        }
        // Attestations (ADR-076) : règle précise sous VALIDATION_FAILED
        if (error.code === 'VALIDATION_FAILED' && rule && t.has(`attestationRules.${rule}`)) {
          return t(`attestationRules.${rule}`);
        }
        // Modèle d'export invalide : premier champ en cause
        if (error.code === 'PAYROLL_EXPORT_INVALID' && error.fieldErrors[0]) {
          return t('PAYROLL_EXPORT_INVALID_AT', {
            path: error.fieldErrors[0].path,
            message: error.fieldErrors[0].message,
          });
        }
        // Paie : cause précise du calcul impossible (entrée manquante, dossier sans éléments…)
        if (error.code === 'PAYROLL_CALCULATION_FAILED' && rule && t.has(`payrollCalc.${rule}`)) {
          const subject = error.fieldErrors[0]?.path ?? '';
          return t(`payrollCalc.${rule}`, { subject });
        }
        const known = t.has(error.code) ? t(error.code) : t('INTERNAL_ERROR');
        // Les règles métier (dépendances, quotas…) portent un détail utile
        const withDetail = [
          'MODULE_DEPENDENCY_VIOLATION',
          'INVALID_STATE_TRANSITION',
          'LICENSE_QUOTA_EXCEEDED',
          'PASSWORD_POLICY_VIOLATION',
        ];
        return withDetail.includes(error.code) && error.detail ? `${known} ${error.detail}` : known;
      }
      return t('NETWORK');
    },
    [t],
  );
}
