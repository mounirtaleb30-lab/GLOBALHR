'use client';

import '@xyflow/react/dist/style.css';
import { type OrgTreeNode, type UnitType, createUnitTypeSchema } from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Background,
  Controls,
  type Edge,
  Handle,
  type Node,
  type NodeProps,
  Position,
  ReactFlow,
} from '@xyflow/react';
import { ChevronDown, ChevronRight, GitBranchPlus, Network, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { PageHeader, useFormatDate, useLabel } from '@/features/shared/ui';
import { iamApi, tenantKeys } from '@/features/tenant/api';
import { useCan } from '@/features/tenant/session';
import { useColorMode } from '@/lib/appearance';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { cn } from '@/lib/utils';
import { employeeApi, employeeKeys } from '@/features/employee/api';
import { Link } from '@/i18n/navigation';
import { orgApi, orgKeys } from './api';
import { childrenOf, layoutTree } from './org-layout';
import { DateActionDialog, LabelsFields, cleanLabels, toLabelsDraft, todayIso } from './org-ui';
import { ChangeUnitDialog, CreateUnitDialog } from './unit-dialogs';

interface UnitNodeData extends Record<string, unknown> {
  title: string;
  type: string;
  code: string;
  selected: boolean;
}

function UnitNode({ data }: NodeProps<Node<UnitNodeData>>) {
  return (
    <div
      className={cn(
        'w-[210px] rounded-lg border bg-card px-3 py-2 text-start shadow-sm',
        data.selected ? 'border-primary ring-2 ring-link/30' : 'border-border',
      )}
    >
      <Handle type="target" position={Position.Top} className="!opacity-0" />
      <p className="truncate text-sm font-semibold" title={data.title}>
        {data.title}
      </p>
      <p className="truncate text-xs text-muted-foreground">
        {data.type} · <span dir="ltr">{data.code}</span>
      </p>
      <Handle type="source" position={Position.Bottom} className="!opacity-0" />
    </div>
  );
}
const NODE_TYPES = { unit: UnitNode };

function OrgChart({
  nodes,
  selected,
  onSelect,
}: {
  nodes: OrgTreeNode[];
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const label = useLabel();
  const colorMode = useColorMode();
  const { flowNodes, flowEdges } = useMemo(() => {
    const positions = layoutTree(nodes);
    const flowNodes: Node<UnitNodeData>[] = nodes.map((n) => ({
      id: n.id,
      type: 'unit',
      position: positions.get(n.id) ?? { x: 0, y: 0 },
      data: {
        title: label(n.labels, n.code),
        type: label(n.unitType.labels, n.unitType.code),
        code: n.code,
        selected: n.id === selected,
      },
      draggable: false,
      connectable: false,
    }));
    const flowEdges: Edge[] = nodes
      .filter((n) => n.parentId)
      .map((n) => ({
        id: `${n.parentId}-${n.id}`,
        source: n.parentId!,
        target: n.id,
        type: 'smoothstep',
      }));
    return { flowNodes, flowEdges };
  }, [nodes, selected, label]);
  return (
    <div className="h-[520px] rounded-lg border bg-card" dir="ltr">
      <ReactFlow
        colorMode={colorMode}
        nodes={flowNodes}
        edges={flowEdges}
        nodeTypes={NODE_TYPES}
        onNodeClick={(_, node) => onSelect(node.id)}
        nodesDraggable={false}
        nodesConnectable={false}
        fitView
        minZoom={0.2}
        proOptions={{ hideAttribution: true }}
      >
        <Background />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}

/** Arborescence accessible (clavier, lecteurs d'écran) : alternative à l'organigramme */
function OrgTreeList({
  nodes,
  selected,
  onSelect,
}: {
  nodes: OrgTreeNode[];
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const t = useTranslations('organization.structure');
  const label = useLabel();
  const children = useMemo(() => childrenOf(nodes), [nodes]);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const render = (list: OrgTreeNode[], level: number) => (
    <ul
      role={level === 1 ? 'tree' : 'group'}
      aria-label={level === 1 ? t('treeLabel') : undefined}
      className={level > 1 ? 'ms-5 border-s ps-2' : ''}
    >
      {list.map((n) => {
        const kids = children.get(n.id) ?? [];
        const open = !collapsed.has(n.id);
        return (
          <li
            key={n.id}
            role="treeitem"
            aria-level={level}
            aria-selected={n.id === selected}
            aria-expanded={kids.length ? open : undefined}
          >
            <div className="flex items-center gap-1 py-0.5">
              {kids.length ? (
                <button
                  type="button"
                  aria-label={open ? t('collapse') : t('expand')}
                  className="rounded p-0.5 hover:bg-muted"
                  onClick={() =>
                    setCollapsed((s) => {
                      const next = new Set(s);
                      if (open) next.add(n.id);
                      else next.delete(n.id);
                      return next;
                    })
                  }
                >
                  {open ? (
                    <ChevronDown aria-hidden className="size-4" />
                  ) : (
                    <ChevronRight aria-hidden className="size-4 rtl:rotate-180" />
                  )}
                </button>
              ) : (
                <span className="inline-block size-5" />
              )}
              <button
                type="button"
                onClick={() => onSelect(n.id)}
                className={cn(
                  'rounded px-2 py-1 text-start text-sm hover:bg-muted',
                  n.id === selected && 'bg-primary/10 font-medium text-link',
                )}
              >
                {label(n.labels, n.code)}
                <span className="sr-only">, </span>
                <span className="ms-2 text-xs text-muted-foreground">
                  {label(n.unitType.labels, n.unitType.code)}
                </span>
              </button>
            </div>
            {kids.length > 0 && open && render(kids, level + 1)}
          </li>
        );
      })}
    </ul>
  );
  return <div className="rounded-lg border bg-card p-3">{render(children.get(null) ?? [], 1)}</div>;
}

/** Organigramme des personnes : collaborateurs affectés à l'unité à la date (périmètre appliqué) */
function UnitMembersList({ unitId, date }: { unitId: string; date: string }) {
  const t = useTranslations('organization.unit');
  const label = useLabel();
  const members = useQuery({
    queryKey: employeeKeys.members(unitId, date),
    queryFn: () => employeeApi.members(unitId, date),
    enabled: /^\d{4}-\d{2}-\d{2}$/.test(date),
  });
  const list = members.data ?? [];
  const ids = new Set(list.map((m) => m.employmentId));
  // Responsables d'abord : membres sans manager dans l'unité
  const sorted = [...list].sort(
    (a, b) =>
      Number(Boolean(a.managerEmploymentId && ids.has(a.managerEmploymentId))) -
      Number(Boolean(b.managerEmploymentId && ids.has(b.managerEmploymentId))),
  );
  return (
    <section aria-labelledby="unit-members" className="space-y-2">
      <h4 id="unit-members" className="text-xs font-semibold uppercase tracking-wide">
        {t('members', { count: list.length })}
      </h4>
      {list.length === 0 && <p className="text-xs">{t('noMembers')}</p>}
      <ul className="space-y-1">
        {sorted.map((m) => (
          <li key={m.employmentId} className="text-sm">
            <Link
              href={`/app/employees/${m.employeeId}`}
              className="font-medium text-foreground hover:underline"
            >
              {m.displayName}
            </Link>
            {m.job && (
              <span className="ms-2 text-xs text-muted-foreground">
                {label(m.job.labels, m.job.code)}
              </span>
            )}
            {m.managerEmploymentId && ids.has(m.managerEmploymentId) && (
              <span className="ms-2 text-xs text-muted-foreground">
                {t('reportsTo', {
                  name:
                    list.find((x) => x.employmentId === m.managerEmploymentId)?.displayName ?? '',
                })}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function UnitPanel({
  unitId,
  date,
  onSelect,
  onAddChild,
}: {
  unitId: string;
  date: string;
  onSelect: (id: string | null) => void;
  onAddChild: (parentId: string) => void;
}) {
  const t = useTranslations('organization.unit');
  const ts = useTranslations('organization.status');
  const to = useTranslations('organization');
  const tc = useTranslations('common');
  const can = useCan();
  const label = useLabel();
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [changing, setChanging] = useState(false);
  const unit = useQuery({
    queryKey: orgKeys.unit(unitId),
    queryFn: () => orgApi.unit(unitId),
    staleTime: 0,
  });
  if (unit.isPending) return <p className="text-sm text-muted-foreground">{tc('loading')}</p>;
  if (unit.error)
    return (
      <p role="alert" className="text-sm text-destructive">
        {errorMessage(unit.error)}
      </p>
    );
  const u = unit.data;
  const manage = can('organization.structure:manage');
  const current =
    u.versions.find((v) => v.validFrom <= date && (!v.validTo || date < v.validTo)) ??
    u.versions.at(-1)!;
  const tone = u.status === 'ACTIVE' ? 'success' : u.status === 'PLANNED' ? 'warning' : 'neutral';
  return (
    <Card role="region" aria-label={t('panel')}>
      <CardHeader>
        <div className="space-y-1">
          <CardTitle className="text-base">{label(current.labels, u.code)}</CardTitle>
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <code dir="ltr">{u.code}</code>
            <Badge tone={tone}>{ts(u.status)}</Badge>
          </p>
        </div>
        <Button variant="ghost" size="sm" onClick={() => onSelect(null)}>
          {t('deselect')}
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        {manage && u.status !== 'CLOSED' && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setChanging(true)}>
              {t('change')}
            </Button>
            <Button size="sm" variant="outline" onClick={() => onAddChild(u.id)}>
              <GitBranchPlus aria-hidden />
              {t('addChild')}
            </Button>
            <DateActionDialog
              title={t('closeTitle')}
              description={t('closeIntro')}
              confirmLabel={t('closeConfirm')}
              dateLabel={to('closeDate')}
              destructive
              onConfirm={(d) =>
                orgApi
                  .closeUnit(u.id, d)
                  .then((updated) => {
                    queryClient.setQueryData(orgKeys.unit(u.id), updated);
                    void queryClient.invalidateQueries({ queryKey: orgKeys.all });
                    toast.success(t('closed'));
                  })
                  .catch((e: unknown) => {
                    toast.error(errorMessage(e));
                    throw e;
                  })
              }
              trigger={(open) => (
                <Button size="sm" variant="outline" onClick={open}>
                  {to('close')}
                </Button>
              )}
            />
          </div>
        )}
        {can('employee.record:read') && <UnitMembersList unitId={u.id} date={date} />}
        <section aria-labelledby="unit-history" className="space-y-2">
          <h4 id="unit-history" className="text-xs font-semibold uppercase tracking-wide">
            {t('history')}
          </h4>
          <ol className="space-y-2">
            {[...u.versions].reverse().map((v) => (
              <li
                key={v.id}
                className={cn(
                  'rounded-md border p-2',
                  v.id === current.id && 'border-primary/50 bg-primary/5',
                )}
              >
                <p className="text-xs font-medium text-foreground">
                  {v.validTo
                    ? to('period', { from: format.date(v.validFrom), to: format.date(v.validTo) })
                    : to('since', { from: format.date(v.validFrom) })}
                </p>
                <p className="text-sm text-foreground">{label(v.labels, u.code)}</p>
                <p className="text-xs">
                  {label(v.unitType.labels, v.unitType.code)} ·{' '}
                  {v.parent
                    ? t('under', { parent: label(v.parent.labels, v.parent.code) })
                    : t('root')}
                  {v.costCenter && ` · ${v.costCenter.code}`}
                </p>
              </li>
            ))}
          </ol>
        </section>
      </CardContent>
      {changing && (
        <ChangeUnitDialog
          unit={u}
          onClose={() => setChanging(false)}
          onChanged={(updated) => queryClient.setQueryData(orgKeys.unit(u.id), updated)}
        />
      )}
    </Card>
  );
}

function StructureTab() {
  const t = useTranslations('organization.structure');
  const tc = useTranslations('common');
  const can = useCan();
  const errorMessage = useApiErrorMessage();
  const [companyId, setCompanyId] = useState('');
  const [date, setDate] = useState(todayIso());
  const [view, setView] = useState<'chart' | 'tree'>('chart');
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState<{ parentId: string | null } | null>(null);
  const companies = useQuery({
    queryKey: tenantKeys.companies({ limit: 100 }),
    queryFn: () => iamApi.companies({ limit: 100 }),
  });
  const effectiveCompany = companyId || companies.data?.data[0]?.id || '';
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date);
  const tree = useQuery({
    queryKey: orgKeys.tree(effectiveCompany, date),
    queryFn: () => orgApi.tree(effectiveCompany, date),
    enabled: Boolean(effectiveCompany) && validDate,
  });
  if (companies.data && companies.data.data.length === 0) {
    return <p className="text-sm text-muted-foreground">{t('noCompany')}</p>;
  }
  const nodes = tree.data?.nodes ?? [];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field id="org-company" label={t('company')}>
          <Select
            id="org-company"
            className="w-auto"
            value={effectiveCompany}
            onChange={(e) => {
              setCompanyId(e.target.value);
              setSelected(null);
            }}
          >
            {companies.data?.data.map((c) => (
              <option key={c.id} value={c.id}>
                {c.legalName} ({c.code})
              </option>
            ))}
          </Select>
        </Field>
        <Field id="org-date" label={t('date')}>
          <Input
            id="org-date"
            type="date"
            className="w-auto"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </Field>
        <Button variant="outline" size="sm" onClick={() => setDate(todayIso())}>
          {t('today')}
        </Button>
        <div
          role="tablist"
          aria-label={t('view')}
          className="inline-flex rounded-md border bg-card p-1"
        >
          {(['chart', 'tree'] as const).map((v) => (
            <button
              key={v}
              role="tab"
              type="button"
              aria-selected={view === v}
              onClick={() => setView(v)}
              className={cn(
                'rounded px-3 py-1 text-sm font-medium',
                view === v
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {t(`view_${v}`)}
            </button>
          ))}
        </div>
        {can('organization.structure:manage') && effectiveCompany && (
          <Button size="sm" onClick={() => setCreating({ parentId: null })}>
            <Plus aria-hidden />
            {t('createRoot')}
          </Button>
        )}
      </div>
      {tree.error && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(tree.error)}
        </p>
      )}
      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <div>
          {tree.isPending && effectiveCompany ? (
            <p className="text-sm text-muted-foreground">{tc('loading')}</p>
          ) : nodes.length === 0 ? (
            <p className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
              {t('empty')}
            </p>
          ) : view === 'chart' ? (
            <OrgChart nodes={nodes} selected={selected} onSelect={setSelected} />
          ) : (
            <OrgTreeList nodes={nodes} selected={selected} onSelect={setSelected} />
          )}
          <p className="mt-2 text-xs text-muted-foreground">
            {t('summary', {
              count: nodes.length,
              company: companies.data?.data.find((c) => c.id === effectiveCompany)?.legalName ?? '',
            })}
          </p>
        </div>
        {selected ? (
          <UnitPanel
            key={selected}
            unitId={selected}
            date={date}
            onSelect={setSelected}
            onAddChild={(parentId) => setCreating({ parentId })}
          />
        ) : (
          <p className="text-sm text-muted-foreground">{t('selectHint')}</p>
        )}
      </div>
      {creating && (
        <CreateUnitDialog
          companyId={effectiveCompany}
          parentId={creating.parentId}
          defaultDate={validDate ? date : todayIso()}
          onClose={() => setCreating(null)}
          onCreated={(u) => setSelected(u.id)}
        />
      )}
    </div>
  );
}

function UnitTypeDialog({ type, onClose }: { type?: UnitType; onClose: () => void }) {
  const t = useTranslations('organization.unitType');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [code, setCode] = useState(type?.code ?? '');
  const [labels, setLabels] = useState(toLabelsDraft(type?.labels));
  const [rank, setRank] = useState(String(type?.rank ?? 1));
  const [invalid, setInvalid] = useState(false);
  const save = useMutation({
    mutationFn: () =>
      type
        ? orgApi.updateUnitType(type.id, { labels: cleanLabels(labels), rank: Number(rank) })
        : orgApi.createUnitType({
            code: code.trim(),
            labels: cleanLabels(labels),
            rank: Number(rank),
          }),
    onSuccess: () => {
      toast.success(type ? t('updated') : t('created'));
      void queryClient.invalidateQueries({ queryKey: orgKeys.all });
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={type ? t('editTitle') : t('createTitle')}
        description={t('rankIntro')}
        closeLabel={tc('close')}
      >
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const ok = createUnitTypeSchema.safeParse({
              code: type ? type.code : code.trim(),
              labels: cleanLabels(labels),
              rank: Number(rank),
            }).success;
            setInvalid(!ok);
            if (ok) save.mutate();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="ut-code" label={t('code')}>
              <Input
                id="ut-code"
                dir="ltr"
                className="font-mono"
                disabled={Boolean(type)}
                maxLength={30}
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
              />
            </Field>
            <Field id="ut-rank" label={t('rank')} hint={t('rankHint')}>
              <Input
                id="ut-rank"
                type="number"
                min={1}
                max={20}
                value={rank}
                onChange={(e) => setRank(e.target.value)}
              />
            </Field>
          </div>
          <LabelsFields id="ut-label" value={labels} onChange={setLabels} />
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
              {type ? tc('save') : tc('create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function UnitTypesTab() {
  const t = useTranslations('organization.unitType');
  const tc = useTranslations('common');
  const can = useCan();
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<UnitType | 'new' | null>(null);
  const types = useQuery({ queryKey: orgKeys.unitTypes, queryFn: orgApi.unitTypes, staleTime: 0 });
  const manage = can('organization.structure:manage');
  const toggle = useMutation({
    mutationFn: (ty: UnitType) => orgApi.updateUnitType(ty.id, { isActive: !ty.isActive }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: orgKeys.all }),
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{t('intro')}</p>
        {manage && (
          <Button onClick={() => setEditing('new')}>
            <Plus aria-hidden />
            {t('create')}
          </Button>
        )}
      </div>
      {types.data?.length === 0 && <p className="text-sm text-muted-foreground">{t('empty')}</p>}
      <ul className="divide-y rounded-lg border bg-card">
        {types.data?.map((ty) => (
          <li key={ty.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
              {label(ty.labels, ty.code)}
              <code className="text-xs text-muted-foreground">{ty.code}</code>
              <Badge>{t('rankShort', { rank: ty.rank })}</Badge>
              {!ty.isActive && <Badge tone="warning">{t('inactive')}</Badge>}
            </p>
            {manage && (
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={() => setEditing(ty)}>
                  {tc('edit')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={toggle.isPending}
                  onClick={() => toggle.mutate(ty)}
                >
                  {ty.isActive ? t('deactivate') : t('activate')}
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {editing && (
        <UnitTypeDialog
          key={editing === 'new' ? 'new' : editing.id}
          type={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function JobsTab() {
  const t = useTranslations('organization.job');
  const tc = useTranslations('common');
  const can = useCan();
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const manage = can('organization.structure:manage');
  const jobs = useQuery({ queryKey: employeeKeys.jobs, queryFn: employeeApi.jobs, staleTime: 0 });
  const [editing, setEditing] = useState<{
    id?: string;
    code: string;
    labels: ReturnType<typeof toLabelsDraft>;
  } | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: employeeKeys.jobs });
  const save = useMutation({
    mutationFn: () =>
      editing?.id
        ? employeeApi.updateJob(editing.id, { labels: cleanLabels(editing.labels) })
        : employeeApi.createJob({
            code: editing!.code.trim(),
            labels: cleanLabels(editing!.labels),
          }),
    onSuccess: () => {
      toast.success(editing?.id ? t('updated') : t('created'));
      setEditing(null);
      void refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{t('intro')}</p>
        {manage && (
          <Button onClick={() => setEditing({ code: '', labels: toLabelsDraft() })}>
            <Plus aria-hidden />
            {t('create')}
          </Button>
        )}
      </div>
      {jobs.data?.length === 0 && <p className="text-sm text-muted-foreground">{t('empty')}</p>}
      <ul className="divide-y rounded-lg border bg-card">
        {jobs.data?.map((j) => (
          <li key={j.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
              {label(j.labels, j.code)}
              <code className="text-xs text-muted-foreground">{j.code}</code>
              {!j.isActive && <Badge tone="warning">{t('inactive')}</Badge>}
            </p>
            {manage && (
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setEditing({ id: j.id, code: j.code, labels: toLabelsDraft(j.labels) })
                  }
                >
                  {tc('edit')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    employeeApi
                      .updateJob(j.id, { isActive: !j.isActive })
                      .then(() => void refresh())
                      .catch((e: unknown) => toast.error(errorMessage(e)))
                  }
                >
                  {j.isActive ? t('deactivate') : t('activate')}
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {editing && (
        <Dialog open onOpenChange={(o) => !o && setEditing(null)}>
          <DialogContent
            title={editing.id ? t('editTitle') : t('createTitle')}
            closeLabel={tc('close')}
          >
            <form
              noValidate
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (
                  cleanLabels(editing.labels).fr &&
                  /^[A-Za-z0-9][A-Za-z0-9_-]{0,29}$/.test(editing.code.trim())
                )
                  save.mutate();
              }}
            >
              <Field id="job-code" label={t('code')}>
                <Input
                  id="job-code"
                  dir="ltr"
                  className="font-mono"
                  disabled={Boolean(editing.id)}
                  maxLength={30}
                  value={editing.code}
                  onChange={(e) => setEditing({ ...editing, code: e.target.value.toUpperCase() })}
                />
              </Field>
              <LabelsFields
                id="job-label"
                value={editing.labels}
                onChange={(labels) => setEditing({ ...editing, labels })}
              />
              <DialogFooter>
                <Button variant="outline" onClick={() => setEditing(null)}>
                  {tc('cancel')}
                </Button>
                <Button type="submit" disabled={save.isPending}>
                  {editing.id ? tc('save') : tc('create')}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

export function OrganizationPage() {
  const t = useTranslations('organization');
  const [tab, setTab] = useState<'structure' | 'types' | 'jobs'>('structure');
  return (
    <div className="space-y-6">
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      <div role="tablist" className="inline-flex rounded-md border bg-card p-1">
        {(['structure', 'types', 'jobs'] as const).map((k) => (
          <button
            key={k}
            role="tab"
            type="button"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={cn(
              'flex items-center gap-1.5 rounded px-3 py-1.5 text-sm font-medium',
              tab === k
                ? 'bg-primary text-primary-foreground'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {k === 'structure' && <Network aria-hidden className="size-4" />}
            {t(`tab_${k}`)}
          </button>
        ))}
      </div>
      {tab === 'structure' ? <StructureTab /> : tab === 'types' ? <UnitTypesTab /> : <JobsTab />}
    </div>
  );
}
