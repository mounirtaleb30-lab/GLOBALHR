'use client';

import type { TenantStatus } from '@ghr/contracts';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/badge';

export { ConfirmDialog, PageHeader, useFormatDate, useLabel } from '../shared/ui';

const TENANT_TONE: Record<TenantStatus, 'success' | 'warning' | 'neutral' | 'destructive'> = {
  ACTIVE: 'success',
  SUSPENDED: 'warning',
  ARCHIVED: 'neutral',
  PROVISIONING: 'neutral',
};

export function TenantStatusBadge({ status }: { status: TenantStatus }) {
  const t = useTranslations('enums.tenantStatus');
  return <Badge tone={TENANT_TONE[status]}>{t(status)}</Badge>;
}

export function ActiveBadge({ active, label }: { active: boolean; label: string }) {
  return <Badge tone={active ? 'success' : 'neutral'}>{label}</Badge>;
}
