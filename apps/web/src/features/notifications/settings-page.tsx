'use client';

import {
  type EmailLogEntry,
  EMAIL_STATUSES,
  type EmailStatus,
  type Locale,
  NOTIFICATION_CATEGORIES,
  type NotificationTemplate,
  SUPPORTED_LOCALES,
  notificationTemplateIssues,
} from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { Eye, Info, Mail, RotateCcw, Send } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { DataTable } from '@/components/ui/data-table';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { PageHeader, useFormatDate } from '@/features/shared/ui';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { notificationKeys, notificationsApi } from './api';
import { MailServerTab } from './mail-server-tab';

/** Clé de message d'un événement (les points imbriqueraient les messages) */
export const eventKey = (eventType: string) => eventType.replace(/\./g, '_');

const STATUS_TONE: Record<EmailStatus, 'neutral' | 'success' | 'destructive' | 'warning'> = {
  QUEUED: 'warning',
  SENT: 'success',
  FAILED: 'destructive',
  CANCELLED: 'neutral',
};

/** Paramétrage des notifications du client (ADR-066) */
export function NotificationSettingsPage() {
  const t = useTranslations('notifications.admin');
  const settings = useQuery({
    queryKey: notificationKeys.settings,
    queryFn: notificationsApi.settings,
  });
  return (
    <div className="space-y-6">
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      {settings.data && (
        <p className="flex items-start gap-2 rounded-lg border bg-muted/40 p-3 text-sm">
          <Mail aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          {settings.data.ownServer ? t('delivery.OWN') : t(`delivery.${settings.data.delivery}`)}
        </p>
      )}
      <Tabs defaultValue="texts">
        <TabsList>
          <TabsTrigger value="texts">{t('tabs.texts')}</TabsTrigger>
          <TabsTrigger value="reminders">{t('tabs.reminders')}</TabsTrigger>
          <TabsTrigger value="server">{t('tabs.server')}</TabsTrigger>
          <TabsTrigger value="log">{t('tabs.log')}</TabsTrigger>
        </TabsList>
        <TabsContent value="texts" className="pt-4">
          <TemplatesTab />
        </TabsContent>
        <TabsContent value="reminders" className="pt-4">
          <RemindersTab />
        </TabsContent>
        <TabsContent value="server" className="pt-4">
          <MailServerTab />
        </TabsContent>
        <TabsContent value="log" className="pt-4">
          <EmailLogTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function TemplatesTab() {
  const t = useTranslations('notifications');
  const templates = useQuery({
    queryKey: notificationKeys.templates,
    queryFn: notificationsApi.templates,
  });
  const [editing, setEditing] = useState<NotificationTemplate | null>(null);
  const byCategory = useMemo(
    () =>
      NOTIFICATION_CATEGORIES.map((category) => ({
        category,
        items: (templates.data ?? []).filter((x) => x.category === category),
      })).filter((g) => g.items.length),
    [templates.data],
  );
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t('admin.textsIntro')}</p>
      {byCategory.map((group) => (
        <Card key={group.category}>
          <CardHeader>
            <CardTitle>{t(`categories.${group.category}`)}</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-y">
              {group.items.map((item) => {
                const customized = item.texts.filter((x) => x.customized).map((x) => x.locale);
                return (
                  <li
                    key={item.eventType}
                    className="flex flex-wrap items-center justify-between gap-3 py-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <p className="text-sm font-medium">
                        {t(`events.${eventKey(item.eventType)}`)}
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {customized.length > 0 && (
                          <Badge tone="success">
                            {t('admin.customized', {
                              locales: customized.join(', ').toUpperCase(),
                            })}
                          </Badge>
                        )}
                        {item.emailOnly && <Badge tone="neutral">{t('admin.emailOnly')}</Badge>}
                        {item.mandatory && <Badge tone="warning">{t('admin.mandatory')}</Badge>}
                      </div>
                    </div>
                    <Button variant="outline" size="sm" onClick={() => setEditing(item)}>
                      {t('admin.edit')}
                    </Button>
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
      ))}
      <TemplateDialog
        template={editing}
        onClose={() => setEditing(null)}
        onSaved={(next) => setEditing(next)}
      />
    </div>
  );
}

function TemplateDialog({
  template,
  onClose,
  onSaved,
}: {
  template: NotificationTemplate | null;
  onClose: () => void;
  onSaved: (t: NotificationTemplate) => void;
}) {
  const t = useTranslations('notifications');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [locale, setLocale] = useState<Locale>('fr');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [preview, setPreview] = useState<string | null>(null);
  const focused = useRef<'title' | 'body'>('body');
  const titleRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  const current = template?.texts.find((x) => x.locale === locale);
  useEffect(() => {
    setTitle(current?.title ?? '');
    setBody(current?.body ?? '');
    setPreview(null);
  }, [current?.title, current?.body, template?.eventType, locale]);

  const issues = template
    ? [
        ...notificationTemplateIssues(title, template.variables).map((i) => ({
          ...i,
          field: 'title',
        })),
        ...notificationTemplateIssues(body, template.variables).map((i) => ({
          ...i,
          field: 'body',
        })),
      ]
    : [];
  const multiline = /[\r\n]/.test(title);

  const apply = (next: NotificationTemplate) => {
    queryClient.setQueryData<NotificationTemplate[]>(notificationKeys.templates, (all) =>
      all?.map((x) => (x.eventType === next.eventType ? next : x)),
    );
    onSaved(next);
  };
  const save = useMutation({
    mutationFn: () => notificationsApi.saveTemplate(template!.eventType, locale, { title, body }),
    onSuccess: (next) => {
      apply(next);
      toast.success(t('admin.saved'));
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const reset = useMutation({
    mutationFn: () => notificationsApi.resetTemplate(template!.eventType, locale),
    onSuccess: (next) => {
      apply(next);
      toast.success(t('admin.resetDone'));
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const show = useMutation({
    mutationFn: () =>
      notificationsApi.preview({ eventType: template!.eventType, locale, title, body }),
    onSuccess: (p) => setPreview(p.html),
    onError: (error) => toast.error(errorMessage(error)),
  });

  const insert = (variable: string) => {
    const token = `{{${variable}}}`;
    const field = focused.current === 'title' ? titleRef.current : bodyRef.current;
    const value = focused.current === 'title' ? title : body;
    const start = field?.selectionStart ?? value.length;
    const end = field?.selectionEnd ?? value.length;
    const next = value.slice(0, start) + token + value.slice(end);
    if (focused.current === 'title') setTitle(next);
    else setBody(next);
    requestAnimationFrame(() => {
      field?.focus();
      field?.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const dir = locale === 'ar' ? 'rtl' : 'ltr';
  return (
    <Dialog open={template !== null} onOpenChange={(open) => !open && onClose()}>
      {template && (
        <DialogContent
          title={t(`events.${eventKey(template.eventType)}`)}
          description={t('admin.editIntro')}
          closeLabel={tc('close')}
          className="max-w-3xl"
        >
          <Tabs value={locale} onValueChange={(v) => setLocale(v as Locale)}>
            <TabsList>
              {SUPPORTED_LOCALES.map((l) => (
                <TabsTrigger key={l} value={l}>
                  {t(`admin.locales.${l}`)}
                  {template.texts.find((x) => x.locale === l)?.customized ? ' •' : ''}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <div className="space-y-4 pt-2">
            <Field
              id="notif-title"
              label={t('admin.fieldTitle')}
              hint={t('admin.fieldTitleHint')}
              error={multiline ? t('admin.singleLine') : undefined}
            >
              <Input
                id="notif-title"
                ref={titleRef}
                dir={dir}
                value={title}
                maxLength={200}
                onFocus={() => (focused.current = 'title')}
                onChange={(e) => setTitle(e.target.value)}
              />
            </Field>
            <Field id="notif-body" label={t('admin.fieldBody')} hint={t('admin.fieldBodyHint')}>
              <Textarea
                id="notif-body"
                ref={bodyRef}
                dir={dir}
                rows={9}
                value={body}
                maxLength={4000}
                onFocus={() => (focused.current = 'body')}
                onChange={(e) => setBody(e.target.value)}
              />
            </Field>
            <div className="space-y-2">
              <p className="text-sm font-medium">{t('admin.variables')}</p>
              <div className="flex flex-wrap gap-1.5">
                {template.variables.map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => insert(v)}
                    className="rounded-md border bg-muted/50 px-2 py-1 text-xs hover:bg-muted"
                    title={`{{${v}}}`}
                  >
                    {t(`variables.${v}`)}
                  </button>
                ))}
              </div>
              <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                <span>
                  {t('admin.syntax')} <code dir="ltr">{'{{variable}}'}</code> ·{' '}
                  <code dir="ltr">{'{{#variable}}…{{/variable}}'}</code>
                </span>
              </p>
            </div>
            {issues.length > 0 && (
              <ul className="space-y-1 rounded-lg border border-destructive/40 bg-destructive-soft p-3 text-sm text-destructive">
                {issues.map((i, n) => (
                  <li key={n}>
                    {t(`admin.issues.${i.code}`, {
                      field: t(i.field === 'title' ? 'admin.fieldTitle' : 'admin.fieldBody'),
                      variable: i.variable ?? '',
                    })}
                  </li>
                ))}
              </ul>
            )}
            {preview && (
              <div className="space-y-1.5">
                <p className="text-sm font-medium">{t('admin.previewTitle')}</p>
                <iframe
                  title={t('admin.previewTitle')}
                  sandbox=""
                  srcDoc={preview}
                  className="h-96 w-full rounded-lg border bg-white"
                />
              </div>
            )}
          </div>
          <DialogFooter>
            {current?.customized && (
              <Button variant="ghost" disabled={reset.isPending} onClick={() => reset.mutate()}>
                <RotateCcw aria-hidden />
                {t('admin.reset')}
              </Button>
            )}
            <Button
              variant="outline"
              disabled={issues.length > 0 || multiline || show.isPending}
              onClick={() => show.mutate()}
            >
              <Eye aria-hidden />
              {t('admin.preview')}
            </Button>
            <Button
              disabled={
                issues.length > 0 || multiline || !title.trim() || !body.trim() || save.isPending
              }
              onClick={() => save.mutate()}
            >
              {tc('save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}

function RemindersTab() {
  const t = useTranslations('notifications.admin');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const settings = useQuery({
    queryKey: notificationKeys.settings,
    queryFn: notificationsApi.settings,
  });
  const [form, setForm] = useState({ reminderAfterDays: 2, reminderRepeatDays: 2, reminderMax: 3 });
  useEffect(() => {
    if (settings.data) {
      setForm({
        reminderAfterDays: settings.data.reminderAfterDays,
        reminderRepeatDays: settings.data.reminderRepeatDays,
        reminderMax: settings.data.reminderMax,
      });
    }
  }, [settings.data]);
  const save = useMutation({
    mutationFn: () => notificationsApi.saveSettings(form),
    onSuccess: (data) => {
      queryClient.setQueryData(notificationKeys.settings, data);
      toast.success(t('remindersSaved'));
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const run = useMutation({
    mutationFn: notificationsApi.runReminders,
    onSuccess: (r) => toast.success(t('remindersSent', { count: r.reminders })),
    onError: (error) => toast.error(errorMessage(error)),
  });
  const number = (key: keyof typeof form, min: number, max: number) => (
    <Input
      id={`reminder-${key}`}
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      value={form[key]}
      onChange={(e) => setForm((f) => ({ ...f, [key]: Number(e.target.value) }))}
    />
  );
  const off = form.reminderAfterDays === 0;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('remindersTitle')}</CardTitle>
        <p className="text-sm text-muted-foreground">{t('remindersIntro')}</p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field id="reminder-reminderAfterDays" label={t('afterDays')} hint={t('afterDaysHint')}>
            {number('reminderAfterDays', 0, 30)}
          </Field>
          <Field id="reminder-reminderRepeatDays" label={t('repeatDays')}>
            {number('reminderRepeatDays', 1, 30)}
          </Field>
          <Field id="reminder-reminderMax" label={t('maxReminders')}>
            {number('reminderMax', 1, 10)}
          </Field>
        </div>
        <p className="text-sm text-muted-foreground">
          {off
            ? t('remindersOff')
            : t('remindersSummary', {
                after: form.reminderAfterDays,
                repeat: form.reminderRepeatDays,
                max: form.reminderMax,
              })}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button disabled={save.isPending} onClick={() => save.mutate()}>
            {tc('save')}
          </Button>
          <Button variant="outline" disabled={run.isPending || off} onClick={() => run.mutate()}>
            <Send aria-hidden />
            {t('runNow')}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function EmailLogTab() {
  const t = useTranslations('notifications');
  const tc = useTranslations('common');
  const format = useFormatDate();
  const [status, setStatus] = useState<EmailStatus | ''>('');
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const cursor = cursors.at(-1);
  const page = useQuery({
    queryKey: [...notificationKeys.emails(status), cursor ?? ''],
    queryFn: () => notificationsApi.emails(status, cursor),
  });
  const columns: ColumnDef<EmailLogEntry, unknown>[] = [
    {
      header: t('admin.log.date'),
      cell: ({ row }) => format.dateTime(row.original.createdAt),
    },
    {
      header: t('admin.log.recipient'),
      cell: ({ row }) => (
        <span className="block min-w-0">
          <span className="block">{row.original.recipientName ?? '—'}</span>
          <span className="block text-xs text-muted-foreground" dir="ltr">
            {row.original.toAddress}
          </span>
        </span>
      ),
    },
    {
      header: t('admin.log.event'),
      cell: ({ row }) => t(`events.${eventKey(row.original.eventType)}`),
    },
    {
      header: t('admin.log.status'),
      cell: ({ row }) => (
        <span className="space-y-1">
          <Badge tone={STATUS_TONE[row.original.status]}>
            {t(`admin.log.statuses.${row.original.status}`)}
          </Badge>
          {row.original.lastError && (
            <span
              className="block max-w-xs truncate text-xs text-muted-foreground"
              title={row.original.lastError}
            >
              {row.original.lastError}
            </span>
          )}
        </span>
      ),
    },
    {
      header: t('admin.log.sentAt'),
      cell: ({ row }) => format.dateTime(row.original.sentAt),
    },
  ];
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{t('admin.log.intro')}</p>
      <div className="max-w-xs">
        <Field id="email-status" label={t('admin.log.status')}>
          <Select
            id="email-status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as EmailStatus | '');
              setCursors([undefined]);
            }}
          >
            <option value="">{t('admin.log.allStatuses')}</option>
            {EMAIL_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`admin.log.statuses.${s}`)}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <DataTable
        columns={columns}
        data={page.data?.data ?? []}
        loading={page.isLoading}
        loadingLabel={tc('loading')}
        emptyLabel={t('admin.log.empty')}
        caption={t('admin.tabs.log')}
        pagination={{
          hasPrevious: cursors.length > 1,
          hasNext: !!page.data?.page.nextCursor,
          onPrevious: () => setCursors((c) => c.slice(0, -1)),
          onNext: () => setCursors((c) => [...c, page.data?.page.nextCursor ?? undefined]),
          labels: { previous: tc('previous'), next: tc('next') },
        }}
      />
    </div>
  );
}
