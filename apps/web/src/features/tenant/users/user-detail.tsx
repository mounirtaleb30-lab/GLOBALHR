'use client';

import type { Assignment, InvitationIssued, UserDetail } from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Pencil } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/form-controls';
import { AttributesForm, effectiveLayout } from '@/features/builder/attributes-form';
import { InvitationDialog } from '@/features/shared/invitation-dialog';
import { ConfirmDialog, PageHeader, useFormatDate, useLabel } from '@/features/shared/ui';
import { Link } from '@/i18n/navigation';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { iamApi, tenantKeys } from '../api';
import { useCan, useTenantMe } from '../session';
import { UserStatusBadge } from '../ui';
import { AssignmentDialog } from './assignment-dialog';
import { TemporaryPasswordDialog } from './temporary-password-dialog';

function EditNameDialog({ user, onSaved }: { user: UserDetail; onSaved: (u: UserDetail) => void }) {
  const t = useTranslations('users');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(user.displayName);
  const save = useMutation({
    mutationFn: () => iamApi.updateUser(user.id, { displayName: name.trim() }),
    onSuccess: (u) => {
      setOpen(false);
      onSaved(u);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setName(user.displayName);
      }}
    >
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Pencil aria-hidden />
        {tc('edit')}
      </Button>
      <DialogContent title={t('editTitle')} closeLabel={tc('close')}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) save.mutate();
          }}
        >
          <Field id="edit-name" label={t('name')}>
            <Input
              id="edit-name"
              value={name}
              maxLength={120}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {tc('cancel')}
            </Button>
            <Button type="submit" disabled={save.isPending || !name.trim()}>
              {tc('save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ScopeList({ assignment }: { assignment: Assignment }) {
  const t = useTranslations('assignments');
  const ts = useTranslations('enums.scopeType');
  return (
    <ul className="flex flex-wrap gap-1.5">
      {assignment.scopes.map((s, i) => (
        <li key={i}>
          <Badge
            tone={s.enforced ? 'neutral' : 'warning'}
            title={s.enforced ? undefined : t('notEnforced')}
          >
            {ts(s.type)}
            {s.refCode ? ` · ${s.refCode}` : ''}
            {s.refId ? ` · ${s.refId.slice(-6)}` : ''}
          </Badge>
        </li>
      ))}
    </ul>
  );
}

function Assignments({ user, self }: { user: UserDetail; self: boolean }) {
  const t = useTranslations('assignments');
  const can = useCan();
  const today = new Date().toISOString().slice(0, 10);
  const label = useLabel();
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const manage = can('iam.assignment:manage') && !self;
  const refresh = () => queryClient.invalidateQueries({ queryKey: tenantKeys.user(user.id) });
  const revoke = useMutation({
    mutationFn: (assignmentId: string) => iamApi.revokeAssignment(user.id, assignmentId),
    onSuccess: () => {
      toast.success(t('revoked'));
      void refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        {manage && user.status !== 'DISABLED' && (
          <AssignmentDialog userId={user.id} onSaved={() => void refresh()} />
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        {self && <p className="text-xs">{t('selfNotice')}</p>}
        {user.assignments.length === 0 && <p>{t('empty')}</p>}
        <ul className="divide-y">
          {user.assignments.map((a) => (
            <li key={a.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
              <div className="space-y-1.5">
                <p className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                  {label(a.role.labels, a.role.code)}
                  {a.role.isPrivileged && <Badge tone="warning">{t('privileged')}</Badge>}
                  {a.origin === 'EMPLOYEE_LINK' && (
                    <Badge title={t('automaticHelp')}>{t('automatic')}</Badge>
                  )}
                  {a.status === 'ACTIVE' ? (
                    <Badge tone={a.active ? 'success' : 'neutral'}>
                      {a.active ? t('active') : t('inactive')}
                    </Badge>
                  ) : (
                    <Badge tone={a.status === 'PENDING_APPROVAL' ? 'warning' : 'destructive'}>
                      {t(`status_${a.status}`)}
                    </Badge>
                  )}
                </p>
                <p className="text-xs">
                  {a.validTo
                    ? t('period', { from: format.date(a.validFrom), to: format.date(a.validTo) })
                    : t('since', { from: format.date(a.validFrom) })}
                </p>
                <ScopeList assignment={a} />
              </div>
              {manage && (!a.validTo || a.validTo > today) && (
                <ConfirmDialog
                  title={t('revokeTitle')}
                  description={t('revokeIntro')}
                  confirmLabel={t('revoke')}
                  destructive
                  onConfirm={() => revoke.mutateAsync(a.id)}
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
        {user.assignments.some((a) => a.scopes.some((s) => !s.enforced)) && (
          <p className="text-xs text-warning">{t('notEnforcedLegend')}</p>
        )}
      </CardContent>
    </Card>
  );
}

/** Champs personnalisés (module « builder ») : mise en page publiée, sections conditionnelles */
function CustomAttributes({
  user,
  onSaved,
}: {
  user: UserDetail;
  onSaved: (u: UserDetail) => void;
}) {
  const t = useTranslations('builder.form');
  const tc = useTranslations('common');
  const can = useCan();
  const errorMessage = useApiErrorMessage();
  const [editing, setEditing] = useState(false);
  const attributes = user.attributes;
  const save = useMutation({
    mutationFn: (values: Record<string, unknown>) =>
      iamApi.updateUser(user.id, { customAttributes: values }),
    onSuccess: (u) => {
      setEditing(false);
      onSaved(u);
      toast.success(t('saved'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!attributes || attributes.fields.length === 0) return null;
  const layout = effectiveLayout(attributes.fields, attributes.layout, t('defaultSection'));
  return (
    <Card role="region" aria-label={t('title')}>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        {can('iam.user:update') && !editing && user.status !== 'DISABLED' && (
          <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
            <Pencil aria-hidden />
            {tc('edit')}
          </Button>
        )}
      </CardHeader>
      <CardContent>
        <AttributesForm
          // Nouvelle saisie à chaque ouverture : repart des valeurs enregistrées
          key={editing ? 'edit' : 'view'}
          fields={attributes.fields}
          layout={layout}
          values={attributes.values}
          computed={attributes.computed}
          editing={editing}
          pending={save.isPending}
          onSubmit={(v) => save.mutate(v)}
          onCancel={() => setEditing(false)}
        />
      </CardContent>
    </Card>
  );
}

export function UserDetailPage({ id }: { id: string }) {
  const t = useTranslations('users');
  const tc = useTranslations('common');
  const te = useTranslations('enums.invitationState');
  const me = useTenantMe();
  const can = useCan();
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [issued, setIssued] = useState<InvitationIssued | null>(null);
  const [resetLink, setResetLink] = useState<InvitationIssued | null>(null);
  // Toujours relue à l'ouverture : l'état du compte (statut, MFA, verrouillage) détermine les
  // actions proposées et peut avoir changé ailleurs (activation, connexion, autre admin)
  const user = useQuery({
    queryKey: tenantKeys.user(id),
    queryFn: () => iamApi.user(id),
    staleTime: 0,
  });

  const update = (u: UserDetail) => {
    queryClient.setQueryData(tenantKeys.user(id), u);
    void queryClient.invalidateQueries({ queryKey: ['tenant', 'users'] });
  };
  const action = (fn: () => Promise<UserDetail | void>, success: string) =>
    fn()
      .then((u) => {
        if (u) update(u);
        else void queryClient.invalidateQueries({ queryKey: tenantKeys.user(id) });
        toast.success(success);
      })
      .catch((e: unknown) => {
        toast.error(errorMessage(e));
        throw e;
      });

  if (user.isPending) return <p className="text-sm text-muted-foreground">{tc('loading')}</p>;
  if (user.error)
    return (
      <p role="alert" className="text-sm text-destructive">
        {errorMessage(user.error)}
      </p>
    );
  const u = user.data;
  const self = u.id === me.id;

  const confirm = (key: string, fn: () => Promise<UserDetail | void>, destructive = false) => (
    <ConfirmDialog
      key={key}
      title={t(`actions.${key}.title`)}
      description={t(`actions.${key}.intro`)}
      confirmLabel={t(`actions.${key}.confirm`)}
      destructive={destructive}
      onConfirm={() => action(fn, t(`actions.${key}.done`))}
      trigger={(open) => (
        <Button variant="outline" size="sm" onClick={open}>
          {t(`actions.${key}.button`)}
        </Button>
      )}
    />
  );

  return (
    <div className="space-y-6">
      <Link
        href="/app/users"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="size-4 rtl:rotate-180" />
        {t('title')}
      </Link>
      <PageHeader
        title={u.displayName}
        subtitle={u.email}
        actions={can('iam.user:update') && <EditNameDialog user={u} onSaved={update} />}
      />
      <Card>
        <CardContent className="grid gap-4 pt-5 sm:grid-cols-4">
          <div className="space-y-1">
            <p className="text-xs uppercase tracking-wide">{tc('status')}</p>
            <UserStatusBadge status={u.status} />
          </div>
          <div className="space-y-1">
            <p className="text-xs uppercase tracking-wide">{t('mfa')}</p>
            <p className="text-foreground">{u.mfaEnabled ? t('mfaOn') : t('mfaOff')}</p>
          </div>
          <div className="space-y-1">
            <p className="text-xs uppercase tracking-wide">{t('lastLogin')}</p>
            <p className="text-foreground">{format.dateTime(u.lastLoginAt)}</p>
          </div>
          <div className="space-y-1">
            <p className="text-xs uppercase tracking-wide">{t('invitation')}</p>
            <p className="text-foreground">
              {te(u.invitation.state)}
              {u.invitation.state === 'PENDING' && u.invitation.expiresAt && (
                <span className="block text-xs text-muted-foreground">
                  {t('expires', { date: format.dateTime(u.invitation.expiresAt) })}
                </span>
              )}
            </p>
          </div>
          {u.mustChangePassword && u.temporaryPasswordExpiresAt && (
            <p className="text-sm text-warning sm:col-span-4">
              {t(
                new Date(u.temporaryPasswordExpiresAt) > new Date()
                  ? 'temporaryPasswordPending'
                  : 'temporaryPasswordExpired',
                { date: format.dateTime(u.temporaryPasswordExpiresAt) },
              )}
            </p>
          )}
        </CardContent>
      </Card>

      {!self && (
        <div className="flex flex-wrap gap-2">
          {u.status === 'INVITED' && can('iam.user:invite') && (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  iamApi
                    .reinvite(u.id)
                    .then((i) => {
                      setIssued(i);
                      void queryClient.invalidateQueries({ queryKey: tenantKeys.user(id) });
                    })
                    .catch((e: unknown) => toast.error(errorMessage(e)))
                }
              >
                {t('reinvite')}
              </Button>
              {confirm('revokeInvitation', () => iamApi.revokeInvitation(u.id), true)}
            </>
          )}
          {u.status === 'LOCKED' &&
            can('iam.user:update') &&
            confirm('unlock', () => iamApi.unlock(u.id))}
          {(u.status === 'ACTIVE' || u.status === 'LOCKED') && can('iam.user:reset_password') && (
            <ConfirmDialog
              title={t('actions.passwordReset.title')}
              description={t('actions.passwordReset.intro')}
              confirmLabel={t('actions.passwordReset.confirm')}
              onConfirm={() =>
                iamApi
                  .issuePasswordReset(u.id)
                  .then(setResetLink)
                  .catch((e: unknown) => {
                    toast.error(errorMessage(e));
                    throw e;
                  })
              }
              trigger={(open) => (
                <Button variant="outline" size="sm" onClick={open}>
                  {t('actions.passwordReset.button')}
                </Button>
              )}
            />
          )}
          {(u.status === 'ACTIVE' || u.status === 'INVITED') && can('iam.user:reset_password') && (
            <TemporaryPasswordDialog
              user={u}
              onDone={() => void queryClient.invalidateQueries({ queryKey: tenantKeys.user(id) })}
            />
          )}
          {u.mfaEnabled &&
            can('iam.user:reset_mfa') &&
            confirm('resetMfa', () => iamApi.resetMfa(u.id), true)}
          {u.status !== 'INVITED' &&
            u.status !== 'DISABLED' &&
            can('iam.session:revoke') &&
            confirm('revokeSessions', () => iamApi.revokeSessions(u.id).then(() => undefined))}
          {u.status !== 'DISABLED' &&
            can('iam.user:deactivate') &&
            confirm('deactivate', () => iamApi.deactivate(u.id), true)}
          {u.status === 'DISABLED' &&
            can('iam.user:deactivate') &&
            confirm('reactivate', () => iamApi.reactivate(u.id))}
        </div>
      )}
      {self && <p className="text-sm text-muted-foreground">{t('selfNotice')}</p>}

      <CustomAttributes user={u} onSaved={update} />
      {can('iam.assignment:read') && <Assignments user={u} self={self} />}
      <InvitationDialog invitation={issued} onClose={() => setIssued(null)} />
      <InvitationDialog
        kind="passwordResetLink"
        invitation={resetLink}
        onClose={() => setResetLink(null)}
      />
    </div>
  );
}
