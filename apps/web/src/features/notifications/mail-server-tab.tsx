'use client';

import {
  MAIL_SERVER_PORTS,
  MAIL_SERVER_SECURITY,
  type MailServer,
  type MailServerSecurity,
  type SaveMailServer,
} from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Power, PowerOff, Send, Trash2, XCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { ConfirmDialog, useFormatDate } from '@/features/shared/ui';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { notificationKeys, notificationsApi } from './api';

interface Form {
  host: string;
  port: number;
  security: MailServerSecurity;
  username: string;
  password: string;
  fromAddress: string;
  fromName: string;
  replyTo: string;
}

const EMPTY: Form = {
  host: '',
  port: 587,
  security: 'STARTTLS',
  username: '',
  password: '',
  fromAddress: '',
  fromName: '',
  replyTo: '',
};

const formOf = (s: MailServer): Form => ({
  host: s.host ?? '',
  port: s.port ?? 587,
  security: s.security ?? 'STARTTLS',
  username: s.username ?? '',
  password: '',
  fromAddress: s.fromAddress ?? '',
  fromName: s.fromName ?? '',
  replyTo: s.replyTo ?? '',
});

/**
 * Serveur d'envoi propre au client (ADR-084) : réglages, test d'envoi à soi-même, activation
 * après un test réussi. Le mot de passe enregistré n'est jamais affiché.
 */
export function MailServerTab() {
  const t = useTranslations('notifications.admin.server');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const { dateTime } = useFormatDate();
  const queryClient = useQueryClient();
  const server = useQuery({
    queryKey: notificationKeys.mailServer,
    queryFn: notificationsApi.mailServer,
  });
  const [form, setForm] = useState<Form>(EMPTY);
  useEffect(() => {
    if (server.data) setForm(formOf(server.data));
  }, [server.data]);

  const apply = (data: MailServer) => {
    queryClient.setQueryData(notificationKeys.mailServer, data);
    void queryClient.invalidateQueries({ queryKey: notificationKeys.settings });
  };
  const onError = (error: unknown) => toast.error(errorMessage(error));

  const save = useMutation({
    mutationFn: () => {
      const body: SaveMailServer = {
        host: form.host.trim(),
        port: form.port,
        security: form.security,
        username: form.username.trim() || null,
        fromAddress: form.fromAddress.trim(),
        fromName: form.fromName.trim() || null,
        replyTo: form.replyTo.trim() || null,
        ...(form.password ? { password: form.password } : {}),
      };
      return notificationsApi.saveMailServer(body);
    },
    onSuccess: (data) => {
      apply(data);
      toast.success(data.lastTest ? t('saved') : t('savedTestNext'));
    },
    onError,
  });
  const test = useMutation({
    mutationFn: notificationsApi.testMailServer,
    onSuccess: (data) => {
      apply(data);
      if (data.lastTest?.ok) toast.success(t('testOk'));
      else toast.error(t(`failures.${data.lastTest?.failure ?? 'UNKNOWN'}`));
    },
    onError,
  });
  const enable = useMutation({
    mutationFn: notificationsApi.enableMailServer,
    onSuccess: (data) => {
      apply(data);
      toast.success(t('enabledToast'));
    },
    onError,
  });
  const disable = useMutation({
    mutationFn: notificationsApi.disableMailServer,
    onSuccess: (data) => {
      apply(data);
      toast.success(t('disabledToast'));
    },
    onError,
  });

  const data = server.data;
  if (!data) return null;
  if (!data.allowed) {
    return <p className="rounded-lg border bg-muted/40 p-3 text-sm">{t('notAllowed')}</p>;
  }

  const set = <K extends keyof Form>(key: K, value: Form[K]) =>
    setForm((f) => ({ ...f, [key]: value }));
  const dirty = JSON.stringify(form) !== JSON.stringify(formOf(data));
  const needsPassword = !!form.username.trim() && !data.hasPassword && !form.password;
  const canSave =
    !!form.host.trim() && !!form.fromAddress.trim() && !needsPassword && !save.isPending;
  const busy = save.isPending || test.isPending || enable.isPending || disable.isPending;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>{t('title')}</CardTitle>
            {data.configured && (
              <Badge tone={data.enabled ? 'success' : 'neutral'}>
                {data.enabled ? t('statusOn') : t('statusOff')}
              </Badge>
            )}
          </div>
          <p className="text-sm text-muted-foreground">{t('intro')}</p>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
            <Field id="mail-host" label={t('host')} hint={t('hostHint')}>
              <Input
                id="mail-host"
                autoComplete="off"
                spellCheck={false}
                placeholder="smtp.example.com"
                value={form.host}
                onChange={(e) => set('host', e.target.value)}
              />
            </Field>
            <Field id="mail-port" label={t('port')}>
              <Select
                id="mail-port"
                value={form.port}
                onChange={(e) => {
                  const port = Number(e.target.value);
                  set('port', port);
                  set('security', port === 465 ? 'TLS' : 'STARTTLS');
                }}
              >
                {MAIL_SERVER_PORTS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="mail-security" label={t('security')}>
              <Select
                id="mail-security"
                value={form.security}
                onChange={(e) => set('security', e.target.value as MailServerSecurity)}
              >
                {MAIL_SERVER_SECURITY.map((s) => (
                  <option key={s} value={s}>
                    {t(`securityOptions.${s}`)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="mail-username" label={t('username')} hint={t('usernameHint')}>
              <Input
                id="mail-username"
                autoComplete="off"
                spellCheck={false}
                value={form.username}
                onChange={(e) => set('username', e.target.value)}
              />
            </Field>
            <Field
              id="mail-password"
              label={t('password')}
              hint={data.hasPassword ? t('passwordKept') : undefined}
              error={needsPassword ? t('passwordRequired') : undefined}
            >
              <Input
                id="mail-password"
                type="password"
                autoComplete="new-password"
                disabled={!form.username.trim()}
                placeholder={data.hasPassword ? '••••••••' : ''}
                value={form.password}
                onChange={(e) => set('password', e.target.value)}
              />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field id="mail-from" label={t('fromAddress')} hint={t('fromAddressHint')}>
              <Input
                id="mail-from"
                type="email"
                autoComplete="off"
                placeholder="rh@example.com"
                value={form.fromAddress}
                onChange={(e) => set('fromAddress', e.target.value)}
              />
            </Field>
            <Field id="mail-from-name" label={t('fromName')} hint={t('fromNameHint')}>
              <Input
                id="mail-from-name"
                maxLength={100}
                value={form.fromName}
                onChange={(e) => set('fromName', e.target.value)}
              />
            </Field>
            <Field id="mail-reply-to" label={t('replyTo')} hint={t('replyToHint')}>
              <Input
                id="mail-reply-to"
                type="email"
                autoComplete="off"
                value={form.replyTo}
                onChange={(e) => set('replyTo', e.target.value)}
              />
            </Field>
          </div>
          {data.enabled && dirty && <p className="text-sm text-warning">{t('changeDisables')}</p>}
          <div className="flex flex-wrap gap-2">
            <Button disabled={!canSave || !dirty || busy} onClick={() => save.mutate()}>
              {tc('save')}
            </Button>
            {data.configured && (
              <ConfirmDialog
                trigger={(open) => (
                  <Button variant="outline" disabled={busy} onClick={open}>
                    <Trash2 aria-hidden />
                    {t('remove')}
                  </Button>
                )}
                title={t('removeTitle')}
                description={t('removeDescription')}
                confirmLabel={t('remove')}
                destructive
                onConfirm={() =>
                  notificationsApi.removeMailServer().then(apply, (error: unknown) => {
                    onError(error);
                    throw error;
                  })
                }
              />
            )}
          </div>
        </CardContent>
      </Card>

      {data.configured && (
        <Card>
          <CardHeader>
            <CardTitle>{t('stepsTitle')}</CardTitle>
            <p className="text-sm text-muted-foreground">{t('stepsIntro')}</p>
          </CardHeader>
          <CardContent className="space-y-4">
            {data.lastTest ? (
              <div role="status" className="flex items-start gap-2 rounded-lg border p-3 text-sm">
                {data.lastTest.ok ? (
                  <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
                ) : (
                  <XCircle aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
                )}
                <div className="min-w-0 space-y-1">
                  <p className="font-medium">
                    {data.lastTest.ok
                      ? t('lastTestOk', { at: dateTime(data.lastTest.at) })
                      : t('lastTestFailed', { at: dateTime(data.lastTest.at) })}
                  </p>
                  {!data.lastTest.ok && (
                    <>
                      <p>{t(`failures.${data.lastTest.failure ?? 'UNKNOWN'}`)}</p>
                      {data.lastTest.detail && (
                        <p className="break-words font-mono text-xs text-muted-foreground">
                          {data.lastTest.detail}
                        </p>
                      )}
                    </>
                  )}
                </div>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">{t('notTested')}</p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={busy || dirty} onClick={() => test.mutate()}>
                <Send aria-hidden />
                {test.isPending ? t('testing') : t('test')}
              </Button>
              {data.enabled ? (
                <Button variant="outline" disabled={busy} onClick={() => disable.mutate()}>
                  <PowerOff aria-hidden />
                  {t('disable')}
                </Button>
              ) : (
                <Button
                  disabled={busy || dirty || !data.lastTest?.ok}
                  onClick={() => enable.mutate()}
                >
                  <Power aria-hidden />
                  {t('enable')}
                </Button>
              )}
            </div>
            {dirty && <p className="text-xs text-muted-foreground">{t('saveFirst')}</p>}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
