'use client';

import type { AttendanceDay, DayStatus } from '@ghr/contracts';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/badge';

const STATUS_TONE: Record<DayStatus, 'neutral' | 'success' | 'warning' | 'destructive'> = {
  OK: 'success',
  ANOMALY: 'destructive',
  RESOLVED: 'warning',
  LEAVE: 'success',
  REST: 'neutral',
};

export function DayStatusBadge({ status }: { status: DayStatus }) {
  const t = useTranslations('time');
  return <Badge tone={STATUS_TONE[status]}>{t(`dayStatus.${status}`)}</Badge>;
}

export function AnomalyBadges({ anomalies }: { anomalies: AttendanceDay['anomalies'] }) {
  const t = useTranslations('time');
  return (
    <>
      {anomalies.map((a) => (
        <Badge key={a.code} tone="destructive">
          {t(`anomaly.${a.code}`)}
          {a.minutes !== undefined && ` · ${a.minutes} min`}
        </Badge>
      ))}
    </>
  );
}
