'use client';

import type { UserSummary } from '@ghr/contracts';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/badge';

const USER_TONE = {
  ACTIVE: 'success',
  INVITED: 'warning',
  LOCKED: 'destructive',
  DISABLED: 'neutral',
} as const;

export function UserStatusBadge({ status }: { status: UserSummary['status'] }) {
  const t = useTranslations('enums.userStatus');
  return <Badge tone={USER_TONE[status]}>{t(status)}</Badge>;
}
