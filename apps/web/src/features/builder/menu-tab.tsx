'use client';

import {
  MENU_LIMITS,
  MENU_PAGE_CODES,
  type MenuEntry,
  type MenuLeaf,
  type MenuSettings,
  PERMISSIONS,
  type PermissionCode,
  type SystemPageCode,
  menuSchema,
} from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, ExternalLink, FolderPlus, Link2, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { ConfirmDialog, useFormatDate, useLabel } from '@/features/shared/ui';
import { tenantKeys } from '@/features/tenant/api';
import { PAGE_ICONS } from '@/features/tenant/shell';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { api } from '@/lib/api-client';

const M = '/api/v1/builder/menu';
const menuApi = {
  get: () => api<MenuSettings>(M),
  save: (items: MenuEntry[]) => api<MenuSettings>(M, { method: 'PUT', body: { items } }),
  reset: () => api<MenuSettings>(M, { method: 'DELETE' }),
};
const menuKey = ['tenant', 'builder', 'menu'] as const;
const LOCALES = ['fr', 'en', 'ar'] as const;
type Labels = MenuEntry['labels'];

/** Libellés : les langues vides sont retirées ; sans français, pas de libellé personnalisé */
function setLabel(labels: Labels | undefined, locale: string, value: string): Labels | undefined {
  const next: Record<string, string> = { ...(labels ?? {}), [locale]: value };
  if (!value) delete next[locale];
  return Object.keys(next).length ? (next as Labels) : undefined;
}

function LabelInputs({
  id,
  labels,
  onChange,
  optional,
}: {
  id: string;
  labels: Labels | undefined;
  onChange: (labels: Labels | undefined) => void;
  optional?: boolean;
}) {
  const t = useTranslations('builder');
  return (
    <div className="grid gap-2 sm:grid-cols-3">
      {LOCALES.map((l) => (
        <Field
          key={l}
          id={`${id}-${l}`}
          label={`${t(`fields.label_${l}`)}${optional && l === 'fr' ? ` ${t('menu.optional')}` : ''}`}
        >
          <Input
            id={`${id}-${l}`}
            dir={l === 'ar' ? 'rtl' : 'auto'}
            maxLength={200}
            value={labels?.[l] ?? ''}
            onChange={(e) => onChange(setLabel(labels, l, e.target.value))}
          />
        </Field>
      ))}
    </div>
  );
}

function PermissionSelect({
  id,
  value,
  onChange,
}: {
  id: string;
  value: PermissionCode | undefined;
  onChange: (p: PermissionCode | undefined) => void;
}) {
  const t = useTranslations('builder.menu');
  const label = useLabel();
  return (
    <Field id={id} label={t('requiredPermission')} hint={t('requiredPermissionHint')}>
      <Select
        id={id}
        value={value ?? ''}
        onChange={(e) => onChange((e.target.value || undefined) as PermissionCode | undefined)}
      >
        <option value="">{t('noPermission')}</option>
        {PERMISSIONS.map((p) => (
          <option key={p.code} value={p.code}>
            {label(p.labels, p.code)}
          </option>
        ))}
      </Select>
    </Field>
  );
}

function MoveButtons({
  index,
  count,
  onMove,
}: {
  index: number;
  count: number;
  onMove: (delta: -1 | 1) => void;
}) {
  const t = useTranslations('builder.menu');
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        aria-label={t('moveUp')}
        disabled={index === 0}
        onClick={() => onMove(-1)}
      >
        <ArrowUp aria-hidden />
      </Button>
      <Button
        variant="ghost"
        size="sm"
        aria-label={t('moveDown')}
        disabled={index === count - 1}
        onClick={() => onMove(1)}
      >
        <ArrowDown aria-hidden />
      </Button>
    </>
  );
}

/** Entrée (page ou lien) : titre, réglages dépliables, déplacement, retrait */
function LeafEditor({
  id,
  entry,
  index,
  count,
  groups,
  currentGroup,
  onChange,
  onMove,
  onMoveTo,
  onRemove,
}: {
  id: string;
  entry: MenuLeaf;
  index: number;
  count: number;
  /** Groupes de destination possibles (index de premier niveau → libellé) */
  groups: { index: number; label: string }[];
  /** Index du groupe courant (null : premier niveau) */
  currentGroup: number | null;
  onChange: (entry: MenuLeaf) => void;
  onMove: (delta: -1 | 1) => void;
  onMoveTo: (group: number | null) => void;
  onRemove: () => void;
}) {
  const t = useTranslations('builder.menu');
  const tn = useTranslations('app.nav');
  const label = useLabel();
  const [open, setOpen] = useState(false);
  const title =
    entry.type === 'SYSTEM_PAGE'
      ? entry.labels
        ? label(entry.labels, tn(entry.page))
        : tn(entry.page)
      : label(entry.labels, entry.url);
  const Icon = entry.type === 'SYSTEM_PAGE' ? PAGE_ICONS[entry.page] : ExternalLink;
  return (
    <li className="space-y-3 rounded-md border bg-card px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <Icon aria-hidden className="size-4 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
          {title}
          {entry.type === 'SYSTEM_PAGE' && entry.labels && (
            <span className="ms-2 text-xs text-muted-foreground">({tn(entry.page)})</span>
          )}
        </span>
        {entry.requiredPermission && <Badge tone="warning">{t('restricted')}</Badge>}
        <Button variant="outline" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? t('hideSettings') : t('settings')}
        </Button>
        <MoveButtons index={index} count={count} onMove={onMove} />
        <Select
          aria-label={t('moveToGroup', { entry: title })}
          className="h-8 w-auto text-xs"
          value={currentGroup === null ? 'top' : String(currentGroup)}
          onChange={(e) => onMoveTo(e.target.value === 'top' ? null : Number(e.target.value))}
        >
          <option value="top">{t('topLevel')}</option>
          {groups.map((g) => (
            <option key={g.index} value={g.index}>
              {g.label}
            </option>
          ))}
        </Select>
        <Button
          variant="ghost"
          size="sm"
          aria-label={t('remove', { entry: title })}
          onClick={onRemove}
        >
          <Trash2 aria-hidden />
        </Button>
      </div>
      {open && (
        <div className="space-y-3 border-t pt-3">
          {entry.type === 'EXTERNAL_LINK' && (
            <Field id={`${id}-url`} label={t('url')} hint={t('urlHint')}>
              <Input
                id={`${id}-url`}
                dir="ltr"
                type="url"
                maxLength={2000}
                value={entry.url}
                onChange={(e) => onChange({ ...entry, url: e.target.value })}
              />
            </Field>
          )}
          <LabelInputs
            id={`${id}-label`}
            labels={entry.labels}
            optional={entry.type === 'SYSTEM_PAGE'}
            onChange={(labels) => {
              if (entry.type === 'SYSTEM_PAGE') {
                const { labels: _, ...rest } = entry;
                onChange(labels?.fr ? { ...rest, labels } : rest);
              } else {
                onChange({ ...entry, labels: labels ?? { fr: '' } });
              }
            }}
          />
          <PermissionSelect
            id={`${id}-perm`}
            value={entry.requiredPermission}
            onChange={(p) => {
              const { requiredPermission: _, ...rest } = entry;
              onChange(p ? { ...rest, requiredPermission: p } : rest);
            }}
          />
        </div>
      )}
    </li>
  );
}

function Editor({ settings }: { settings: MenuSettings }) {
  const t = useTranslations('builder.menu');
  const tn = useTranslations('app.nav');
  const label = useLabel();
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [items, setItems] = useState<MenuEntry[]>(settings.items);
  const [error, setError] = useState<string | null>(null);
  const [pageToAdd, setPageToAdd] = useState<SystemPageCode | ''>('');
  const dirty = JSON.stringify(items) !== JSON.stringify(settings.items);
  const placed = new Set(
    items
      .flatMap((e) => (e.type === 'GROUP' ? e.children : [e]))
      .flatMap((e) => (e.type === 'SYSTEM_PAGE' ? [e.page] : [])),
  );
  const available = MENU_PAGE_CODES.filter((p) => !placed.has(p));
  const groups = items.flatMap((e, index) =>
    e.type === 'GROUP' ? [{ index, label: label(e.labels, t('untitledGroup')) }] : [],
  );

  const applied = (s: MenuSettings) => {
    queryClient.setQueryData(menuKey, s);
    // La navigation de l'administrateur suit immédiatement
    void queryClient.invalidateQueries({ queryKey: tenantKeys.menu });
  };
  const save = useMutation({
    mutationFn: () => menuApi.save(items),
    onSuccess: (s) => {
      applied(s);
      toast.success(t('saved'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const swap = <T,>(list: T[], i: number, delta: -1 | 1) => {
    const next = [...list];
    [next[i], next[i + delta]] = [next[i + delta]!, next[i]!];
    return next;
  };
  const updateTop = (i: number, entry: MenuEntry) =>
    setItems((list) => list.map((e, j) => (j === i ? entry : e)));
  /** Déplace une entrée (premier niveau ou enfant) vers un groupe ou le premier niveau */
  const moveLeaf = (from: { top: number; child: number | null }, to: number | null) =>
    setItems((list) => {
      const next = list.map((e) => (e.type === 'GROUP' ? { ...e, children: [...e.children] } : e));
      let leaf: MenuLeaf | undefined;
      if (from.child === null) leaf = next[from.top] as MenuLeaf;
      else
        leaf = (next[from.top] as Extract<MenuEntry, { type: 'GROUP' }>).children.splice(
          from.child,
          1,
        )[0];
      if (!leaf) return list;
      if (to === null) {
        if (from.child === null) return list;
        next.push(leaf);
        return next;
      }
      const target = next[to] as Extract<MenuEntry, { type: 'GROUP' }>;
      target.children.push(leaf);
      return from.child === null ? next.filter((_, i) => i !== from.top) : next;
    });

  const submit = () => {
    const parsed = menuSchema.safeParse({ items });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError(
        issue?.path.includes('url')
          ? t('invalidUrl')
          : issue?.path.includes('labels')
            ? t('missingLabel')
            : t('invalid'),
      );
      return;
    }
    setError(null);
    save.mutate();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card px-4 py-3">
        <div className="space-y-0.5 text-sm">
          <p className="font-medium">
            {settings.custom
              ? t('customSince', { date: format.dateTime(settings.updatedAt) })
              : t('standard')}
          </p>
          <p className="text-xs text-muted-foreground">{dirty ? t('unsaved') : t('hint')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {dirty && (
            <Button variant="outline" size="sm" onClick={() => setItems(settings.items)}>
              {t('undo')}
            </Button>
          )}
          <Button size="sm" disabled={!dirty || save.isPending} onClick={submit}>
            {t('save')}
          </Button>
          {settings.custom && (
            <ConfirmDialog
              title={t('resetTitle')}
              description={t('resetIntro')}
              confirmLabel={t('reset')}
              destructive
              onConfirm={() =>
                menuApi
                  .reset()
                  .then((s) => {
                    applied(s);
                    toast.success(t('resetDone'));
                  })
                  .catch((e: unknown) => {
                    toast.error(errorMessage(e));
                    throw e;
                  })
              }
              trigger={(open) => (
                <Button variant="outline" size="sm" onClick={open}>
                  {t('reset')}
                </Button>
              )}
            />
          )}
        </div>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-[3fr_1fr]">
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-2">
            <Field id="menu-add-page" label={t('addPage')}>
              <Select
                id="menu-add-page"
                className="w-auto"
                value={pageToAdd}
                onChange={(e) => setPageToAdd(e.target.value as SystemPageCode | '')}
              >
                <option value="">{available.length ? t('choosePage') : t('allPagesPlaced')}</option>
                {available.map((p) => (
                  <option key={p} value={p}>
                    {tn(p)}
                  </option>
                ))}
              </Select>
            </Field>
            <Button
              variant="outline"
              size="sm"
              disabled={!pageToAdd || items.length >= MENU_LIMITS.topLevel}
              onClick={() => {
                if (!pageToAdd) return;
                setItems([...items, { type: 'SYSTEM_PAGE', page: pageToAdd }]);
                setPageToAdd('');
              }}
            >
              <Plus aria-hidden />
              {t('add')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={items.length >= MENU_LIMITS.topLevel}
              onClick={() =>
                setItems([
                  ...items,
                  { type: 'EXTERNAL_LINK', url: 'https://', labels: { fr: t('newLink') } },
                ])
              }
            >
              <Link2 aria-hidden />
              {t('addLink')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={items.length >= MENU_LIMITS.topLevel}
              onClick={() =>
                setItems([...items, { type: 'GROUP', labels: { fr: t('newGroup') }, children: [] }])
              }
            >
              <FolderPlus aria-hidden />
              {t('addGroup')}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{t('pinnedNotice')}</p>

          {items.length === 0 && <p className="text-sm text-muted-foreground">{t('empty')}</p>}
          <ul className="space-y-2" aria-label={t('entries')}>
            {items.map((entry, i) =>
              entry.type === 'GROUP' ? (
                <li key={i}>
                  <Card
                    role="region"
                    aria-label={t('groupN', { name: label(entry.labels, t('untitledGroup')) })}
                  >
                    <CardHeader>
                      <CardTitle className="text-base">
                        {label(entry.labels, t('untitledGroup'))}
                      </CardTitle>
                      <div className="flex gap-1">
                        <MoveButtons
                          index={i}
                          count={items.length}
                          onMove={(d) => setItems(swap(items, i, d))}
                        />
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={t('removeGroup')}
                          onClick={() =>
                            // Les entrées du groupe remontent au premier niveau (rien n'est perdu)
                            setItems([
                              ...items.slice(0, i),
                              ...entry.children,
                              ...items.slice(i + 1),
                            ])
                          }
                        >
                          <Trash2 aria-hidden />
                        </Button>
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      <LabelInputs
                        id={`menu-group-${i}`}
                        labels={entry.labels}
                        onChange={(labels) =>
                          updateTop(i, { ...entry, labels: labels ?? { fr: '' } })
                        }
                      />
                      {entry.children.length === 0 && (
                        <p className="text-xs text-muted-foreground">{t('emptyGroup')}</p>
                      )}
                      <ul className="space-y-2">
                        {entry.children.map((child, j) => (
                          <LeafEditor
                            key={j}
                            id={`menu-${i}-${j}`}
                            entry={child}
                            index={j}
                            count={entry.children.length}
                            groups={groups}
                            currentGroup={i}
                            onChange={(c) =>
                              updateTop(i, {
                                ...entry,
                                children: entry.children.map((x, k) => (k === j ? c : x)),
                              })
                            }
                            onMove={(d) =>
                              updateTop(i, { ...entry, children: swap(entry.children, j, d) })
                            }
                            onMoveTo={(g) => g !== i && moveLeaf({ top: i, child: j }, g)}
                            onRemove={() =>
                              updateTop(i, {
                                ...entry,
                                children: entry.children.filter((_, k) => k !== j),
                              })
                            }
                          />
                        ))}
                      </ul>
                    </CardContent>
                  </Card>
                </li>
              ) : (
                <LeafEditor
                  key={i}
                  id={`menu-${i}`}
                  entry={entry}
                  index={i}
                  count={items.length}
                  groups={groups}
                  currentGroup={null}
                  onChange={(e) => updateTop(i, e)}
                  onMove={(d) => setItems(swap(items, i, d))}
                  onMoveTo={(g) => g !== null && moveLeaf({ top: i, child: null }, g)}
                  onRemove={() => setItems(items.filter((_, k) => k !== i))}
                />
              ),
            )}
          </ul>
        </div>

        <Card role="region" aria-label={t('preview')} className="h-fit lg:sticky lg:top-20">
          <CardHeader>
            <CardTitle className="text-base">{t('preview')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            <p className="pb-2 text-xs">{t('previewHint')}</p>
            <p className="font-medium text-foreground">{tn('home')}</p>
            {items.map((e, i) =>
              e.type === 'GROUP' ? (
                <div key={i} className="pt-2">
                  <p className="text-xs font-semibold uppercase tracking-wide">
                    {label(e.labels, t('untitledGroup'))}
                  </p>
                  {e.children.map((c, j) => (
                    <p key={j} className="ps-3 text-foreground">
                      {c.type === 'SYSTEM_PAGE'
                        ? c.labels
                          ? label(c.labels, tn(c.page))
                          : tn(c.page)
                        : `${label(c.labels)} ↗`}
                    </p>
                  ))}
                </div>
              ) : (
                <p key={i} className="text-foreground">
                  {e.type === 'SYSTEM_PAGE'
                    ? e.labels
                      ? label(e.labels, tn(e.page))
                      : tn(e.page)
                    : `${label(e.labels)} ↗`}
                </p>
              ),
            )}
            <p className="pt-2 font-medium text-foreground">{tn('account')}</p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export function MenuTab() {
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const settings = useQuery({ queryKey: menuKey, queryFn: menuApi.get, staleTime: 0 });
  if (settings.isPending) return <p className="text-sm text-muted-foreground">{tc('loading')}</p>;
  if (settings.error)
    return (
      <p role="alert" className="text-sm text-destructive">
        {errorMessage(settings.error)}
      </p>
    );
  return <Editor key={JSON.stringify(settings.data)} settings={settings.data} />;
}
