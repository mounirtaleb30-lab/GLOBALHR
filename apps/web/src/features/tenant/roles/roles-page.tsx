'use client';

import { PERMISSIONS, type PermissionCode, type Role } from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Lock, Plus } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Textarea } from '@/components/ui/form-controls';
import { ConfirmDialog, PageHeader, useLabel } from '@/features/shared/ui';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { iamApi, tenantKeys } from '../api';
import { useCan } from '../session';

const MODULES = [...new Set(PERMISSIONS.map((p) => p.module))];

/** Matrice de permissions groupée par module ; une permission non détenue n'est pas cochable */
function PermissionMatrix({
  value,
  onChange,
  readOnly,
}: {
  value: string[];
  onChange?: (v: string[]) => void;
  readOnly?: boolean;
}) {
  const t = useTranslations('roles');
  const locale = useLocale() as 'fr' | 'en' | 'ar';
  const can = useCan();
  return (
    <div className="space-y-4">
      {MODULES.map((module) => (
        <fieldset key={module} className="space-y-1.5">
          <legend className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t(`modules.${module}`)}
          </legend>
          {PERMISSIONS.filter((p) => p.module === module).map((p) => {
            const checked = value.includes(p.code);
            // Anti-escalade (contrôlée par l'API) : on ne délègue que ce que l'on détient
            const delegable = can(p.code as PermissionCode);
            return (
              <label key={p.code} className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={checked}
                  disabled={readOnly || (!delegable && !checked)}
                  onChange={() =>
                    onChange?.(checked ? value.filter((c) => c !== p.code) : [...value, p.code])
                  }
                />
                <span>
                  {p.labels[locale] ?? p.labels.fr}
                  <code dir="ltr" className="ms-2 font-mono text-xs text-muted-foreground">
                    {p.code}
                  </code>
                </span>
              </label>
            );
          })}
        </fieldset>
      ))}
    </div>
  );
}

type Draft = {
  code: string;
  fr: string;
  en: string;
  ar: string;
  description: string;
  isPrivileged: boolean;
  permissions: string[];
};

function RoleEditor({
  role,
  initial,
  open,
  onClose,
}: {
  role: Role | null;
  initial: Draft;
  open: boolean;
  onClose: () => void;
}) {
  const t = useTranslations('roles');
  const tc = useTranslations('common');
  const can = useCan();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft>(initial);
  const [error, setError] = useState<string | null>(null);
  const readOnly =
    role?.isSystem === true || (role ? !can('iam.role:update') : !can('iam.role:create'));
  const labels = Object.fromEntries(
    (['fr', 'en', 'ar'] as const).filter((l) => draft[l].trim()).map((l) => [l, draft[l].trim()]),
  ) as { fr: string } & Record<string, string>;

  const save = useMutation({
    mutationFn: () =>
      role
        ? iamApi.updateRole(role.id, {
            labels,
            description: draft.description.trim() || null,
            isPrivileged: draft.isPrivileged,
            permissions: draft.permissions as PermissionCode[],
          })
        : iamApi.createRole({
            code: draft.code,
            labels,
            ...(draft.description.trim() ? { description: draft.description.trim() } : {}),
            isPrivileged: draft.isPrivileged,
            permissions: draft.permissions as PermissionCode[],
          }),
    onSuccess: () => {
      toast.success(role ? t('saved') : t('created'));
      void queryClient.invalidateQueries({ queryKey: tenantKeys.roles });
      void queryClient.invalidateQueries({ queryKey: tenantKeys.capabilities });
      onClose();
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const codeValid = role !== null || /^[A-Z][A-Z0-9_]{1,49}$/.test(draft.code);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={role ? (role.isSystem ? t('viewTitle') : t('editTitle')) : t('createTitle')}
        description={role?.isSystem ? t('systemNotice') : undefined}
        closeLabel={tc('close')}
        className="max-w-2xl"
      >
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            if (!readOnly && codeValid && draft.fr.trim()) save.mutate();
          }}
        >
          {!role && (
            <Field
              id="r-code"
              label={t('code')}
              hint={t('codeHint')}
              error={draft.code && !codeValid ? tc('invalidValue') : undefined}
            >
              <Input
                id="r-code"
                dir="ltr"
                value={draft.code}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    code: e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_'),
                  })
                }
              />
            </Field>
          )}
          <div className="grid gap-3 sm:grid-cols-3">
            {(['fr', 'en', 'ar'] as const).map((l) => (
              <Field key={l} id={`r-label-${l}`} label={t(`label_${l}`)}>
                <Input
                  id={`r-label-${l}`}
                  dir={l === 'ar' ? 'rtl' : 'ltr'}
                  disabled={readOnly}
                  value={draft[l]}
                  maxLength={200}
                  onChange={(e) => setDraft({ ...draft, [l]: e.target.value })}
                />
              </Field>
            ))}
          </div>
          <Field id="r-desc" label={t('description')}>
            <Textarea
              id="r-desc"
              disabled={readOnly}
              maxLength={500}
              value={draft.description}
              onChange={(e) => setDraft({ ...draft, description: e.target.value })}
            />
          </Field>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5"
              disabled={readOnly}
              checked={draft.isPrivileged}
              onChange={(e) => setDraft({ ...draft, isPrivileged: e.target.checked })}
            />
            <span>
              {t('privileged')}
              <span className="block text-xs text-muted-foreground">{t('privilegedHint')}</span>
            </span>
          </label>
          <div className="space-y-2 rounded-md border p-4">
            <p className="text-sm font-medium">{t('permissions')}</p>
            {!readOnly && <p className="text-xs text-muted-foreground">{t('delegationHint')}</p>}
            <PermissionMatrix
              value={draft.permissions}
              readOnly={readOnly}
              onChange={(permissions) => setDraft({ ...draft, permissions })}
            />
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              {readOnly ? tc('close') : tc('cancel')}
            </Button>
            {!readOnly && (
              <Button type="submit" disabled={save.isPending || !codeValid || !draft.fr.trim()}>
                {role ? tc('save') : tc('create')}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const draftOf = (role: Role | null, copy = false): Draft => ({
  code: copy && role ? `${role.code}_CUSTOM`.slice(0, 50) : '',
  fr: role?.labels['fr'] ?? '',
  en: role?.labels['en'] ?? '',
  ar: role?.labels['ar'] ?? '',
  description: role?.description ?? '',
  isPrivileged: role?.isPrivileged ?? false,
  permissions: role?.permissions ?? [],
});

export function RolesPage() {
  const t = useTranslations('roles');
  const tc = useTranslations('common');
  const can = useCan();
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const roles = useQuery({ queryKey: tenantKeys.roles, queryFn: iamApi.roles });
  const [editor, setEditor] = useState<{ role: Role | null; draft: Draft; key: number } | null>(
    null,
  );
  const remove = useMutation({
    mutationFn: iamApi.deleteRole,
    onSuccess: () => {
      toast.success(t('deleted'));
      void queryClient.invalidateQueries({ queryKey: tenantKeys.roles });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const openEditor = (role: Role | null, draft: Draft) =>
    setEditor({ role, draft, key: Date.now() });

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('title')}
        subtitle={t('subtitle')}
        actions={
          can('iam.role:create') && (
            <Button onClick={() => openEditor(null, draftOf(null))}>
              <Plus aria-hidden />
              {t('create')}
            </Button>
          )
        }
      />
      {roles.isPending && <p className="text-sm text-muted-foreground">{tc('loading')}</p>}
      {roles.error && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(roles.error)}
        </p>
      )}
      <ul className="grid gap-3 md:grid-cols-2">
        {roles.data?.map((r) => (
          <li key={r.id} className="space-y-3 rounded-lg border bg-card p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-1">
                <p className="flex items-center gap-2 font-medium">
                  {r.isSystem && (
                    <Lock aria-label={t('system')} className="size-3.5 text-muted-foreground" />
                  )}
                  {label(r.labels, r.code)}
                </p>
                <code dir="ltr" className="font-mono text-xs text-muted-foreground">
                  {r.code}
                </code>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Badge>{r.isSystem ? t('system') : t('custom')}</Badge>
                {r.isPrivileged && <Badge tone="warning">{t('privileged')}</Badge>}
              </div>
            </div>
            <p className="text-sm text-muted-foreground">
              {t('summary', { permissions: r.permissions.length, assignments: r.assignmentCount })}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => openEditor(r, draftOf(r))}>
                {r.isSystem || !can('iam.role:update') ? t('view') : tc('edit')}
              </Button>
              {can('iam.role:create') && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const draft = draftOf(r, true);
                    // Copie limitée aux permissions délégables par l'utilisateur courant
                    openEditor(null, {
                      ...draft,
                      permissions: draft.permissions.filter((p) => can(p as PermissionCode)),
                    });
                  }}
                >
                  <Copy aria-hidden />
                  {t('duplicate')}
                </Button>
              )}
              {!r.isSystem && can('iam.role:delete') && r.assignmentCount === 0 && (
                <ConfirmDialog
                  title={t('deleteTitle')}
                  description={t('deleteIntro', { role: label(r.labels, r.code) })}
                  confirmLabel={t('delete')}
                  destructive
                  onConfirm={() => remove.mutateAsync(r.id)}
                  trigger={(open) => (
                    <Button variant="outline" size="sm" onClick={open}>
                      {t('delete')}
                    </Button>
                  )}
                />
              )}
            </div>
          </li>
        ))}
      </ul>
      {editor && (
        <RoleEditor
          key={editor.key}
          role={editor.role}
          initial={editor.draft}
          open
          onClose={() => setEditor(null)}
        />
      )}
    </div>
  );
}
