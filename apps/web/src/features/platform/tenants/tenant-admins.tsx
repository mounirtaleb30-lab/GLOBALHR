'use client';

import { type InvitationIssued, type Tenant, inviteAdminSchema } from '@ghr/contracts';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UserPlus } from 'lucide-react';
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
import { InvitationDialog } from '@/features/shared/invitation-dialog';

const STATE_TONE = {
  PENDING: 'warning',
  EXPIRED: 'destructive',
  ACCEPTED: 'success',
  REVOKED: 'neutral',
  NONE: 'neutral',
} as const;

export function TenantAdmins({ tenant }: { tenant: Tenant }) {
  const t = useTranslations('admins');
  const tc = useTranslations('common');
  const te = useTranslations('enums');
  const canWrite = useCanWrite() && tenant.status !== 'ARCHIVED';
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [issued, setIssued] = useState<InvitationIssued | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const admins = useQuery({
    queryKey: platformKeys.tenantAdmins(tenant.id),
    queryFn: () => platformApi.tenantAdmins(tenant.id),
  });
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: platformKeys.tenantAdmins(tenant.id) });

  const form = useForm({
    resolver: zodResolver(inviteAdminSchema),
    defaultValues: { email: '', displayName: '' },
  });
  const invite = useMutation({
    mutationFn: (body: { email: string; displayName: string }) =>
      platformApi.inviteAdmin(tenant.id, body),
    onSuccess: (result) => {
      setInviteOpen(false);
      form.reset();
      setIssued(result);
      void refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const reinvite = useMutation({
    mutationFn: (userId: string) => platformApi.reinviteAdmin(tenant.id, userId),
    onSuccess: (result) => {
      setIssued(result);
      void refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const revoke = useMutation({
    mutationFn: (userId: string) => platformApi.revokeAdmin(tenant.id, userId),
    onSuccess: () => {
      toast.success(t('revoked'));
      void refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <div className="space-y-4">
      {canWrite && (
        <div className="flex justify-end">
          <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
            <DialogTrigger asChild>
              <Button variant="outline">
                <UserPlus aria-hidden />
                {t('invite')}
              </Button>
            </DialogTrigger>
            <DialogContent title={t('inviteTitle')} closeLabel={tc('close')}>
              <form
                noValidate
                className="space-y-4"
                onSubmit={form.handleSubmit((v) => invite.mutate(v))}
              >
                <Field
                  id="a-email"
                  label={t('email')}
                  error={form.formState.errors.email ? tc('invalidValue') : undefined}
                >
                  <Input id="a-email" type="email" dir="ltr" {...form.register('email')} />
                </Field>
                <Field
                  id="a-name"
                  label={t('name')}
                  error={form.formState.errors.displayName ? tc('invalidValue') : undefined}
                >
                  <Input id="a-name" {...form.register('displayName')} />
                </Field>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setInviteOpen(false)}>
                    {tc('cancel')}
                  </Button>
                  <Button type="submit" disabled={invite.isPending}>
                    {t('invite')}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        </div>
      )}
      {admins.isPending && <p className="text-sm text-muted-foreground">{tc('loading')}</p>}
      {admins.data?.length === 0 && <p className="text-sm text-muted-foreground">{t('empty')}</p>}
      <ul className="space-y-3">
        {admins.data?.map((a) => (
          <li
            key={a.userId}
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4"
          >
            <div className="space-y-1">
              <p className="font-medium">{a.displayName}</p>
              <p dir="ltr" className="text-sm text-muted-foreground">
                {a.email}
              </p>
              <div className="flex flex-wrap gap-2">
                <Badge>{te(`userStatus.${a.status}`)}</Badge>
                <Badge tone={STATE_TONE[a.invitation.state]}>
                  {te(`invitationState.${a.invitation.state}`)}
                </Badge>
                {a.invitation.state === 'PENDING' && a.invitation.expiresAt && (
                  <span className="text-xs text-muted-foreground">
                    {t('expires', { date: format.dateTime(a.invitation.expiresAt) })}
                  </span>
                )}
              </div>
            </div>
            {canWrite && a.status === 'INVITED' && (
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={reinvite.isPending}
                  onClick={() => reinvite.mutate(a.userId)}
                >
                  {t('reinvite')}
                </Button>
                <ConfirmDialog
                  title={t('revokeTitle')}
                  description={t('revokeIntro')}
                  confirmLabel={t('revoke')}
                  destructive
                  onConfirm={() => revoke.mutateAsync(a.userId)}
                  trigger={(open) => (
                    <Button variant="outline" size="sm" onClick={open}>
                      {t('revoke')}
                    </Button>
                  )}
                />
              </div>
            )}
          </li>
        ))}
      </ul>
      <InvitationDialog invitation={issued} onClose={() => setIssued(null)} />
    </div>
  );
}
