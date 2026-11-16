'use client';

import {
  CONNECTOR_IDENTIFIERS,
  CONNECTOR_TYPES,
  DATE_FORMATS,
  type IngestResult,
  PULL_AUTH_TYPES,
  type TimeConnector,
} from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Copy, KeyRound, Plus, Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { PageHeader, useFormatDate, useLabel } from '@/features/shared/ui';
import { useCompanies } from '@/features/training/sessions';
import {
  EmploymentPicker,
  LabelsFields,
  emptyLabels,
  labelsBody,
} from '@/features/training/shared';
import { Link, useRouter } from '@/i18n/navigation';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { timeApi, timeKeys } from './api';

const RUN_TONE = {
  SUCCESS: 'success',
  PARTIAL: 'warning',
  FAILED: 'destructive',
  SIMULATED: 'neutral',
} as const;
const list = (v: string) =>
  v
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

function ConnectorDialog({
  connector,
  onClose,
}: {
  connector: TimeConnector | null;
  onClose: (id?: string) => void;
}) {
  const t = useTranslations('time');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const companies = useCompanies();
  const m = connector?.mapping;
  const p = connector?.pull;
  const [v, setV] = useState({
    code: connector?.code ?? '',
    labels: emptyLabels(connector?.labels),
    type: connector?.type ?? ('PUSH_API' as TimeConnector['type']),
    identifier: connector?.identifier ?? ('BADGE' as TimeConnector['identifier']),
    companyId: connector?.company?.id ?? '',
    timezone: connector?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    isActive: connector?.isActive ?? true,
    // Envoi par API : CSV facultatif (décoché par défaut) ; fichier et API interrogée : toujours
    useMapping: !!m || (connector ? connector.type !== 'PUSH_API' : false),
    identifierField: m?.identifier ?? 'badge',
    timestampField: m?.timestamp ?? '',
    dateField: m?.date ?? '',
    timeField: m?.time ?? '',
    directionField: m?.direction ?? '',
    deviceField: m?.device ?? '',
    externalIdField: m?.externalId ?? '',
    dateFormat: m?.dateFormat ?? ('ISO' as (typeof DATE_FORMATS)[number]),
    inValues: (m?.inValues ?? ['IN', 'E', '1']).join(', '),
    outValues: (m?.outValues ?? ['OUT', 'S', '0']).join(', '),
    url: p?.url ?? 'https://',
    authType: p?.authType ?? ('BEARER' as (typeof PULL_AUTH_TYPES)[number]),
    username: p?.username ?? '',
    headerName: p?.headerName ?? '',
    sinceParam: p?.sinceParam ?? '',
    arrayPath: p?.arrayPath ?? '',
    intervalMinutes: p?.intervalMinutes ?? 15,
    secret: '',
  });
  const set = (patch: Partial<typeof v>) => setV({ ...v, ...patch });
  const needsMapping = v.type !== 'PUSH_API' || v.useMapping;
  const save = useMutation({
    mutationFn: () => {
      const mapping = needsMapping
        ? {
            identifier: v.identifierField,
            timestamp: v.timestampField || null,
            date: v.dateField || null,
            time: v.timeField || null,
            direction: v.directionField || null,
            device: v.deviceField || null,
            externalId: v.externalIdField || null,
            dateFormat: v.dateFormat,
            inValues: list(v.inValues),
            outValues: list(v.outValues),
          }
        : null;
      const pull =
        v.type === 'PULL_API'
          ? {
              url: v.url,
              authType: v.authType,
              username: v.username || null,
              headerName: v.headerName || null,
              sinceParam: v.sinceParam || null,
              arrayPath: v.arrayPath || null,
              intervalMinutes: v.intervalMinutes,
            }
          : null;
      const common = {
        labels: labelsBody(v.labels),
        identifier: v.identifier,
        companyId: v.companyId || null,
        timezone: v.timezone,
        mapping,
        ...(v.type === 'PULL_API' && { pull }),
        ...(v.secret && { secret: v.secret }),
        isActive: v.isActive,
      };
      return timeApi.saveConnector(
        connector?.id ?? null,
        connector ? common : { code: v.code, type: v.type, ...common },
      );
    },
    onSuccess: (c) => {
      void queryClient.invalidateQueries({ queryKey: timeKeys.connectors });
      queryClient.setQueryData(timeKeys.connector(c.id), c);
      toast.success(t('saved'));
      onClose(c.id);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const valid =
    v.labels.fr.trim() &&
    (connector || v.code.trim()) &&
    v.timezone.trim() &&
    (!needsMapping ||
      (v.identifierField.trim() &&
        (v.timestampField.trim() || (v.dateField.trim() && v.timeField.trim())))) &&
    (v.type !== 'PULL_API' || /^https?:\/\/.+/.test(v.url));
  const text = (id: string, key: keyof typeof v, label: string, hint?: string) => (
    <Field id={id} label={label} hint={hint}>
      <Input
        id={id}
        value={String(v[key])}
        maxLength={500}
        onChange={(e) => set({ [key]: e.target.value } as Partial<typeof v>)}
      />
    </Field>
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={connector ? connector.code : t('connectors.new')}
        description={t('connectors.intro')}
        closeLabel={tc('close')}
        className="max-w-3xl"
      >
        <div className="max-h-[65vh] space-y-4 overflow-y-auto pe-1">
          <div className="grid gap-3 sm:grid-cols-3">
            {!connector && (
              <Field id="cn-code" label={t('code')}>
                <Input
                  id="cn-code"
                  maxLength={30}
                  value={v.code}
                  onChange={(e) => set({ code: e.target.value })}
                />
              </Field>
            )}
            <Field id="cn-type" label={t('connectors.type')}>
              <Select
                id="cn-type"
                value={v.type}
                disabled={!!connector}
                onChange={(e) => set({ type: e.target.value as typeof v.type })}
              >
                {CONNECTOR_TYPES.map((x) => (
                  <option key={x} value={x}>
                    {t(`connectorType.${x}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="cn-identifier" label={t('connectors.identifier')}>
              <Select
                id="cn-identifier"
                value={v.identifier}
                onChange={(e) => set({ identifier: e.target.value as typeof v.identifier })}
              >
                {CONNECTOR_IDENTIFIERS.map((x) => (
                  <option key={x} value={x}>
                    {t(`identifier.${x}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="cn-company" label={t('connectors.company')}>
              <Select
                id="cn-company"
                value={v.companyId}
                onChange={(e) => set({ companyId: e.target.value })}
              >
                <option value="">{t('connectors.allCompanies')}</option>
                {(companies.data?.data ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} — {c.legalName}
                  </option>
                ))}
              </Select>
            </Field>
            {text('cn-tz', 'timezone', t('connectors.timezone'), t('connectors.timezoneHint'))}
            <label className="flex h-9 items-center gap-2 self-end text-sm">
              <input
                type="checkbox"
                checked={v.isActive}
                onChange={(e) => set({ isActive: e.target.checked })}
              />
              {t('active')}
            </label>
          </div>
          <LabelsFields id="cn-labels" value={v.labels} onChange={(labels) => set({ labels })} />
          {v.type === 'PUSH_API' && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={v.useMapping}
                onChange={(e) => set({ useMapping: e.target.checked })}
              />
              {t('connectors.acceptCsv')}
            </label>
          )}
          {needsMapping && (
            <fieldset className="space-y-3 rounded-lg border p-3">
              <legend className="px-1 text-sm font-semibold">
                {t(v.type === 'PULL_API' ? 'connectors.fields' : 'connectors.columns')}
              </legend>
              <div className="grid gap-3 sm:grid-cols-3">
                {text(
                  'cn-f-id',
                  'identifierField',
                  t(v.identifier === 'BADGE' ? 'connectors.badgeField' : 'connectors.numberField'),
                )}
                {text(
                  'cn-f-ts',
                  'timestampField',
                  t('connectors.timestampField'),
                  t('connectors.timestampHint'),
                )}
                <Field id="cn-f-format" label={t('connectors.dateFormat')}>
                  <Select
                    id="cn-f-format"
                    value={v.dateFormat}
                    onChange={(e) => set({ dateFormat: e.target.value as typeof v.dateFormat })}
                  >
                    {DATE_FORMATS.map((x) => (
                      <option key={x} value={x}>
                        {x}
                      </option>
                    ))}
                  </Select>
                </Field>
                {text('cn-f-date', 'dateField', t('connectors.dateField'))}
                {text('cn-f-time', 'timeField', t('connectors.timeField'))}
                {text('cn-f-dir', 'directionField', t('connectors.directionField'))}
                {text('cn-f-in', 'inValues', t('connectors.inValues'))}
                {text('cn-f-out', 'outValues', t('connectors.outValues'))}
                {text(
                  'cn-f-ext',
                  'externalIdField',
                  t('connectors.externalIdField'),
                  t('connectors.externalIdHint'),
                )}
                {text('cn-f-dev', 'deviceField', t('connectors.deviceField'))}
              </div>
            </fieldset>
          )}
          {v.type === 'PULL_API' && (
            <fieldset className="space-y-3 rounded-lg border p-3">
              <legend className="px-1 text-sm font-semibold">{t('connectors.api')}</legend>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="sm:col-span-3">
                  {text('cn-url', 'url', t('connectors.url'), t('connectors.urlHint'))}
                </div>
                <Field id="cn-auth" label={t('connectors.authType')}>
                  <Select
                    id="cn-auth"
                    value={v.authType}
                    onChange={(e) => set({ authType: e.target.value as typeof v.authType })}
                  >
                    {PULL_AUTH_TYPES.map((x) => (
                      <option key={x} value={x}>
                        {t(`authType.${x}`)}
                      </option>
                    ))}
                  </Select>
                </Field>
                {v.authType === 'BASIC' && text('cn-user', 'username', t('connectors.username'))}
                {v.authType === 'API_KEY' &&
                  text('cn-header', 'headerName', t('connectors.headerName'))}
                {v.authType !== 'NONE' && (
                  <Field
                    id="cn-secret"
                    label={t('connectors.secret')}
                    hint={connector?.hasSecret ? t('connectors.secretKept') : undefined}
                  >
                    <Input
                      id="cn-secret"
                      type="password"
                      autoComplete="new-password"
                      value={v.secret}
                      onChange={(e) => set({ secret: e.target.value })}
                    />
                  </Field>
                )}
                {text(
                  'cn-array',
                  'arrayPath',
                  t('connectors.arrayPath'),
                  t('connectors.arrayPathHint'),
                )}
                {text(
                  'cn-since',
                  'sinceParam',
                  t('connectors.sinceParam'),
                  t('connectors.sinceHint'),
                )}
                <Field id="cn-interval" label={t('connectors.interval')}>
                  <Input
                    id="cn-interval"
                    type="number"
                    min={5}
                    max={1440}
                    value={v.intervalMinutes}
                    onChange={(e) => set({ intervalMinutes: Number(e.target.value) })}
                  />
                </Field>
              </div>
            </fieldset>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onClose()}>
            {tc('cancel')}
          </Button>
          <Button disabled={!valid || save.isPending} onClick={() => save.mutate()}>
            {tc('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function BadgesCard() {
  const t = useTranslations('time');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const badges = useQuery({ queryKey: timeKeys.badges, queryFn: timeApi.badges });
  const [employment, setEmployment] = useState('');
  const [code, setCode] = useState('');
  const act = useMutation({
    mutationFn: (fn: () => Promise<unknown>) => fn(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: timeKeys.badges });
      setCode('');
      toast.success(t('saved'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('badges.title')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">{t('badges.intro')}</p>
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1">
            <EmploymentPicker
              id="bd-employee"
              value={employment}
              onChange={(id) => setEmployment(id)}
            />
          </div>
          <Field id="bd-code" label={t('badges.code')}>
            <Input
              id="bd-code"
              maxLength={100}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </Field>
          <Button
            disabled={!employment || !code.trim() || act.isPending}
            onClick={() =>
              act.mutate(() => timeApi.addBadge({ employmentId: employment, code: code.trim() }))
            }
          >
            {t('add')}
          </Button>
        </div>
        <ul className="divide-y text-sm">
          {(badges.data ?? []).map((b) => (
            <li key={b.id} className="flex items-center justify-between gap-2 py-1.5">
              <span>
                <code className="me-2 rounded bg-muted px-1.5">{b.code}</code>
                {b.person.displayName}
              </span>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => act.mutate(() => timeApi.deactivateBadge(b.id))}
              >
                {t('badges.deactivate')}
              </Button>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

export function ConnectorsPanel() {
  const t = useTranslations('time');
  const label = useLabel();
  const format = useFormatDate();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const connectors = useQuery({ queryKey: timeKeys.connectors, queryFn: timeApi.connectors });
  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button onClick={() => setOpen(true)}>
          <Plus aria-hidden />
          {t('connectors.new')}
        </Button>
      </div>
      {(connectors.data ?? []).length === 0 && (
        <p className="text-sm text-muted-foreground">{t('connectors.empty')}</p>
      )}
      <ul className="divide-y rounded-xl border bg-card">
        {(connectors.data ?? []).map((c) => (
          <li key={c.id}>
            <button
              type="button"
              className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3 text-start hover:bg-muted/50"
              onClick={() => router.push(`/app/time/connectors/${c.id}`)}
            >
              <span>
                <span className="block font-medium">{label(c.labels)}</span>
                <span className="block text-xs text-muted-foreground">
                  {c.code} · {t(`connectorType.${c.type}`)} · {t(`identifier.${c.identifier}`)}
                </span>
              </span>
              <span className="flex flex-wrap gap-1.5">
                {!c.isActive && <Badge>{t('inactive')}</Badge>}
                {c.lastRun && (
                  <Badge tone={RUN_TONE[c.lastRun.status]}>
                    {t(`runStatus.${c.lastRun.status}`)} · {format.dateTime(c.lastRun.at)}
                  </Badge>
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <BadgesCard />
      {open && (
        <ConnectorDialog
          connector={null}
          onClose={(id) => {
            setOpen(false);
            if (id) router.push(`/app/time/connectors/${id}`);
          }}
        />
      )}
    </div>
  );
}

function ResultSummary({ result }: { result: IngestResult }) {
  const t = useTranslations('time');
  return (
    <div className="space-y-1 rounded-md bg-muted/50 p-3 text-sm" role="status">
      <p>
        {t('connectors.result', {
          received: result.received,
          accepted: result.accepted,
          duplicates: result.duplicates,
          rejected: result.rejected.length,
        })}
      </p>
      {result.rejected.length > 0 && (
        <ul className="text-xs text-muted-foreground">
          {result.rejected.slice(0, 10).map((r) => (
            <li key={r.row}>
              {t('connectors.rejectedRow', { row: r.row, reason: t(`rejection.${r.reason}`) })}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ConnectorPage({ id }: { id: string }) {
  const t = useTranslations('time');
  const label = useLabel();
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const connector = useQuery({
    queryKey: timeKeys.connector(id),
    queryFn: () => timeApi.connector(id),
  });
  const runs = useQuery({ queryKey: timeKeys.runs(id), queryFn: () => timeApi.runs(id) });
  const [edit, setEdit] = useState(false);
  const [key, setKey] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<IngestResult | null>(null);
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: timeKeys.runs(id) });
    void queryClient.invalidateQueries({ queryKey: timeKeys.connector(id) });
  };
  const act = useMutation({
    mutationFn: (fn: () => Promise<IngestResult>) => fn(),
    onSuccess: (r) => {
      setResult(r);
      refresh();
    },
    onError: (e) => {
      toast.error(errorMessage(e));
      refresh();
    },
  });
  const issue = useMutation({
    mutationFn: () => timeApi.issueKey(id),
    onSuccess: (k) => {
      setKey(k.key);
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const c = connector.data;
  if (!c) return null;
  return (
    <div className="space-y-6">
      <Link
        href="/app/time?tab=connectors"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="size-4 rtl:rotate-180" />
        {t('title')}
      </Link>
      <PageHeader
        title={label(c.labels)}
        subtitle={`${c.code} · ${t(`connectorType.${c.type}`)} · ${t(`identifier.${c.identifier}`)} · ${c.timezone}`}
        actions={
          <Button variant="outline" onClick={() => setEdit(true)}>
            {t('edit')}
          </Button>
        }
      />
      {c.type === 'PUSH_API' && (
        <Card>
          <CardHeader>
            <CardTitle>{t('connectors.pushTitle')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p>{t('connectors.pushIntro')}</p>
            <code
              className="block break-all rounded-md border bg-muted/50 p-2 font-mono text-xs"
              dir="ltr"
            >
              POST {c.ingestUrl}
            </code>
            <ul className="list-disc space-y-1 ps-5 text-muted-foreground">
              <li>{t('connectors.pushAuth')}</li>
              <li>{t('connectors.pushSignature')}</li>
              <li>{t('connectors.pushBody')}</li>
            </ul>
            {key ? (
              <div className="space-y-2" role="status">
                <p className="font-medium">{t('connectors.keyOnce')}</p>
                <code
                  className="block break-all rounded-md border bg-muted/50 p-2 font-mono text-xs"
                  dir="ltr"
                  data-testid="ingest-key"
                >
                  {key}
                </code>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void navigator.clipboard.writeText(key)}
                >
                  <Copy aria-hidden />
                  {t('copy')}
                </Button>
              </div>
            ) : (
              <Button variant="outline" disabled={issue.isPending} onClick={() => issue.mutate()}>
                <KeyRound aria-hidden />
                {t(c.hasIngestKey ? 'connectors.renewKey' : 'connectors.issueKey')}
              </Button>
            )}
          </CardContent>
        </Card>
      )}
      {c.mapping && c.type !== 'PULL_API' && (
        <Card>
          <CardHeader>
            <CardTitle>{t('connectors.fileTitle')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p className="text-muted-foreground">{t('connectors.fileIntro')}</p>
            <input
              type="file"
              accept=".csv,.txt,.xlsx"
              aria-label={t('connectors.chooseFile')}
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null);
                setResult(null);
              }}
            />
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={!file || act.isPending}
                onClick={() => act.mutate(() => timeApi.uploadFile(id, file!, true))}
              >
                {t('connectors.simulate')}
              </Button>
              <Button
                disabled={!file || act.isPending}
                onClick={() => act.mutate(() => timeApi.uploadFile(id, file!, false))}
              >
                <Upload aria-hidden />
                {t('connectors.import')}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
      {c.type === 'PULL_API' && (
        <Card>
          <CardHeader>
            <CardTitle>{t('connectors.pullTitle')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p className="text-muted-foreground">
              {t('connectors.pullIntro', {
                url: c.pull?.url ?? '',
                minutes: c.pull?.intervalMinutes ?? 0,
              })}
            </p>
            <p className="text-muted-foreground">
              {t('connectors.cursor', { date: c.cursor ? format.dateTime(c.cursor) : '—' })}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={act.isPending}
                onClick={() => act.mutate(() => timeApi.pull(id, true))}
              >
                {t('connectors.test')}
              </Button>
              <Button
                disabled={act.isPending || !c.isActive}
                onClick={() => act.mutate(() => timeApi.pull(id, false))}
              >
                {t('connectors.pullNow')}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
      {result && <ResultSummary result={result} />}
      <Card>
        <CardHeader>
          <CardTitle>{t('connectors.runs')}</CardTitle>
        </CardHeader>
        <CardContent>
          {(runs.data ?? []).length === 0 && (
            <p className="text-sm text-muted-foreground">{t('connectors.noRun')}</p>
          )}
          <ul className="divide-y text-sm">
            {(runs.data ?? []).map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  {format.dateTime(r.startedAt)} · {t(`runKind.${r.kind}`)}
                  {r.fileName && ` · ${r.fileName}`}
                  {r.error && <span className="block text-xs text-destructive">{r.error}</span>}
                </span>
                <span className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">
                    {t('connectors.runCounts', {
                      accepted: r.accepted,
                      duplicates: r.duplicates,
                      rejected: r.rejected,
                    })}
                  </span>
                  <Badge tone={RUN_TONE[r.status]}>{t(`runStatus.${r.status}`)}</Badge>
                </span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
      {edit && <ConnectorDialog connector={c} onClose={() => setEdit(false)} />}
    </div>
  );
}
