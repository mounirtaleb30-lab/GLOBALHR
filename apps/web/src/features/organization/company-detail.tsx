'use client';

import {
  type CostCenter,
  type Establishment,
  createCostCenterSchema,
  createEstablishmentSchema,
  employeeNumberSettingsSchema,
  formatEmployeeNumber,
} from '@ghr/contracts';
import { employeeApi, employeeKeys } from '@/features/employee/api';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Pencil, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/form-controls';
import { PageHeader, useLabel } from '@/features/shared/ui';
import { useCan } from '@/features/tenant/session';
import { Link } from '@/i18n/navigation';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { orgApi, orgKeys } from './api';
import { CompanyDialog } from './company-dialog';
import {
  DateActionDialog,
  LabelsFields,
  PeriodBadge,
  PeriodText,
  TimezoneOptions,
  cleanLabels,
  toLabelsDraft,
  todayIso,
} from './org-ui';

const orNull = (v: string) => (v.trim() ? v.trim() : null);

function EstablishmentDialog({
  companyId,
  countryCode,
  timezone,
  establishment,
  onClose,
}: {
  companyId: string;
  countryCode: string;
  timezone: string;
  establishment?: Establishment;
  onClose: () => void;
}) {
  const t = useTranslations('organization.establishment');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [d, setD] = useState({
    code: establishment?.code ?? '',
    name: establishment?.name ?? '',
    addressLine1: establishment?.addressLine1 ?? '',
    addressLine2: establishment?.addressLine2 ?? '',
    postalCode: establishment?.postalCode ?? '',
    city: establishment?.city ?? '',
    timezone: establishment?.timezone ?? timezone,
    validFrom: establishment?.validFrom ?? todayIso(),
  });
  const [invalid, setInvalid] = useState<Set<string>>(new Set());
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      establishment
        ? orgApi.updateEstablishment(establishment.id, body)
        : orgApi.createEstablishment(body),
    onSuccess: () => {
      toast.success(establishment ? t('updated') : t('created'));
      void queryClient.invalidateQueries({ queryKey: orgKeys.establishments(companyId) });
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const submit = () => {
    const common = {
      name: d.name.trim(),
      addressLine1: orNull(d.addressLine1),
      addressLine2: orNull(d.addressLine2),
      postalCode: orNull(d.postalCode),
      city: orNull(d.city),
      timezone: d.timezone.trim(),
    };
    const body = establishment
      ? common
      : { ...common, companyId, code: d.code.trim(), countryCode, validFrom: d.validFrom };
    if (!establishment) {
      const parsed = createEstablishmentSchema.safeParse(body);
      if (!parsed.success) {
        setInvalid(new Set(parsed.error.issues.map((i) => String(i.path[0]))));
        return;
      }
    } else if (!common.name) {
      setInvalid(new Set(['name']));
      return;
    }
    save.mutate(body);
  };
  const err = (k: string) => (invalid.has(k) ? tc('invalidValue') : undefined);
  const text = (k: keyof typeof d, max: number, dir?: 'ltr') => (
    <Input
      id={`est-${k}`}
      dir={dir}
      maxLength={max}
      value={d[k]}
      onChange={(e) => setD({ ...d, [k]: e.target.value })}
    />
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={establishment ? t('editTitle') : t('createTitle')}
        closeLabel={tc('close')}
      >
        <form
          noValidate
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Field id="est-code" label={t('code')} error={err('code')}>
            <Input
              id="est-code"
              dir="ltr"
              className="font-mono"
              disabled={Boolean(establishment)}
              maxLength={30}
              value={d.code}
              onChange={(e) => setD({ ...d, code: e.target.value.toUpperCase() })}
            />
          </Field>
          <Field id="est-validFrom" label={t('validFrom')} error={err('validFrom')}>
            <Input
              id="est-validFrom"
              type="date"
              disabled={Boolean(establishment)}
              value={d.validFrom}
              onChange={(e) => setD({ ...d, validFrom: e.target.value })}
            />
          </Field>
          <Field id="est-name" label={t('name')} error={err('name')} className="sm:col-span-2">
            {text('name', 200)}
          </Field>
          <Field id="est-addressLine1" label={t('addressLine1')}>
            {text('addressLine1', 200)}
          </Field>
          <Field id="est-addressLine2" label={t('addressLine2')}>
            {text('addressLine2', 200)}
          </Field>
          <Field id="est-postalCode" label={t('postalCode')}>
            {text('postalCode', 20, 'ltr')}
          </Field>
          <Field id="est-city" label={t('city')}>
            {text('city', 100)}
          </Field>
          <Field id="est-timezone" label={t('timezone')} error={err('timezone')}>
            <Input
              id="est-timezone"
              dir="ltr"
              list="est-tz-list"
              value={d.timezone}
              onChange={(e) => setD({ ...d, timezone: e.target.value })}
            />
          </Field>
          <TimezoneOptions id="est-tz-list" />
          <div className="sm:col-span-2">
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                {tc('cancel')}
              </Button>
              <Button type="submit" disabled={save.isPending}>
                {establishment ? tc('save') : tc('create')}
              </Button>
            </DialogFooter>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CostCenterDialog({
  companyId,
  costCenter,
  onClose,
}: {
  companyId: string;
  costCenter?: CostCenter;
  onClose: () => void;
}) {
  const t = useTranslations('organization.costCenter');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [code, setCode] = useState(costCenter?.code ?? '');
  const [labels, setLabels] = useState(toLabelsDraft(costCenter?.labels));
  const [validFrom, setValidFrom] = useState(costCenter?.validFrom ?? todayIso());
  const [invalid, setInvalid] = useState(false);
  const save = useMutation({
    mutationFn: () =>
      costCenter
        ? orgApi.updateCostCenter(costCenter.id, { labels: cleanLabels(labels) })
        : orgApi.createCostCenter({
            companyId,
            code: code.trim(),
            labels: cleanLabels(labels),
            validFrom,
          }),
    onSuccess: () => {
      toast.success(costCenter ? t('updated') : t('created'));
      void queryClient.invalidateQueries({ queryKey: orgKeys.costCenters(companyId) });
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={costCenter ? t('editTitle') : t('createTitle')}
        closeLabel={tc('close')}
      >
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const ok = costCenter
              ? Boolean(cleanLabels(labels).fr)
              : createCostCenterSchema.safeParse({
                  companyId,
                  code: code.trim(),
                  labels: cleanLabels(labels),
                  validFrom,
                }).success;
            setInvalid(!ok);
            if (ok) save.mutate();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="cc-code" label={t('code')}>
              <Input
                id="cc-code"
                dir="ltr"
                className="font-mono"
                disabled={Boolean(costCenter)}
                maxLength={30}
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
              />
            </Field>
            <Field id="cc-from" label={t('validFrom')}>
              <Input
                id="cc-from"
                type="date"
                disabled={Boolean(costCenter)}
                value={validFrom}
                onChange={(e) => setValidFrom(e.target.value)}
              />
            </Field>
          </div>
          <LabelsFields id="cc-label" value={labels} onChange={setLabels} />
          {invalid && (
            <p role="alert" className="text-sm text-destructive">
              {tc('invalidValue')}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              {tc('cancel')}
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {costCenter ? tc('save') : tc('create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Matricules de la société (T5-04) : préfixe, nombre de chiffres, prochain numéro */
function NumberingCard({ companyId, manage }: { companyId: string; manage: boolean }) {
  const t = useTranslations('organization.numbering');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const settings = useQuery({
    queryKey: employeeKeys.numbering(companyId),
    queryFn: () => employeeApi.numbering(companyId),
  });
  const [draft, setDraft] = useState<{ prefix: string; padding: string; nextValue: string } | null>(
    null,
  );
  const save = useMutation({
    mutationFn: () =>
      employeeApi.updateNumbering(companyId, {
        prefix: draft!.prefix.toUpperCase(),
        padding: Number(draft!.padding),
        nextValue: Number(draft!.nextValue),
      }),
    onSuccess: (s) => {
      queryClient.setQueryData(employeeKeys.numbering(companyId), s);
      setDraft(null);
      toast.success(t('saved'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const s = settings.data;
  if (!s) return null;
  return (
    <Card role="region" aria-label={t('title')}>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        {manage && !draft && (
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              setDraft({
                prefix: s.prefix,
                padding: String(s.padding),
                nextValue: String(s.nextValue),
              })
            }
          >
            {tc('edit')}
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        <p>
          {t('next')}{' '}
          <code dir="ltr" className="font-mono text-foreground">
            {formatEmployeeNumber(s, s.nextValue)}
          </code>
        </p>
        <p className="text-xs">{t('intro')}</p>
        {draft && (
          <form
            noValidate
            className="grid gap-3 sm:grid-cols-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (
                employeeNumberSettingsSchema.safeParse({
                  prefix: draft.prefix.toUpperCase(),
                  padding: Number(draft.padding),
                  nextValue: Number(draft.nextValue),
                }).success
              ) {
                save.mutate();
              } else toast.error(tc('invalidValue'));
            }}
          >
            <Field id="num-prefix" label={t('prefix')}>
              <Input
                id="num-prefix"
                dir="ltr"
                maxLength={10}
                value={draft.prefix}
                onChange={(e) => setDraft({ ...draft, prefix: e.target.value.toUpperCase() })}
              />
            </Field>
            <Field id="num-padding" label={t('padding')}>
              <Input
                id="num-padding"
                type="number"
                min={1}
                max={12}
                value={draft.padding}
                onChange={(e) => setDraft({ ...draft, padding: e.target.value })}
              />
            </Field>
            <Field id="num-next" label={t('nextValue')}>
              <Input
                id="num-next"
                type="number"
                min={1}
                value={draft.nextValue}
                onChange={(e) => setDraft({ ...draft, nextValue: e.target.value })}
              />
            </Field>
            <div className="flex items-end gap-2">
              <Button type="submit" size="sm" disabled={save.isPending}>
                {tc('save')}
              </Button>
              <Button variant="outline" size="sm" onClick={() => setDraft(null)}>
                {tc('cancel')}
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

export function CompanyDetailPage({ id }: { id: string }) {
  const t = useTranslations('organization');
  const tc = useTranslations('common');
  const tco = useTranslations('companies');
  const can = useCan();
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const manage = can('organization.company:manage');
  const [editing, setEditing] = useState(false);
  const [establishment, setEstablishment] = useState<Establishment | 'new' | null>(null);
  const [costCenter, setCostCenter] = useState<CostCenter | 'new' | null>(null);
  const company = useQuery({
    queryKey: orgKeys.company(id),
    queryFn: () => orgApi.company(id),
    staleTime: 0,
  });
  const canReadStructure = can('organization.structure:read');
  const establishments = useQuery({
    queryKey: orgKeys.establishments(id),
    queryFn: () => orgApi.establishments(id),
    enabled: canReadStructure,
  });
  const costCenters = useQuery({
    queryKey: orgKeys.costCenters(id),
    queryFn: () => orgApi.costCenters(id),
    enabled: canReadStructure,
  });

  if (company.isPending) return <p className="text-sm text-muted-foreground">{tc('loading')}</p>;
  if (company.error)
    return (
      <p role="alert" className="text-sm text-destructive">
        {errorMessage(company.error)}
      </p>
    );
  const c = company.data;
  const refresh = () => queryClient.invalidateQueries({ queryKey: orgKeys.all });
  const close = (fn: (date: string) => Promise<unknown>, done: string) => (date: string) =>
    fn(date)
      .then(() => {
        toast.success(done);
        void refresh();
        void queryClient.invalidateQueries({ queryKey: ['tenant', 'companies'] });
      })
      .catch((e: unknown) => {
        toast.error(errorMessage(e));
        throw e;
      });

  const info: [string, string | null][] = [
    [t('company.country'), c.countryCode],
    [t('company.currency'), c.currencyCode],
    [t('company.timezone'), c.timezone],
    [t('company.tradeName'), c.tradeName],
    [t('company.registrationNumber'), c.registrationNumber],
    [t('company.taxId'), c.taxId],
    [t('company.socialSecurityNumber'), c.socialSecurityNumber],
  ];

  return (
    <div className="space-y-6">
      <Link
        href="/app/companies"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="size-4 rtl:rotate-180" />
        {tco('title')}
      </Link>
      <PageHeader
        title={c.legalName}
        subtitle={c.code}
        actions={
          manage && (
            <>
              <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
                <Pencil aria-hidden />
                {tc('edit')}
              </Button>
              {c.validTo ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    orgApi
                      .updateCompany(c.id, { validTo: null })
                      .then(() => {
                        toast.success(t('company.reopened'));
                        void refresh();
                      })
                      .catch((e: unknown) => toast.error(errorMessage(e)))
                  }
                >
                  {t('company.reopen')}
                </Button>
              ) : (
                <DateActionDialog
                  title={t('company.closeTitle')}
                  description={t('company.closeIntro')}
                  confirmLabel={t('close')}
                  dateLabel={t('closeDate')}
                  destructive
                  onConfirm={close(
                    (date) => orgApi.updateCompany(c.id, { validTo: date }),
                    t('company.closed'),
                  )}
                  trigger={(open) => (
                    <Button variant="outline" size="sm" onClick={open}>
                      {t('close')}
                    </Button>
                  )}
                />
              )}
            </>
          )
        }
      />
      <Card>
        <CardContent className="grid gap-4 pt-5 sm:grid-cols-4">
          <div className="space-y-1">
            <p className="text-xs uppercase tracking-wide">{tc('status')}</p>
            <PeriodBadge validFrom={c.validFrom} validTo={c.validTo} />
            <PeriodText validFrom={c.validFrom} validTo={c.validTo} />
          </div>
          {info.map(([k, v]) => (
            <div key={k} className="space-y-1">
              <p className="text-xs uppercase tracking-wide">{k}</p>
              <p dir="auto" className="text-foreground">
                {v ?? tc('none')}
              </p>
            </div>
          ))}
        </CardContent>
      </Card>

      <NumberingCard companyId={c.id} manage={manage} />

      {canReadStructure && (
        <Card>
          <CardHeader>
            <CardTitle>{t('establishment.title')}</CardTitle>
            {manage && !c.validTo && (
              <Button variant="outline" size="sm" onClick={() => setEstablishment('new')}>
                <Plus aria-hidden />
                {t('establishment.create')}
              </Button>
            )}
          </CardHeader>
          <CardContent>
            {establishments.data?.length === 0 && <p>{t('establishment.empty')}</p>}
            <ul className="divide-y">
              {establishments.data?.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="space-y-0.5">
                    <p className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                      {e.name}
                      <code className="text-xs">{e.code}</code>
                      <PeriodBadge validFrom={e.validFrom} validTo={e.validTo} />
                    </p>
                    <p className="text-xs">
                      {[e.addressLine1, e.postalCode, e.city].filter(Boolean).join(', ') ||
                        tc('none')}
                    </p>
                    <PeriodText validFrom={e.validFrom} validTo={e.validTo} />
                  </div>
                  {manage && (
                    <div className="flex gap-2">
                      <Button variant="outline" size="sm" onClick={() => setEstablishment(e)}>
                        {tc('edit')}
                      </Button>
                      {!e.validTo && (
                        <DateActionDialog
                          title={t('establishment.closeTitle')}
                          description={t('establishment.closeIntro', { name: e.name })}
                          confirmLabel={t('close')}
                          dateLabel={t('closeDate')}
                          destructive
                          onConfirm={close(
                            (date) => orgApi.updateEstablishment(e.id, { validTo: date }),
                            t('establishment.closed'),
                          )}
                          trigger={(open) => (
                            <Button variant="outline" size="sm" onClick={open}>
                              {t('close')}
                            </Button>
                          )}
                        />
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {canReadStructure && (
        <Card>
          <CardHeader>
            <CardTitle>{t('costCenter.title')}</CardTitle>
            {manage && !c.validTo && (
              <Button variant="outline" size="sm" onClick={() => setCostCenter('new')}>
                <Plus aria-hidden />
                {t('costCenter.create')}
              </Button>
            )}
          </CardHeader>
          <CardContent>
            {costCenters.data?.length === 0 && <p>{t('costCenter.empty')}</p>}
            <ul className="divide-y">
              {costCenters.data?.map((cc) => (
                <li key={cc.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="space-y-0.5">
                    <p className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                      {label(cc.labels, cc.code)}
                      <code className="text-xs">{cc.code}</code>
                      <PeriodBadge validFrom={cc.validFrom} validTo={cc.validTo} />
                    </p>
                    <PeriodText validFrom={cc.validFrom} validTo={cc.validTo} />
                  </div>
                  {manage && (
                    <div className="flex gap-2">
                      <Button variant="outline" size="sm" onClick={() => setCostCenter(cc)}>
                        {tc('edit')}
                      </Button>
                      {!cc.validTo && (
                        <DateActionDialog
                          title={t('costCenter.closeTitle')}
                          description={t('costCenter.closeIntro')}
                          confirmLabel={t('close')}
                          dateLabel={t('closeDate')}
                          destructive
                          onConfirm={close(
                            (date) => orgApi.updateCostCenter(cc.id, { validTo: date }),
                            t('costCenter.closed'),
                          )}
                          trigger={(open) => (
                            <Button variant="outline" size="sm" onClick={open}>
                              {t('close')}
                            </Button>
                          )}
                        />
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {editing && (
        <CompanyDialog
          open
          company={c}
          onClose={() => setEditing(false)}
          onSaved={(updated) => queryClient.setQueryData(orgKeys.company(id), updated)}
        />
      )}
      {establishment && (
        <EstablishmentDialog
          companyId={c.id}
          countryCode={c.countryCode}
          timezone={c.timezone}
          establishment={establishment === 'new' ? undefined : establishment}
          onClose={() => setEstablishment(null)}
        />
      )}
      {costCenter && (
        <CostCenterDialog
          companyId={c.id}
          costCenter={costCenter === 'new' ? undefined : costCenter}
          onClose={() => setCostCenter(null)}
        />
      )}
    </div>
  );
}
