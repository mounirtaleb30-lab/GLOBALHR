'use client';

import type { Tenant } from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { platformApi, platformKeys } from '../api';
import { useCanWrite } from '../session';
import { useLabel } from '../ui';

/** Activation des modules : les règles de dépendance sont appliquées par l'API (pas de duplication ici) */
export function TenantModules({ tenant }: { tenant: Tenant }) {
  const t = useTranslations('modules');
  const tc = useTranslations('common');
  const label = useLabel();
  const canWrite = useCanWrite() && tenant.status !== 'ARCHIVED';
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const modules = useQuery({
    queryKey: platformKeys.tenantModules(tenant.id),
    queryFn: () => platformApi.tenantModules(tenant.id),
  });
  const toggle = useMutation({
    mutationFn: ({ code, enabled }: { code: string; enabled: boolean }) =>
      platformApi.setModule(tenant.id, code, enabled),
    onSuccess: (data) => {
      queryClient.setQueryData(platformKeys.tenantModules(tenant.id), data);
      toast.success(t('updated'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (modules.isPending) return <p className="text-sm text-muted-foreground">{tc('loading')}</p>;
  const names = new Map(modules.data?.map((m) => [m.code, label(m.labels, m.code)]));

  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {modules.data?.map((m) => (
        <li
          key={m.code}
          className="flex items-start justify-between gap-3 rounded-lg border bg-card p-4"
        >
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{label(m.labels, m.code)}</span>
              {m.isCore && <Badge>{t('core')}</Badge>}
              <Badge tone={m.enabled ? 'success' : 'neutral'}>
                {m.enabled ? t('enabled') : t('disabled')}
              </Badge>
            </div>
            {m.dependsOn.length > 0 && (
              <p className="text-xs text-muted-foreground">
                {t('dependsOn', { modules: m.dependsOn.map((d) => names.get(d) ?? d).join(', ') })}
              </p>
            )}
          </div>
          {canWrite && !m.isCore && (
            <Button
              variant="outline"
              size="sm"
              disabled={toggle.isPending}
              onClick={() => toggle.mutate({ code: m.code, enabled: !m.enabled })}
            >
              {m.enabled ? t('disable') : t('enable')}
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}
