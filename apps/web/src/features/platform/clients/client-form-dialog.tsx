'use client';

import { type Client, createClientSchema } from '@ghr/contracts';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogTrigger } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { platformApi, platformKeys } from '../api';
import { useLabel } from '../ui';

/** Création ou modification d'un client (mêmes règles de forme que l'API : schéma partagé) */
export function ClientFormDialog({
  client,
  trigger,
  onSaved,
}: {
  client?: Client;
  trigger: ReactNode;
  onSaved?: (c: Client) => void;
}) {
  const t = useTranslations('clients');
  const tc = useTranslations('common');
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const reference = useQuery({
    queryKey: platformKeys.referenceData,
    queryFn: platformApi.referenceData,
    staleTime: 3_600_000,
  });

  const form = useForm({
    resolver: zodResolver(createClientSchema),
    values: {
      name: client?.name ?? '',
      legalName: client?.legalName ?? '',
      countryCode: client?.countryCode ?? 'MA',
      billingEmail: client?.billingEmail ?? undefined,
    },
  });

  const save = useMutation({
    mutationFn: (values: {
      name: string;
      legalName: string;
      countryCode: string;
      billingEmail?: string | undefined;
    }) =>
      client
        ? platformApi.updateClient(client.id, {
            ...values,
            billingEmail: values.billingEmail ?? null,
          })
        : platformApi.createClient(values),
    onSuccess: (saved) => {
      toast.success(client ? t('updated') : t('created'));
      void queryClient.invalidateQueries({ queryKey: ['platform'] });
      setOpen(false);
      onSaved?.(saved);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const err = (name: keyof typeof form.formState.errors) =>
    form.formState.errors[name] ? tc('invalidValue') : undefined;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent title={client ? t('editTitle') : t('createTitle')} closeLabel={tc('close')}>
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((values) =>
            save.mutate({
              ...values,
              billingEmail: values.billingEmail?.trim() ? values.billingEmail : undefined,
            }),
          )}
        >
          <Field id="client-name" label={t('name')} error={err('name')}>
            <Input
              id="client-name"
              aria-invalid={Boolean(err('name'))}
              {...form.register('name')}
            />
          </Field>
          <Field id="client-legal" label={t('legalName')} error={err('legalName')}>
            <Input
              id="client-legal"
              aria-invalid={Boolean(err('legalName'))}
              {...form.register('legalName')}
            />
          </Field>
          <Field id="client-country" label={t('country')} error={err('countryCode')}>
            <Select id="client-country" {...form.register('countryCode')}>
              {reference.data?.countries.map((c) => (
                <option key={c.code} value={c.code}>
                  {label(c.labels, c.code)}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="client-billing" label={t('billingEmail')} error={err('billingEmail')}>
            <Input
              id="client-billing"
              type="email"
              {...form.register('billingEmail', {
                setValueAs: (v: string) => (v?.trim() ? v.trim() : undefined),
              })}
            />
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {tc('cancel')}
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? tc('saving') : client ? tc('save') : tc('create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
