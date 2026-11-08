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
