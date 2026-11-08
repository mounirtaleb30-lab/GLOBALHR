'use client';

import { SUPPORTED_LOCALES, type Tenant, updateTenantSchema } from '@ghr/contracts';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Pencil } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter, DialogTrigger } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { platformApi } from '../api';
import { useCanWrite } from '../session';
import { ConfirmDialog, useFormatDate } from '../ui';

function useTenantMutation<A>(fn: (arg: A) => Promise<Tenant>, success: string) {
  const queryClient = useQueryClient();
  const errorMessage = useApiErrorMessage();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      toast.success(success);
      void queryClient.invalidateQueries({ queryKey: ['platform'] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
}

function EditTenantDialog({ tenant }: { tenant: Tenant }) {
  const t = useTranslations('tenants');
  const tc = useTranslations('common');
  const tLocale = useTranslations('locale');
  const [open, setOpen] = useState(false);
  const form = useForm({
    resolver: zodResolver(updateTenantSchema),
    values: {
      name: tenant.name,
      defaultLocale: tenant.defaultLocale as (typeof SUPPORTED_LOCALES)[number],
      defaultTimezone: tenant.defaultTimezone,
      defaultCurrency: tenant.defaultCurrency,
    },
  });
  const update = useTenantMutation(
    (body: Record<string, string>) => platformApi.updateTenant(tenant.id, body),
    t('updated'),
  );
  const invalid = (c: unknown) => (c ? tc('invalidValue') : undefined);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">
          <Pencil aria-hidden />
          {tc('edit')}
        </Button>
      </DialogTrigger>
      <DialogContent title={tenant.name} closeLabel={tc('close')}>
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit(async (values) => {
            await update.mutateAsync(values as Record<string, string>);
            setOpen(false);
          })}
        >
          <Field id="t-name" label={t('name')} error={invalid(form.formState.errors.name)}>
            <Input id="t-name" {...form.register('name')} />
          </Field>
          <Field id="t-locale" label={t('locale')}>
            <Select id="t-locale" {...form.register('defaultLocale')}>
              {SUPPORTED_LOCALES.map((l) => (
                <option key={l} value={l}>
                  {tLocale(l)}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            id="t-tz"
            label={t('timezone')}
            error={invalid(form.formState.errors.defaultTimezone)}
          >
            <Input id="t-tz" dir="ltr" {...form.register('defaultTimezone')} />
          </Field>
          <Field
            id="t-currency"
            label={t('currency')}
            error={invalid(form.formState.errors.defaultCurrency)}
          >
            <Input id="t-currency" dir="ltr" maxLength={3} {...form.register('defaultCurrency')} />
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {tc('cancel')}
            </Button>
            <Button type="submit" disabled={update.isPending}>
              {tc('save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function TenantOverview({ tenant }: { tenant: Tenant }) {
  const t = useTranslations('tenants');
  const tc = useTranslations('common');
  const te = useTranslations('enums');
  const canWrite = useCanWrite();
  const format = useFormatDate();
  const [reason, setReason] = useState('');
  const suspend = useTenantMutation(
    (r: string) => platformApi.suspend(tenant.id, r),
    t('suspended'),
  );
  const reactivate = useTenantMutation(() => platformApi.reactivate(tenant.id), t('reactivated'));
  const archive = useTenantMutation(() => platformApi.archive(tenant.id), t('archived'));
  const archived = tenant.status === 'ARCHIVED';

  const facts: [string, string][] = [
    [t('client'), tenant.clientName],
    [t('slug'), tenant.slug],
    [t('environment'), te(`environment.${tenant.environment}`)],
    [t('locale'), tenant.defaultLocale],
    [t('timezone'), tenant.defaultTimezone],
    [t('currency'), tenant.defaultCurrency],
    [t('activatedAt'), format.dateTime(tenant.activatedAt)],
    [tc('createdAt'), format.dateTime(tenant.createdAt)],
  ];

  return (
    <div className="space-y-4">
      {archived && (
        <p className="rounded-md border bg-muted px-3 py-2 text-sm">{t('archivedNotice')}</p>
      )}
      {tenant.status === 'SUSPENDED' && (
        <p className="rounded-md border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-warning">
          {t('suspendedNotice', {
            date: format.dateTime(tenant.suspendedAt),
            reason: tenant.suspensionReason ?? '',
          })}
        </p>
      )}
      <Card>
        <CardHeader>
          <CardTitle>{t('tabs.overview')}</CardTitle>
          {canWrite && !archived && <EditTenantDialog tenant={tenant} />}
        </CardHeader>
        <CardContent>
          <dl className="grid gap-4 sm:grid-cols-4">
            {facts.map(([k, v]) => (
              <div key={k}>
                <dt className="text-xs">{k}</dt>
                <dd className="break-words text-foreground">{v}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
      {canWrite && !archived && (
        <Card>
          <CardHeader>
            <CardTitle>{t('lifecycle')}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {tenant.status === 'ACTIVE' && (
              <ConfirmDialog
                title={t('suspendTitle')}
                description={t('suspendIntro')}
                confirmLabel={t('suspend')}
                destructive
                disabled={reason.trim().length === 0}
                onConfirm={() => suspend.mutateAsync(reason.trim())}
                trigger={(open) => (
                  <Button variant="outline" onClick={open}>
                    {t('suspend')}
                  </Button>
                )}
              >
                <Field id="suspend-reason" label={t('suspendReason')}>
                  <Textarea
                    id="suspend-reason"
                    maxLength={500}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </Field>
              </ConfirmDialog>
            )}
            {tenant.status === 'SUSPENDED' && (
              <Button
                variant="outline"
                disabled={reactivate.isPending}
                onClick={() => reactivate.mutate(undefined)}
              >
                {t('reactivate')}
              </Button>
            )}
            <ConfirmDialog
              title={t('archiveTitle')}
              description={t('archiveIntro')}
              confirmLabel={t('archive')}
              destructive
              onConfirm={() => archive.mutateAsync(undefined)}
              trigger={(open) => (
                <Button variant="outline" className="text-destructive" onClick={open}>
                  {t('archive')}
                </Button>
              )}
            />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
