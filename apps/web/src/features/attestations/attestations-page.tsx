'use client';

import {
  ATTESTATION_CATEGORIES,
  type AttestationRequest,
  type AttestationTemplate,
  type EmployeeSummary,
  HR_ATTESTATION_VARIABLE_CODES,
  HR_ATTESTATION_VARIABLES,
  type IssuedAttestation,
} from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileText, PackagePlus, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { employeeApi, employeeKeys } from '@/features/employee/api';
import { PageHeader, useFormatDate, useLabel } from '@/features/shared/ui';
import { useCan } from '@/features/tenant/session';
import { api, apiBlob } from '@/lib/api-client';
import { saveAs } from '@/lib/save-file';
import { useApiErrorMessage } from '@/lib/use-api-error';

const A = '/api/v1/attestations';
const keys = {
  all: ['tenant', 'attestations'] as const,
  templates: ['tenant', 'attestations', 'templates'] as const,
  mine: ['tenant', 'attestations', 'me'] as const,
  requests: (status: string) => ['tenant', 'attestations', 'requests', status] as const,
  documents: ['tenant', 'attestations', 'documents'] as const,
};
const STATUS_TONE = {
  PENDING: 'warning',
  ISSUED: 'success',
  REJECTED: 'destructive',
  CANCELLED: 'neutral',
} as const;
const thisYear = () => new Date().getUTCFullYear();

function useRefresh() {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: keys.all });
}

/** Télécharge un PDF produit par une requête POST (délivrance) ou GET */
async function downloadPdf(path: string, body?: object) {
  const { blob, fileName } = await apiBlob(path, body ? { method: 'POST', body } : {});
  saveAs(blob, fileName || 'document.pdf');
}

function YearField({
  id,
  value,
  onChange,
}: {
  id: string;
  value: number;
  onChange: (y: number) => void;
}) {
  const t = useTranslations('attestations');
  return (
    <Field id={id} label={t('year')}>
      <Select id={id} value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {[thisYear(), thisYear() - 1, thisYear() - 2].map((y) => (
          <option key={y} value={y}>
            {y}
          </option>
        ))}
      </Select>
    </Field>
  );
}

// ---- Mes documents -------------------------------------------------------------------------------
function Mine() {
  const t = useTranslations('attestations');
  const label = useLabel();
  const { dateTime } = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const refresh = useRefresh();
  const templates = useQuery({
    queryKey: keys.templates,
    queryFn: () => api<AttestationTemplate[]>(`${A}/templates`),
  });
  const mine = useQuery({
    queryKey: keys.mine,
    queryFn: () =>
      api<{ documents: IssuedAttestation[]; requests: AttestationRequest[] }>(`${A}/me`),
  });
  const [language, setLanguage] = useState<'fr' | 'en'>('fr');
  const [year, setYear] = useState(thisYear() - 1);
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (key: string, fn: () => Promise<unknown>, success: string) => {
    setBusy(key);
    try {
      await fn();
      refresh();
      toast.success(success);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  const active = (templates.data ?? []).filter((x) => x.isActive);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>{t('available')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="am-lang" label={t('language')}>
              <Select
                id="am-lang"
                value={language}
                onChange={(e) => setLanguage(e.target.value as 'fr' | 'en')}
              >
                <option value="fr">Français</option>
                <option value="en">English</option>
              </Select>
            </Field>
            <YearField id="am-year" value={year} onChange={setYear} />
          </div>
          {templates.data && active.length === 0 && (
            <p className="text-muted-foreground">{t('noTemplate')}</p>
          )}
          <ul className="divide-y rounded-xl border">
            {active.map((x) => {
              const body = { templateId: x.id, language, ...(x.needsYear && { year }) };
              return (
                <li
                  key={x.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
                >
                  <span>
                    <span className="block font-medium">{label(x.labels)}</span>
                    <span className="block text-xs text-muted-foreground">
                      {x.selfService ? t('instant') : t('onRequest')}
                    </span>
                  </span>
                  {x.selfService ? (
                    <Button
                      size="sm"
                      disabled={busy === x.id}
                      onClick={() =>
                        void run(x.id, () => downloadPdf(`${A}/me/issue`, body), t('issued'))
                      }
                    >
                      <Download aria-hidden />
                      {t('get')}
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy === x.id}
                      onClick={() =>
                        void run(
                          x.id,
                          () => api(`${A}/me/requests`, { method: 'POST', body }),
                          t('requested'),
                        )
                      }
                    >
                      {t('request')}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t('myDocuments')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          {(mine.data?.requests ?? [])
            .filter((r) => r.status === 'PENDING' || r.status === 'REJECTED')
            .map((r) => (
              <div
                key={r.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2"
              >
                <span>
                  {label(r.template.labels)} ·{' '}
                  <Badge tone={STATUS_TONE[r.status]}>{t(`status.${r.status}`)}</Badge>
                  {r.decisionComment && (
                    <span className="block text-xs text-muted-foreground">{r.decisionComment}</span>
                  )}
                </span>
                {r.canCancel && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      void run(
                        r.id,
                        () => api(`${A}/requests/${r.id}/cancel`, { method: 'POST' }),
                        t('saved'),
                      )
                    }
                  >
                    {t('cancel')}
                  </Button>
                )}
              </div>
            ))}
          {mine.data && mine.data.documents.length === 0 && (
            <p className="text-muted-foreground">{t('noDocument')}</p>
          )}
          <ul className="divide-y rounded-xl border">
            {(mine.data?.documents ?? []).map((d) => (
              <li
                key={d.id}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2"
              >
                <span>
                  <span className="block font-medium">{label(d.template.labels)}</span>
                  <span className="block text-xs text-muted-foreground">
                    {d.reference} · {dateTime(d.issuedAt)}
                  </span>
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    void run(d.id, () => downloadPdf(`${A}/documents/${d.id}/pdf`), t('downloaded'))
                  }
                >
                  <Download aria-hidden />
                  {t('download')}
                </Button>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}

// ---- Délivrer (RH) ---------------------------------------------------------------------------------
function Issue() {
  const t = useTranslations('attestations');
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const refresh = useRefresh();
  const templates = useQuery({
    queryKey: keys.templates,
    queryFn: () => api<AttestationTemplate[]>(`${A}/templates`),
  });
  const [q, setQ] = useState('');
  const [person, setPerson] = useState<EmployeeSummary | null>(null);
  const search = useQuery({
    queryKey: employeeKeys.list({ q, picker: 'attestation' }),
    queryFn: () => employeeApi.list({ q, status: 'ACTIVE' }),
    enabled: q.trim().length >= 2 && !person,
  });
  const [templateId, setTemplateId] = useState('');
  const [language, setLanguage] = useState<'fr' | 'en'>('fr');
  const [year, setYear] = useState(thisYear() - 1);
  const [busy, setBusy] = useState(false);
  const template = (templates.data ?? []).find((x) => x.id === templateId);
  const issue = async () => {
    if (!person?.employment || !template) return;
    setBusy(true);
    try {
      await downloadPdf(`${A}/issue`, {
        employmentId: person.employment.id,
        templateId,
        language,
        ...(template.needsYear && { year }),
      });
      refresh();
      toast.success(t('issued'));
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('issueTitle')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {person ? (
          <p className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{person.displayName}</span>
            <Button size="sm" variant="ghost" onClick={() => setPerson(null)}>
              {t('change')}
            </Button>
          </p>
        ) : (
          <>
            <Field id="ai-search" label={t('searchEmployee')}>
              <Input
                id="ai-search"
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            </Field>
            <ul className="max-h-48 divide-y overflow-y-auto rounded-md border">
              {(search.data?.data ?? [])
                .filter((e) => e.employment)
                .map((e) => (
                  <li key={e.id}>
                    <button
                      type="button"
                      className="w-full px-3 py-2 text-start hover:bg-muted"
                      onClick={() => setPerson(e)}
                    >
                      {e.displayName}{' '}
                      <span className="text-xs text-muted-foreground">
                        {e.employment!.employeeNumber}
                      </span>
                    </button>
                  </li>
                ))}
            </ul>
          </>
        )}
        <div className="grid gap-3 sm:grid-cols-3">
          <Field id="ai-template" label={t('document')}>
            <Select
              id="ai-template"
              value={templateId}
              onChange={(e) => setTemplateId(e.target.value)}
            >
              <option value="">{t('choose')}</option>
              {(templates.data ?? [])
                .filter((x) => x.isActive)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {label(x.labels)}
                  </option>
                ))}
            </Select>
          </Field>
          <Field id="ai-lang" label={t('language')}>
            <Select
              id="ai-lang"
              value={language}
              onChange={(e) => setLanguage(e.target.value as 'fr' | 'en')}
            >
              <option value="fr">Français</option>
              <option value="en">English</option>
            </Select>
          </Field>
          {template?.needsYear && <YearField id="ai-year" value={year} onChange={setYear} />}
        </div>
        {template?.sensitivity === 'C3' && (
          <p className="text-xs text-warning">{t('confidential')}</p>
        )}
        <Button disabled={busy || !person || !template} onClick={() => void issue()}>
          <FileText aria-hidden />
          {t('issue')}
        </Button>
      </CardContent>
    </Card>
  );
}

function Requests() {
  const t = useTranslations('attestations');
  const label = useLabel();
  const { dateTime } = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const refresh = useRefresh();
  const [status, setStatus] = useState('PENDING');
  const [rejecting, setRejecting] = useState<AttestationRequest | null>(null);
  const [comment, setComment] = useState('');
  const requests = useQuery({
    queryKey: keys.requests(status),
    queryFn: () => api<AttestationRequest[]>(`${A}/requests${status ? `?status=${status}` : ''}`),
  });
  const decide = useMutation({
    mutationFn: (v: { id: string; decision: 'ISSUE' | 'REJECT'; comment?: string }) =>
      api<AttestationRequest>(`${A}/requests/${v.id}/decide`, {
        method: 'POST',
        body: { decision: v.decision, comment: v.comment ?? null },
      }),
    onSuccess: () => {
      refresh();
      setRejecting(null);
      setComment('');
      toast.success(t('saved'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-end justify-between gap-2">
        <CardTitle>{t('requestsTitle')}</CardTitle>
        <Field id="ar-status" label={t('statusLabel')}>
          <Select id="ar-status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">{t('all')}</option>
            {(['PENDING', 'ISSUED', 'REJECTED', 'CANCELLED'] as const).map((s) => (
              <option key={s} value={s}>
                {t(`status.${s}`)}
              </option>
            ))}
          </Select>
        </Field>
      </CardHeader>
      <CardContent className="text-sm">
        {requests.data && requests.data.length === 0 && (
          <p className="text-muted-foreground">{t('noRequest')}</p>
        )}
        <ul className="divide-y rounded-xl border">
          {(requests.data ?? []).map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <span>
                <span className="block font-medium">
                  {r.person.displayName} · {label(r.template.labels)}
                  {r.year && ` ${r.year}`}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {dateTime(r.requestedAt)}
                  {r.comment && ` · ${r.comment}`}
                </span>
              </span>
              <span className="flex items-center gap-2">
                <Badge tone={STATUS_TONE[r.status]}>{t(`status.${r.status}`)}</Badge>
                {r.canDecide && (
                  <>
                    <Button
                      size="sm"
                      disabled={decide.isPending}
                      onClick={() => decide.mutate({ id: r.id, decision: 'ISSUE' })}
                    >
                      {t('issue')}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setRejecting(r)}>
                      {t('reject')}
                    </Button>
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
      </CardContent>
      {rejecting && (
        <Dialog open onOpenChange={(o) => !o && setRejecting(null)}>
          <DialogContent title={t('rejectTitle')} closeLabel={t('cancel')}>
            <Field id="ar-comment" label={t('rejectReason')}>
              <Textarea
                id="ar-comment"
                rows={3}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
              />
            </Field>
            <DialogFooter>
              <Button
                disabled={!comment.trim() || decide.isPending}
                onClick={() =>
                  decide.mutate({ id: rejecting.id, decision: 'REJECT', comment: comment.trim() })
                }
              >
                {t('reject')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </Card>
  );
}

function Registry() {
  const t = useTranslations('attestations');
  const label = useLabel();
  const { dateTime } = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const documents = useQuery({
    queryKey: keys.documents,
    queryFn: () => api<IssuedAttestation[]>(`${A}/documents`),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('registryTitle')}</CardTitle>
      </CardHeader>
      <CardContent className="text-sm">
        {documents.data && documents.data.length === 0 && (
          <p className="text-muted-foreground">{t('noDocument')}</p>
        )}
        {(documents.data ?? []).length > 0 && (
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full">
              <caption className="sr-only">{t('registryTitle')}</caption>
              <thead className="border-b bg-muted/50 text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-start font-medium">{t('reference')}</th>
                  <th className="px-3 py-2 text-start font-medium">{t('person')}</th>
                  <th className="px-3 py-2 text-start font-medium">{t('document')}</th>
                  <th className="px-3 py-2 text-start font-medium">{t('issuedAt')}</th>
                  <th className="px-3 py-2">
                    <span className="sr-only">{t('download')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {(documents.data ?? []).map((d) => (
                  <tr key={d.id} className="border-t">
                    <td className="px-3 py-2 font-mono text-xs">{d.reference}</td>
                    <td className="px-3 py-2">{d.person.displayName}</td>
                    <td className="px-3 py-2">
                      {label(d.template.labels)}
                      {d.selfService && (
                        <Badge tone="neutral" className="ms-2">
                          {t('selfServiceShort')}
                        </Badge>
                      )}
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {dateTime(d.issuedAt)} · {d.issuedBy}
                    </td>
                    <td className="px-3 py-2 text-end">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          void downloadPdf(`${A}/documents/${d.id}/pdf`).catch((e: unknown) =>
                            toast.error(errorMessage(e)),
                          )
                        }
                      >
                        <Download aria-hidden />
                        <span className="sr-only">{t('download')}</span>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ---- Modèles (paramétrage) ---------------------------------------------------------------------
function TemplateDialog({
  template,
  onClose,
}: {
  template: AttestationTemplate | null;
  onClose: () => void;
}) {
  const t = useTranslations('attestations');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const refresh = useRefresh();
  const [code, setCode] = useState(template?.code ?? '');
  const [name, setName] = useState(template?.labels['fr'] ?? '');
  const [nameEn, setNameEn] = useState(template?.labels['en'] ?? '');
  const [category, setCategory] = useState(template?.category ?? 'OTHER');
  const [title, setTitle] = useState(template?.bodies.fr.title ?? '');
  const [body, setBody] = useState(template?.bodies.fr.body ?? '');
  const [titleEn, setTitleEn] = useState(template?.bodies.en?.title ?? '');
  const [bodyEn, setBodyEn] = useState(template?.bodies.en?.body ?? '');
  const [selfService, setSelfService] = useState(template?.selfService ?? false);
  const [needsYear, setNeedsYear] = useState(template?.needsYear ?? false);
  const [signatoryName, setSignatoryName] = useState(template?.signatoryName ?? '');
  const [signatoryTitle, setSignatoryTitle] = useState(template?.signatoryTitle ?? '');
  const [isActive, setIsActive] = useState(template?.isActive ?? true);
  const save = useMutation({
    mutationFn: () => {
      const payload = {
        labels: { fr: name.trim(), ...(nameEn.trim() && { en: nameEn.trim() }) },
        category,
        bodies: {
          fr: { title: title.trim(), body: body.trim() },
          ...(titleEn.trim() &&
            bodyEn.trim() && { en: { title: titleEn.trim(), body: bodyEn.trim() } }),
        },
        selfService,
        needsYear,
        signatoryName: signatoryName.trim() || null,
        signatoryTitle: signatoryTitle.trim() || null,
        isActive,
      };
      return template
        ? api(`${A}/templates/${template.id}`, { method: 'PATCH', body: payload })
        : api(`${A}/templates`, { method: 'POST', body: { code, ...payload } });
    },
    onSuccess: () => {
      refresh();
      toast.success(t('saved'));
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const insert = (variable: string) => setBody(`${body}{{${variable}}}`);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-w-3xl"
        title={
          template
            ? t('editTemplate', { name: template.labels['fr'] ?? template.code })
            : t('newTemplate')
        }
        closeLabel={tc('close')}
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <Field id="at-code" label={t('code')}>
            <Input
              id="at-code"
              dir="ltr"
              value={code}
              disabled={!!template}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
            />
          </Field>
          <Field id="at-name" label={t('nameFr')}>
            <Input id="at-name" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field id="at-name-en" label={t('nameEn')}>
            <Input id="at-name-en" value={nameEn} onChange={(e) => setNameEn(e.target.value)} />
          </Field>
          <Field id="at-category" label={t('category')}>
            <Select
              id="at-category"
              value={category}
              onChange={(e) => setCategory(e.target.value as typeof category)}
            >
              {ATTESTATION_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {t(`categories.${c}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="at-sign-name" label={t('signatoryName')}>
            <Input
              id="at-sign-name"
              value={signatoryName}
              onChange={(e) => setSignatoryName(e.target.value)}
            />
          </Field>
          <Field id="at-sign-title" label={t('signatoryTitle')}>
            <Input
              id="at-sign-title"
              value={signatoryTitle}
              onChange={(e) => setSignatoryTitle(e.target.value)}
            />
          </Field>
        </div>
        <Field id="at-title" label={t('titleFr')}>
          <Input id="at-title" value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field id="at-body" label={t('bodyFr')} hint={t('bodyHint')}>
          <Textarea id="at-body" rows={8} value={body} onChange={(e) => setBody(e.target.value)} />
        </Field>
        <details className="text-xs">
          <summary className="cursor-pointer font-medium">{t('variables')}</summary>
          <ul className="mt-2 flex flex-wrap gap-1">
            {HR_ATTESTATION_VARIABLE_CODES.map((v) => (
              <li key={v}>
                <button
                  type="button"
                  className="rounded-full border px-2 py-0.5 font-mono hover:bg-muted"
                  onClick={() => insert(v)}
                  title={t('sensitivity', { level: HR_ATTESTATION_VARIABLES[v] })}
                >
                  {v}
                  {HR_ATTESTATION_VARIABLES[v] === 'C3' && ' · C3'}
                </button>
              </li>
            ))}
          </ul>
        </details>
        <details className="text-sm">
          <summary className="cursor-pointer font-medium">{t('english')}</summary>
          <div className="mt-2 space-y-3">
            <Field id="at-title-en" label={t('titleEn')}>
              <Input
                id="at-title-en"
                value={titleEn}
                onChange={(e) => setTitleEn(e.target.value)}
              />
            </Field>
            <Field id="at-body-en" label={t('bodyEn')}>
              <Textarea
                id="at-body-en"
                rows={6}
                value={bodyEn}
                onChange={(e) => setBodyEn(e.target.value)}
              />
            </Field>
          </div>
        </details>
        <div className="flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={selfService}
              onChange={(e) => setSelfService(e.target.checked)}
            />
            {t('selfService')}
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={needsYear}
              onChange={(e) => setNeedsYear(e.target.checked)}
            />
            {t('needsYear')}
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
            />
            {t('active')}
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            disabled={
              save.isPending ||
              !name.trim() ||
              title.trim().length < 2 ||
              body.trim().length < 10 ||
              (!template && code.length < 2)
            }
            onClick={() => save.mutate()}
          >
            {tc('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Templates() {
  const t = useTranslations('attestations');
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const refresh = useRefresh();
  const templates = useQuery({
    queryKey: keys.templates,
    queryFn: () => api<AttestationTemplate[]>(`${A}/templates`),
  });
  const [editing, setEditing] = useState<AttestationTemplate | 'new' | null>(null);
  const install = useMutation({
    mutationFn: () => api(`${A}/templates/install`, { method: 'POST' }),
    onSuccess: () => {
      refresh();
      toast.success(t('installed'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>{t('templatesTitle')}</CardTitle>
        <span className="flex gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={install.isPending}
            onClick={() => install.mutate()}
          >
            <PackagePlus aria-hidden />
            {t('install')}
          </Button>
          <Button size="sm" onClick={() => setEditing('new')}>
            <Plus aria-hidden />
            {t('newTemplate')}
          </Button>
        </span>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted-foreground">{t('templatesIntro')}</p>
        <ul className="divide-y rounded-xl border">
          {(templates.data ?? []).map((x) => (
            <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <span>
                <span className="block font-medium">{label(x.labels)}</span>
                <span className="flex flex-wrap gap-1 text-xs text-muted-foreground">
                  {x.code} · v{x.version} · {t(`categories.${x.category}`)} ·{' '}
                  {x.languages.join(', ')}
                </span>
              </span>
              <span className="flex flex-wrap items-center gap-1">
                {x.sensitivity === 'C3' && <Badge tone="warning">{t('confidentialShort')}</Badge>}
                {x.selfService && <Badge tone="brand">{t('selfServiceShort')}</Badge>}
                {!x.isActive && <Badge>{t('inactive')}</Badge>}
                <Button size="sm" variant="outline" onClick={() => setEditing(x)}>
                  {t('edit')}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      </CardContent>
      {editing && (
        <TemplateDialog
          template={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </Card>
  );
}

/** Attestations et documents RH (ADR-076) */
export function AttestationsPage() {
  const t = useTranslations('attestations');
  const can = useCan();
  const tab = useSearchParams().get('tab');
  const issue = can('employee.attestation:issue');
  const tabs = [
    { key: 'mine', show: true, node: <Mine /> },
    { key: 'issue', show: issue, node: <Issue /> },
    { key: 'requests', show: issue, node: <Requests /> },
    { key: 'registry', show: issue, node: <Registry /> },
    { key: 'templates', show: can('employee.attestation:manage'), node: <Templates /> },
  ].filter((x) => x.show);
  const initial = tabs.some((x) => x.key === tab) ? tab! : 'mine';
  return (
    <div className="space-y-6">
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      <Tabs defaultValue={initial} key={`${tabs.length}-${initial}`}>
        <TabsList>
          {tabs.map((x) => (
            <TabsTrigger key={x.key} value={x.key}>
              {t(`tabs.${x.key}`)}
            </TabsTrigger>
          ))}
        </TabsList>
        {tabs.map((x) => (
          <TabsContent key={x.key} value={x.key} className="pt-4">
            {x.node}
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}
