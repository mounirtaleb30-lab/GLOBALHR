'use client';

import { type License, type Tenant, createLicenseSchema } from '@ghr/contracts';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogTrigger } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/form-controls';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { platformApi, platformKeys } from '../api';
import { useCanWrite } from '../session';
import { ConfirmDialog, useFormatDate } from '../ui';

function AddLicenseDialog({ tenantId }: { tenantId: string }) {
  const t = useTranslations('licenses');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const form = useForm({
    resolver: zodResolver(createLicenseSchema),
    defaultValues: {
      plan: 'ENTERPRISE',
      startsOn: new Date().toISOString().slice(0, 10),
      endsOn: null as string | null,
      maxEmployees: 1000,
      maxUsers: 1200,
    },
  });
  const add = useMutation({
    mutationFn: (body: Parameters<typeof platformApi.addLicense>[1]) =>
      platformApi.addLicense(tenantId, body),
    onSuccess: () => {
      toast.success(t('created'));
      void queryClient.invalidateQueries({ queryKey: platformKeys.tenantLicenses(tenantId) });
      setOpen(false);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const errors = form.formState.errors;
  const invalid = (c: unknown) => (c ? tc('invalidValue') : undefined);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">
          <Plus aria-hidden />
          {t('add')}
        </Button>
      </DialogTrigger>
      <DialogContent title={t('addTitle')} closeLabel={tc('close')}>
        <form
          noValidate
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={form.handleSubmit((v) => add.mutate(v))}
        >
          <Field
            id="l-plan"
            label={t('plan')}
            error={invalid(errors.plan)}
            className="sm:col-span-2"
          >
            <Input id="l-plan" {...form.register('plan')} />
          </Field>
          <Field id="l-start" label={t('startsOn')} error={invalid(errors.startsOn)}>
            <Input id="l-start" type="date" {...form.register('startsOn')} />
          </Field>
          <Field
            id="l-end"
            label={t('endsOn')}
            hint={t('endsOnHint')}
            error={invalid(errors.endsOn)}
          >
            <Input
              id="l-end"
              type="date"
              {...form.register('endsOn', { setValueAs: (v: string) => v || null })}
            />
          </Field>
          <Field id="l-emp" label={t('maxEmployees')} error={invalid(errors.maxEmployees)}>
            <Input
              id="l-emp"
              type="number"
              min={1}
              {...form.register('maxEmployees', { valueAsNumber: true })}
            />
          </Field>
          <Field id="l-users" label={t('maxUsers')} error={invalid(errors.maxUsers)}>
            <Input
              id="l-users"
              type="number"
              min={1}
              {...form.register('maxUsers', { valueAsNumber: true })}
            />
          </Field>
          <div className="sm:col-span-2">
            <DialogFooter>
              <Button variant="outline" onClick={() => setOpen(false)}>
                {tc('cancel')}
              </Button>
              <Button type="submit" disabled={add.isPending}>
                {tc('create')}
              </Button>
            </DialogFooter>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function TenantLicenses({ tenant }: { tenant: Tenant }) {
  const t = useTranslations('licenses');
  const tc = useTranslations('common');
  const te = useTranslations('enums.licenseStatus');
  const canWrite = useCanWrite() && tenant.status !== 'ARCHIVED';
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const licenses = useQuery({
    queryKey: platformKeys.tenantLicenses(tenant.id),
    queryFn: () => platformApi.tenantLicenses(tenant.id),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => platformApi.revokeLicense(id),
    onSuccess: () => {
      toast.success(t('revoked'));
      void queryClient.invalidateQueries({ queryKey: platformKeys.tenantLicenses(tenant.id) });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <div className="space-y-4">
      {canWrite && (
        <div className="flex justify-end">
          <AddLicenseDialog tenantId={tenant.id} />
        </div>
      )}
      {licenses.data?.length === 0 && <p className="text-sm text-muted-foreground">{t('empty')}</p>}
      <ul className="space-y-3">
        {licenses.data?.map((l: License) => (
          <li
            key={l.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4"
          >
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{l.plan}</span>
                <Badge tone={l.status === 'ACTIVE' ? 'success' : 'neutral'}>{te(l.status)}</Badge>
                {l.isCurrent && <Badge tone="success">{t('current')}</Badge>}
              </div>
              <p className="text-sm text-muted-foreground">
                {format.date(l.startsOn)} → {l.endsOn ? format.date(l.endsOn) : t('unlimited')} ·{' '}
                {t('maxUsers')} : {l.maxUsers} · {t('maxEmployees')} : {l.maxEmployees}
              </p>
            </div>
            {canWrite && l.status !== 'REVOKED' && (
              <ConfirmDialog
                title={t('revokeTitle')}
                description={t('revokeIntro')}
                confirmLabel={t('revoke')}
                destructive
                onConfirm={() => revoke.mutateAsync(l.id)}
                trigger={(open) => (
                  <Button variant="outline" size="sm" onClick={open}>
                    {t('revoke')}
                  </Button>
                )}
              />
            )}
          </li>
        ))}
      </ul>
      {licenses.isPending && <p className="text-sm text-muted-foreground">{tc('loading')}</p>}
    </div>
  );
}
