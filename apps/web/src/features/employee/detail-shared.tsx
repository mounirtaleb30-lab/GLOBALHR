'use client';

import type { EmployeeDetail } from '@ghr/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useFormatDate } from '@/features/shared/ui';
import { employeeKeys } from './api';

export const todayIso = () => new Date().toISOString().slice(0, 10);

/** Le serveur renvoie le dossier complet après chaque opération : il remplace le cache */
export function useApply(id: string) {
  const queryClient = useQueryClient();
  return (e: EmployeeDetail) => {
    queryClient.setQueryData(employeeKeys.detail(id), e);
    void queryClient.invalidateQueries({ queryKey: ['tenant', 'employees', 'list'] });
    void queryClient.invalidateQueries({ queryKey: ['tenant', 'employees', 'deadlines'] });
  };
}

/** Période [début, fin) affichée « du … au … » ou « depuis le … » */
export function Period({ from, to }: { from: string; to: string | null }) {
  const t = useTranslations('employees');
  const format = useFormatDate();
  return (
    <span className="text-xs font-medium text-foreground">
      {to
        ? t('period', { from: format.date(from), to: format.date(to) })
        : t('since', { from: format.date(from) })}
    </span>
  );
}
