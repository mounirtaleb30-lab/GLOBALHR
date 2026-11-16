'use client';

import { PASSWORD_MAX_LENGTH } from '@ghr/contracts';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form-controls';
import { RecoveryCodesStep, TotpCodeForm, TotpEnrollment } from '@/features/auth/mfa-steps';
import { ConfirmDialog, PageHeader, useFormatDate } from '@/features/shared/ui';
import { NotificationPreferencesCard } from '@/features/notifications/preferences-card';
import { DelegationsAdminCard, DelegationsCard } from '@/features/workflow/delegations-card';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { accountApi, tenantKeys } from '../api';
import { useTenantMe } from '../session';

function PasswordCard() {
  const t = useTranslations('account.password');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const schema = z
    .object({
      currentPassword: z.string().min(1),
      newPassword: z.string().min(10, t('tooShort')).max(PASSWORD_MAX_LENGTH),
      confirm: z.string(),
    })
    .refine((v) => v.newPassword === v.confirm, { path: ['confirm'], message: t('mismatch') });
  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: { currentPassword: '', newPassword: '', confirm: '' },
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          noValidate
          className="grid gap-4 sm:max-w-md"
          onSubmit={form.handleSubmit(async ({ currentPassword, newPassword }) => {
            setError(null);
            try {
              await accountApi.changePassword({ currentPassword, newPassword });
              form.reset();
              toast.success(t('changed'));
              void queryClient.invalidateQueries({ queryKey: tenantKeys.sessions });
            } catch (e) {
              setError(errorMessage(e));
            }
          })}
        >
          <p className="text-xs">{t('intro')}</p>
          <Field id="cur-pw" label={t('current')}>
            <Input
              id="cur-pw"
              type="password"
              autoComplete="current-password"
              {...form.register('currentPassword')}
            />
          </Field>
          <Field id="new-pw" label={t('new')} error={form.formState.errors.newPassword?.message}>
            <Input
              id="new-pw"
              type="password"
              autoComplete="new-password"
              {...form.register('newPassword')}
            />
          </Field>
          <Field
            id="confirm-pw"
            label={t('confirm')}
            error={form.formState.errors.confirm?.message}
          >
            <Input
              id="confirm-pw"
              type="password"
              autoComplete="new-password"
              {...form.register('confirm')}
            />
          </Field>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Button
            type="submit"
            className="justify-self-start"
            disabled={form.formState.isSubmitting}
          >
            {t('submit')}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function MfaCard() {
  const t = useTranslations('account.mfa');
  const tl = useTranslations('login.mfaSetup');
  const me = useTenantMe();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [setup, setSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const start = useMutation({
    mutationFn: accountApi.mfaSetup,
    onSuccess: setSetup,
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <Badge tone={me.mfaEnabled ? 'success' : 'warning'}>
          {me.mfaEnabled ? t('enabled') : t('disabled')}
        </Badge>
      </CardHeader>
      <CardContent className="space-y-4">
        {codes ? (
          <div className="sm:max-w-md">
            <RecoveryCodesStep
              codes={codes}
              onContinue={() => {
                setCodes(null);
                void queryClient.invalidateQueries({ queryKey: tenantKeys.me });
              }}
            />
          </div>
        ) : me.mfaEnabled ? (
          <p>{t('enabledIntro')}</p>
        ) : setup ? (
          <div className="space-y-4 sm:max-w-md">
            <p>{tl('intro')}</p>
            <TotpEnrollment secret={setup.secret} otpauthUri={setup.otpauthUri} />
            <TotpCodeForm
              submitLabel={tl('activate')}
              onSubmit={async (code) => {
                try {
                  const result = await accountApi.mfaActivate(code);
                  setSetup(null);
                  setCodes(result.recoveryCodes);
                  return null;
                } catch (e) {
                  return errorMessage(e);
                }
              }}
            />
          </div>
        ) : (
          <>
            <p>{t('intro')}</p>
            <Button variant="outline" disabled={start.isPending} onClick={() => start.mutate()}>
              {t('start')}
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function SessionsCard() {
  const t = useTranslations('account.sessions');
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const sessions = useQuery({ queryKey: tenantKeys.sessions, queryFn: accountApi.sessions });
  const refresh = () => queryClient.invalidateQueries({ queryKey: tenantKeys.sessions });
  const revoke = useMutation({
    mutationFn: accountApi.revokeSession,
    onSuccess: () => void refresh(),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const revokeOthers = useMutation({
    mutationFn: accountApi.revokeOtherSessions,
    onSuccess: () => {
      toast.success(t('othersRevoked'));
      void refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const others = sessions.data?.filter((s) => !s.current) ?? [];
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        {others.length > 0 && (
          <ConfirmDialog
            title={t('revokeOthersTitle')}
            description={t('revokeOthersIntro')}
            confirmLabel={t('revokeOthers')}
            destructive
            onConfirm={() => revokeOthers.mutateAsync()}
            trigger={(open) => (
              <Button variant="outline" size="sm" onClick={open}>
                {t('revokeOthers')}
              </Button>
            )}
          />
        )}
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {sessions.data?.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="space-y-0.5">
                <p className="flex items-center gap-2 text-foreground">
                  <span dir="ltr" className="max-w-md truncate text-sm">
                    {s.userAgent ?? t('unknownDevice')}
                  </span>
                  {s.current && <Badge tone="success">{t('current')}</Badge>}
                </p>
                <p className="text-xs">
                  {t('details', {
                    ip: s.ip ?? '—',
                    created: format.dateTime(s.createdAt),
                    seen: format.dateTime(s.lastSeenAt),
                  })}
                </p>
              </div>
              {!s.current && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={revoke.isPending}
                  onClick={() => revoke.mutate(s.id)}
                >
                  {t('revoke')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

export function AccountPage() {
  const t = useTranslations('account');
  const me = useTenantMe();
  return (
    <div className="space-y-6">
      <PageHeader title={t('title')} subtitle={`${me.displayName} · ${me.email}`} />
      <MfaCard />
      <PasswordCard />
      <SessionsCard />
      <NotificationPreferencesCard />
      <DelegationsCard />
      <DelegationsAdminCard />
    </div>
  );
}
