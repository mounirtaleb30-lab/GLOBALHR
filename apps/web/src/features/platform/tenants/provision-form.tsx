'use client';

import {
  type InvitationIssued,
  SUPPORTED_LOCALES,
  TENANT_ENVIRONMENTS,
  provisionTenantSchema,
} from '@ghr/contracts';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import type { z } from 'zod';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { Link, useRouter } from '@/i18n/navigation';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { platformApi, platformKeys } from '../api';
import { PageHeader, useLabel } from '../ui';
import { InvitationDialog } from '@/features/shared/invitation-dialog';

type FormInput = z.input<typeof provisionTenantSchema>;
type FormOutput = z.output<typeof provisionTenantSchema>;

const today = () => new Date().toISOString().slice(0, 10);

export function ProvisionForm() {
  const t = useTranslations('tenants');
  const tl = useTranslations('licenses');
  const tm = useTranslations('modules');
  const tc = useTranslations('common');
  const te = useTranslations('enums.environment');
  const tLocale = useTranslations('locale');
  const label = useLabel();
  const router = useRouter();
  const queryClient = useQueryClient();
  const errorMessage = useApiErrorMessage();
  const preselectedClient = useSearchParams().get('clientId') ?? '';
  const [issued, setIssued] = useState<{ tenantId: string; invitation: InvitationIssued } | null>(
    null,
  );

  const clients = useQuery({
    queryKey: platformKeys.clients({ status: 'ACTIVE', limit: 100 }),
    queryFn: () => platformApi.clients({ status: 'ACTIVE', limit: 100 }),
  });
  const modules = useQuery({
    queryKey: platformKeys.modules,
    queryFn: platformApi.modules,
    staleTime: 3_600_000,
  });
  const reference = useQuery({
    queryKey: platformKeys.referenceData,
    queryFn: platformApi.referenceData,
    staleTime: 3_600_000,
  });

  const form = useForm<FormInput, unknown, FormOutput>({
    resolver: zodResolver(provisionTenantSchema),
    defaultValues: {
      clientId: preselectedClient,
      slug: '',
      name: '',
      environment: 'PRODUCTION',
      modules: [],
      license: {
        plan: 'ENTERPRISE',
        startsOn: today(),
        endsOn: null,
        maxEmployees: 1000,
        maxUsers: 1200,
      },
      admin: { email: '', displayName: '' },
    },
  });
  const errors = form.formState.errors;
  const selected = new Set(form.watch('modules') ?? []);
  const optional = modules.data?.filter((m) => !m.isCore) ?? [];
  const core = new Set(modules.data?.filter((m) => m.isCore).map((m) => m.code));

  const provision = useMutation({
    mutationFn: platformApi.provision,
    onSuccess: (result) => {
      toast.success(t('provisioned'));
      void queryClient.invalidateQueries({ queryKey: ['platform'] });
      setIssued({ tenantId: result.tenant.id, invitation: result.invitation });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const invalid = (cond: unknown) => (cond ? tc('invalidValue') : undefined);

  return (
    <div className="space-y-6">
      <Link
        href="/platform/tenants"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="size-4 rtl:rotate-180" />
        {t('title')}
      </Link>
      <PageHeader title={t('provisionTitle')} subtitle={t('provisionIntro')} />
      <form
        noValidate
        className="space-y-6"
        onSubmit={form.handleSubmit((values) => provision.mutate(values))}
      >
        <Card>
          <CardHeader>
            <CardTitle>{t('sectionGeneral')}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 text-foreground sm:grid-cols-2">
            <Field id="clientId" label={t('client')} error={invalid(errors.clientId)}>
              <Select id="clientId" {...form.register('clientId')}>
                <option value="">{t('selectClient')}</option>
                {clients.data?.data.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="environment" label={t('environment')}>
              <Select id="environment" {...form.register('environment')}>
                {TENANT_ENVIRONMENTS.map((env) => (
                  <option key={env} value={env}>
                    {te(env)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="name" label={t('name')} error={invalid(errors.name)}>
              <Input id="name" {...form.register('name')} />
            </Field>
            <Field id="slug" label={t('slug')} hint={t('slugHint')} error={invalid(errors.slug)}>
              <Input
                id="slug"
                dir="ltr"
                autoCapitalize="none"
                spellCheck={false}
                {...form.register('slug')}
              />
            </Field>
            <Field id="defaultLocale" label={t('locale')} hint={t('defaultsFromSettings')}>
              <Select
                id="defaultLocale"
                {...form.register('defaultLocale', { setValueAs: (v: string) => v || undefined })}
              >
                <option value="">—</option>
                {SUPPORTED_LOCALES.map((l) => (
                  <option key={l} value={l}>
                    {tLocale(l)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="defaultCurrency" label={t('currency')} hint={t('defaultsFromSettings')}>
              <Select
                id="defaultCurrency"
                {...form.register('defaultCurrency', { setValueAs: (v: string) => v || undefined })}
              >
                <option value="">—</option>
                {reference.data?.currencies.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} — {label(c.labels)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              id="defaultTimezone"
              label={t('timezone')}
              hint={t('defaultsFromSettings')}
              error={invalid(errors.defaultTimezone)}
            >
              <Input
                id="defaultTimezone"
                dir="ltr"
                placeholder="Africa/Casablanca"
                {...form.register('defaultTimezone', {
                  setValueAs: (v: string) => v?.trim() || undefined,
                })}
              />
            </Field>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t('sectionModules')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p>{t('modulesHint')}</p>
            <ul className="grid gap-2 sm:grid-cols-2">
              {optional.map((m) => {
                const missing = m.dependsOn.filter((d) => !core.has(d) && !selected.has(d));
                return (
                  <li key={m.code}>
                    <label className="flex cursor-pointer items-start gap-2 rounded-md border p-3 text-foreground hover:bg-muted/40">
                      <input
                        type="checkbox"
                        value={m.code}
                        className="mt-0.5"
                        {...form.register('modules')}
                      />
                      <span>
                        <span className="block text-sm font-medium">{label(m.labels, m.code)}</span>
                        {missing.length > 0 && (
                          <span className="text-xs text-warning">
                            {tm('dependsOn', { modules: missing.join(', ') })}
                          </span>
                        )}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
            <div className="flex flex-wrap gap-1.5">
              {[...core].map((code) => (
                <Badge key={code}>
                  {tm('core')} · {label(modules.data?.find((m) => m.code === code)?.labels, code)}
                </Badge>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t('sectionLicense')}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 text-foreground sm:grid-cols-3">
            <Field id="plan" label={tl('plan')} error={invalid(errors.license?.plan)}>
              <Input id="plan" {...form.register('license.plan')} />
            </Field>
            <Field id="startsOn" label={tl('startsOn')} error={invalid(errors.license?.startsOn)}>
              <Input id="startsOn" type="date" {...form.register('license.startsOn')} />
            </Field>
            <Field
              id="endsOn"
              label={tl('endsOn')}
              hint={tl('endsOnHint')}
              error={invalid(errors.license?.endsOn)}
            >
              <Input
                id="endsOn"
                type="date"
                {...form.register('license.endsOn', { setValueAs: (v: string) => v || null })}
              />
            </Field>
            <Field
              id="maxEmployees"
              label={tl('maxEmployees')}
              error={invalid(errors.license?.maxEmployees)}
            >
              <Input
                id="maxEmployees"
                type="number"
                min={1}
                {...form.register('license.maxEmployees', { valueAsNumber: true })}
              />
            </Field>
            <Field id="maxUsers" label={tl('maxUsers')} error={invalid(errors.license?.maxUsers)}>
              <Input
                id="maxUsers"
                type="number"
                min={1}
                {...form.register('license.maxUsers', { valueAsNumber: true })}
              />
            </Field>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t('sectionAdmin')}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 text-foreground sm:grid-cols-2">
            <Field id="adminEmail" label={t('adminEmail')} error={invalid(errors.admin?.email)}>
              <Input id="adminEmail" type="email" dir="ltr" {...form.register('admin.email')} />
            </Field>
            <Field id="adminName" label={t('adminName')} error={invalid(errors.admin?.displayName)}>
              <Input id="adminName" {...form.register('admin.displayName')} />
            </Field>
          </CardContent>
        </Card>

        <div className="flex justify-end">
          <Button type="submit" disabled={provision.isPending}>
            {provision.isPending ? t('provisioning') : t('provision')}
          </Button>
        </div>
      </form>
      <InvitationDialog
        invitation={issued?.invitation ?? null}
        onClose={() => {
          if (issued) router.push(`/platform/tenants/${issued.tenantId}`);
          setIssued(null);
        }}
      />
    </div>
  );
}
