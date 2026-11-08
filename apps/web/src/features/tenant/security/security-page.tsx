'use client';

import { type SecurityPolicy, securityPolicySchema } from '@ghr/contracts';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form-controls';
import { PageHeader } from '@/features/shared/ui';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { iamApi, tenantKeys } from '../api';
import { useCan } from '../session';

const NUMBER_FIELDS = [
  { group: 'passwords', key: 'passwordMinLength' },
  { group: 'passwords', key: 'passwordHistoryCount' },
  { group: 'lockout', key: 'lockoutThreshold' },
  { group: 'lockout', key: 'lockoutDurationMinutes' },
  { group: 'sessions', key: 'sessionIdleTimeoutMinutes' },
  { group: 'sessions', key: 'refreshTokenTtlHours' },
] as const;

/** Bornes affichées = bornes du schéma partagé = contraintes CHECK de la base */
const bounds = (key: (typeof NUMBER_FIELDS)[number]['key']) => {
  const field = securityPolicySchema.shape[key];
  return { min: field.minValue ?? undefined, max: field.maxValue ?? undefined };
};

export function SecurityPage() {
  const t = useTranslations('security');
  const tc = useTranslations('common');
  const can = useCan();
  const readOnly = !can('iam.security-policy:configure');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const policy = useQuery({ queryKey: tenantKeys.policy, queryFn: iamApi.policy });
  const form = useForm<SecurityPolicy>({ resolver: zodResolver(securityPolicySchema) });
  useEffect(() => {
    if (policy.data) form.reset(policy.data);
  }, [policy.data, form]);

  const save = useMutation({
    mutationFn: (values: SecurityPolicy) => iamApi.updatePolicy(values),
    onSuccess: (p) => {
      queryClient.setQueryData(tenantKeys.policy, p);
      toast.success(t('saved'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (policy.isPending) return <p className="text-sm text-muted-foreground">{tc('loading')}</p>;
  if (policy.error)
    return (
      <p role="alert" className="text-sm text-destructive">
        {errorMessage(policy.error)}
      </p>
    );

  return (
    <div className="space-y-6">
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      {readOnly && (
        <p className="rounded-md border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-warning">
          {t('readOnly')}
        </p>
      )}
      <form noValidate className="space-y-4" onSubmit={form.handleSubmit((v) => save.mutate(v))}>
        {(['passwords', 'lockout', 'sessions'] as const).map((group) => (
          <Card key={group}>
            <CardHeader>
              <CardTitle>{t(`groups.${group}`)}</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              {NUMBER_FIELDS.filter((f) => f.group === group).map(({ key }) => {
                const { min, max } = bounds(key);
                return (
                  <Field
                    key={key}
                    id={`p-${key}`}
                    label={t(`fields.${key}`)}
                    hint={t('bounds', { min: min ?? 0, max: max ?? 0 })}
                    error={
                      form.formState.errors[key]
                        ? t('outOfBounds', { min: min ?? 0, max: max ?? 0 })
                        : undefined
                    }
                  >
                    <Input
                      id={`p-${key}`}
                      type="number"
                      inputMode="numeric"
                      min={min}
                      max={max}
                      disabled={readOnly}
                      {...form.register(key, { valueAsNumber: true })}
                    />
                  </Field>
                );
              })}
            </CardContent>
          </Card>
        ))}
        <Card>
          <CardHeader>
            <CardTitle>{t('groups.mfa')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {(['requireMfaForPrivileged', 'requireMfaForAll'] as const).map((key) => (
              <label key={key} className="flex items-start gap-2 text-sm text-foreground">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  disabled={readOnly}
                  {...form.register(key)}
                />
                <span>
                  {t(`fields.${key}`)}
                  <span className="block text-xs text-muted-foreground">{t(`hints.${key}`)}</span>
                </span>
              </label>
            ))}
          </CardContent>
        </Card>
        {!readOnly && (
          <div className="flex justify-end">
            <Button type="submit" disabled={save.isPending || !form.formState.isDirty}>
              {save.isPending ? tc('saving') : tc('save')}
            </Button>
          </div>
        )}
      </form>
    </div>
  );
}
