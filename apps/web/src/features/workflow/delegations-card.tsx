'use client';

import type { DelegationDto } from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { ConfirmDialog, useFormatDate } from '@/features/shared/ui';
import { useCan, useTenantMe } from '@/features/tenant/session';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { delegationApi, delegationKeys } from './api';

const STATUS_TONE = {
  ACTIVE: 'success',
  UPCOMING: 'warning',
  ENDED: 'neutral',
  REVOKED: 'neutral',
} as const;

const todayIso = () => new Date().toISOString().slice(0, 10);
/** Début du jour local → instant ISO ; la fin est exclue (lendemain du dernier jour) */
const startOf = (day: string) => new Date(`${day}T00:00:00`).toISOString();
const dayAfter = (day: string) => {
  const d = new Date(`${day}T00:00:00`);
  d.setDate(d.getDate() + 1);
  return d.toISOString();
};

/** Recherche d'un compte actif par son nom (2 caractères au moins) */
function UserPicker({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (id: string) => void;
}) {
  const t = useTranslations('delegations');
  const [q, setQ] = useState('');
  const term = q.trim();
  const candidates = useQuery({
    queryKey: delegationKeys.candidates(term),
    queryFn: () => delegationApi.candidates(term),
    enabled: term.length >= 2,
  });
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <Field id={`${id}-search`} label={t('search', { field: label })}>
        <Input
          id={`${id}-search`}
          value={q}
          placeholder={t('searchPlaceholder')}
          onChange={(e) => {
            setQ(e.target.value);
            onChange('');
          }}
        />
      </Field>
      <Field id={id} label={label}>
        <Select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">
            {term.length < 2 ? t('typeToSearch') : candidates.isPending ? '…' : t('choose')}
          </option>
          {candidates.data?.map((u) => (
            <option key={u.id} value={u.id}>
              {u.displayName}
            </option>
          ))}
        </Select>
      </Field>
    </div>
  );
}

function CreateDialog({ forOthers, onClose }: { forOthers: boolean; onClose: () => void }) {
  const t = useTranslations('delegations');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [d, setD] = useState({
    fromUserId: '',
    toUserId: '',
    from: todayIso(),
    to: todayIso(),
    reason: '',
  });
  const [invalid, setInvalid] = useState(false);
  const create = useMutation({
    mutationFn: () =>
      delegationApi.create({
        ...(forOthers ? { fromUserId: d.fromUserId } : {}),
        toUserId: d.toUserId,
        startsAt: startOf(d.from),
        endsAt: dayAfter(d.to),
        ...(d.reason.trim() ? { reason: d.reason.trim() } : {}),
      }),
    onSuccess: () => {
      toast.success(t('created'));
      void queryClient.invalidateQueries({ queryKey: ['tenant', 'delegations'] });
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-w-2xl"
        title={forOthers ? t('createForTitle') : t('createTitle')}
        description={t('createIntro')}
        closeLabel={tc('close')}
      >
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const ok =
              Boolean(d.toUserId) && (!forOthers || Boolean(d.fromUserId)) && d.from <= d.to;
            setInvalid(!ok);
            if (ok) create.mutate();
          }}
        >
          {forOthers && (
            <UserPicker
              id="dlg-from"
              label={t('from')}
              value={d.fromUserId}
              onChange={(fromUserId) => setD({ ...d, fromUserId })}
            />
          )}
          <UserPicker
            id="dlg-to"
            label={t('to')}
            value={d.toUserId}
            onChange={(toUserId) => setD({ ...d, toUserId })}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="dlg-start" label={t('startsOn')}>
              <Input
                id="dlg-start"
                type="date"
                value={d.from}
                onChange={(e) => setD({ ...d, from: e.target.value })}
              />
            </Field>
            <Field id="dlg-end" label={t('endsOn')} hint={t('endsOnHint')}>
              <Input
                id="dlg-end"
                type="date"
                value={d.to}
                onChange={(e) => setD({ ...d, to: e.target.value })}
              />
            </Field>
          </div>
          <Field id="dlg-reason" label={t('reason')}>
            <Input
              id="dlg-reason"
              maxLength={500}
              value={d.reason}
              onChange={(e) => setD({ ...d, reason: e.target.value })}
            />
          </Field>
          <p className="text-xs text-muted-foreground">{t('rules')}</p>
          {invalid && (
            <p role="alert" className="text-sm text-destructive">
              {t('incomplete')}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              {tc('cancel')}
            </Button>
            <Button type="submit" disabled={create.isPending}>
              {t('create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DelegationList({ rows, empty }: { rows: DelegationDto[]; empty: string }) {
  const t = useTranslations('delegations');
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  if (rows.length === 0) return <p className="text-sm">{empty}</p>;
  return (
    <ul className="divide-y">
      {rows.map((d) => (
        <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <span className="space-y-0.5">
            <span className="flex flex-wrap items-center gap-2 text-sm text-foreground">
              {t('fromTo', { from: d.from.displayName, to: d.to.displayName })}
              <Badge tone={STATUS_TONE[d.status]}>{t(`status.${d.status}`)}</Badge>
            </span>
            <span className="block text-xs">
              {t('period', {
                from: format.dateTime(d.startsAt),
                to: format.dateTime(d.endsAt),
              })}
              {d.reason ? ` · ${d.reason}` : ''}
            </span>
          </span>
          {(d.status === 'ACTIVE' || d.status === 'UPCOMING') && (
            <ConfirmDialog
              title={t('revokeTitle')}
              description={t('revokeIntro')}
              confirmLabel={t('revoke')}
              destructive
              onConfirm={() =>
                delegationApi
                  .revoke(d.id)
                  .then(() =>
                    queryClient.invalidateQueries({ queryKey: ['tenant', 'delegations'] }),
                  )
                  .catch((e: unknown) => {
                    toast.error(errorMessage(e));
                    throw e;
                  })
              }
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
  );
}

/**
 * Délégations (T3-11) : confier ses validations pendant une absence. Le délégataire traite
 * les tâches « pour le compte de » ; jamais une demande qui le concerne.
 */
export function DelegationsCard() {
  const t = useTranslations('delegations');
  const tc = useTranslations('common');
  const me = useTenantMe();
  const errorMessage = useApiErrorMessage();
  const [creating, setCreating] = useState(false);
  const mine = useQuery({ queryKey: delegationKeys.mine, queryFn: delegationApi.mine });
  const given = mine.data?.filter((d) => d.from.id === me.id) ?? [];
  const received = mine.data?.filter((d) => d.to.id === me.id) ?? [];
  return (
    <Card role="region" aria-label={t('title')}>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <Button variant="outline" size="sm" onClick={() => setCreating(true)}>
          <Plus aria-hidden />
          {t('create')}
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-xs">{t('intro')}</p>
        {mine.error && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(mine.error)}
          </p>
        )}
        {mine.isPending ? (
          <p className="text-sm text-muted-foreground">{tc('loading')}</p>
        ) : (
          <>
            <section aria-label={t('given')} className="space-y-1">
              <h3 className="text-xs font-semibold uppercase tracking-wide">{t('given')}</h3>
              <DelegationList rows={given} empty={t('emptyGiven')} />
            </section>
            <section aria-label={t('received')} className="space-y-1">
              <h3 className="text-xs font-semibold uppercase tracking-wide">{t('received')}</h3>
              <DelegationList rows={received} empty={t('emptyReceived')} />
            </section>
          </>
        )}
      </CardContent>
      {creating && <CreateDialog forOthers={false} onClose={() => setCreating(false)} />}
    </Card>
  );
}

/** Administration : toutes les délégations, création pour un absent (jamais à son profit) */
export function DelegationsAdminCard() {
  const t = useTranslations('delegations');
  const tc = useTranslations('common');
  const can = useCan();
  const errorMessage = useApiErrorMessage();
  const [creating, setCreating] = useState(false);
  const allowed = can('iam.delegation:manage');
  const all = useQuery({
    queryKey: delegationKeys.all,
    queryFn: delegationApi.all,
    enabled: allowed,
  });
  if (!allowed) return null;
  return (
    <Card role="region" aria-label={t('adminTitle')}>
      <CardHeader>
        <CardTitle>{t('adminTitle')}</CardTitle>
        <Button variant="outline" size="sm" onClick={() => setCreating(true)}>
          <Plus aria-hidden />
          {t('createFor')}
        </Button>
      </CardHeader>
      <CardContent className="space-y-2">
        <p className="text-xs">{t('adminIntro')}</p>
        {all.error && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(all.error)}
          </p>
        )}
        {all.isPending ? (
          <p className="text-sm text-muted-foreground">{tc('loading')}</p>
        ) : (
          <DelegationList rows={all.data ?? []} empty={t('emptyAll')} />
        )}
      </CardContent>
      {creating && <CreateDialog forOthers onClose={() => setCreating(false)} />}
    </Card>
  );
}
