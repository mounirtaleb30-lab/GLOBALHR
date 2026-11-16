'use client';

import '@xyflow/react/dist/style.css';
import {
  BUILDER_NODE_TYPES,
  type BuilderGraph,
  type BuilderNode,
  type SimulationResultDto,
  TENANT_ADMIN_ROLE,
  type WorkflowDefinitionDetail,
  type WorkflowSubjectType,
  subjectVariableSchema,
} from '@ghr/contracts';
import { type WorkflowGraph, validateGraph } from '@ghr/workflow-engine';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Background,
  type Connection,
  Controls,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
  ReactFlow,
} from '@xyflow/react';
import { ArrowLeft, Plus, Save, Upload } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog, PageHeader, useFormatDate, useLabel } from '@/features/shared/ui';
import { useCan } from '@/features/tenant/session';
import { Link } from '@/i18n/navigation';
import { useColorMode } from '@/lib/appearance';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { workflowApi, workflowKeys } from '../api';
import { type CanvasNodeData, NODE_TYPES, SOURCE_HANDLES } from './nodes';
import { NodePanel } from './node-panel';
import { SimulationPanel } from './simulation-panel';

type Transition = BuilderGraph['transitions'][number];

/** Sérialisation à clés triées (comparaison indépendante de l'ordre des propriétés) */
function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.keys(value)
    .sort()
    .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`)
    .join(',')}}`;
}

function nextKey(graph: BuilderGraph, type: string): string {
  let n = 1;
  while (graph.nodes.some((x) => x.key === `${type}_${n}`)) n++;
  return `${type}_${n}`;
}

export function DesignerPage({ id }: { id: string }) {
  const colorMode = useColorMode();
  const t = useTranslations('workflow.designer');
  const tw = useTranslations('workflow');
  const tc = useTranslations('common');
  const locale = useLocale();
  const label = useLabel();
  const can = useCan();
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const detail = useQuery({
    queryKey: workflowKeys.definition(id),
    queryFn: () => workflowApi.definition(id),
    staleTime: 0,
  });
  const [graph, setGraph] = useState<BuilderGraph | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [simulation, setSimulation] = useState<SimulationResultDto | null>(null);

  // Le graphe local est (ré)initialisé à chaque réponse du serveur
  useEffect(() => {
    if (detail.data) setGraph(detail.data.graph);
  }, [detail.data]);

  const d = detail.data;
  // « Modifié » = différent de la version enregistrée (comparaison canonique : la base
  // réordonne les clés JSON ; React Flow peut émettre des changements sans effet)
  const dirty = Boolean(graph && d && canonical(graph) !== canonical(d.graph));
  const subjectType = (d?.subjectType ?? 'ROLE_ASSIGNMENT') as WorkflowSubjectType;
  const manage = can('workflow.definition:manage');
  const readOnly = !d?.editable || !manage;

  // Validation EN DIRECT, avec le même moteur que le serveur
  const issues = useMemo(
    () =>
      graph
        ? validateGraph(graph as unknown as WorkflowGraph, subjectVariableSchema(subjectType))
        : [],
    [graph, subjectType],
  );
  const issueKeys = new Set(issues.map((i) => i.nodeKey));

  const outcomeLabels: Record<string, string> = {
    APPROVED: t('outcome_APPROVED'),
    REJECTED: t('outcome_REJECTED'),
    TRUE: t('outcome_TRUE'),
    FALSE: t('outcome_FALSE'),
    next: '',
  };

  const subtitle = (node: BuilderNode): string => {
    if (node.type === 'approval') {
      const who = node.approvers
        .map((a) => (a.type === 'ROLE' ? a.roleCode : t('approverUser')))
        .join(', ');
      return `${node.mode === 'ALL' ? t('modeAllShort') : t('modeAnyShort')} · ${who}`;
    }
    if (node.type === 'condition') return node.expression;
    if (node.type === 'end')
      return node.result === 'APPROVED' ? t('resultApproved') : t('resultRejected');
    return '';
  };

  const update = (next: BuilderGraph) => {
    setGraph(next);
    setSimulation(null);
  };

  const nodes: Node[] = useMemo(
    () =>
      (graph?.nodes ?? []).map((node, index) => ({
        id: node.key,
        type: 'workflow',
        position: node.position ?? { x: index * 220, y: 120 },
        selected: node.key === selected,
        deletable: !readOnly && node.type !== 'start',
        draggable: !readOnly,
        data: {
          node,
          hasIssue: issueKeys.has(node.key),
          onPath: simulation?.path.includes(node.key) ?? false,
          outcomeLabels,
          subtitle: subtitle(node),
        } satisfies CanvasNodeData,
      })),
    // Dépendances : les libellés dérivent de la langue (locale) et du graphe
    [graph, selected, readOnly, issues, simulation, locale],
  );

  const edges: Edge[] = useMemo(
    () =>
      (graph?.transitions ?? []).map((tr) => ({
        id: `${tr.from}->${tr.to}:${tr.outcome ?? 'next'}`,
        source: tr.from,
        target: tr.to,
        sourceHandle: tr.outcome ?? 'next',
        label: tr.outcome ? outcomeLabels[tr.outcome] : undefined,
        deletable: !readOnly,
        animated: Boolean(simulation?.path.includes(tr.from) && simulation.path.includes(tr.to)),
      })),
    // Dépendances : les libellés dérivent de la langue (locale) et du graphe
    [graph, readOnly, simulation, locale],
  );

  const onNodesChange = (changes: NodeChange[]) => {
    if (!graph) return;
    let next = graph;
    for (const change of changes) {
      if (change.type === 'select' && change.selected) setSelected(change.id);
      if (readOnly) continue;
      if (change.type === 'position' && change.position) {
        next = {
          ...next,
          nodes: next.nodes.map((n) =>
            n.key === change.id
              ? {
                  ...n,
                  position: {
                    x: Math.round(change.position!.x),
                    y: Math.round(change.position!.y),
                  },
                }
              : n,
          ),
        };
      }
      if (change.type === 'remove') {
        next = {
          nodes: next.nodes.filter((n) => n.key !== change.id || n.type === 'start'),
          transitions: next.transitions.filter(
            (tr) => tr.from !== change.id && tr.to !== change.id,
          ),
        };
        if (selected === change.id) setSelected(null);
      }
    }
    if (next !== graph) update(next);
  };

  const onEdgesChange = (changes: EdgeChange[]) => {
    if (!graph || readOnly) return;
    const removed = new Set(changes.filter((c) => c.type === 'remove').map((c) => c.id));
    if (removed.size) {
      update({
        ...graph,
        transitions: graph.transitions.filter(
          (tr) => !removed.has(`${tr.from}->${tr.to}:${tr.outcome ?? 'next'}`),
        ),
      });
    }
  };

  const onConnect = (connection: Connection) => {
    if (
      !graph ||
      readOnly ||
      !connection.source ||
      !connection.target ||
      connection.source === connection.target
    )
      return;
    const source = graph.nodes.find((n) => n.key === connection.source);
    if (!source) return;
    const handle = connection.sourceHandle ?? 'next';
    const outcome = handle === 'next' ? undefined : (handle as Transition['outcome']);
    const transition: Transition = {
      from: connection.source,
      to: connection.target,
      ...(outcome ? { outcome } : {}),
    };
    // Une sortie nommée (ou unique) n'a qu'une cible : elle est remplacée ; un « parallèle » en a plusieurs
    const kept = graph.transitions.filter(
      (tr) =>
        !(
          tr.from === transition.from &&
          (source.type === 'parallel' ? tr.to === transition.to : tr.outcome === transition.outcome)
        ),
    );
    update({ ...graph, transitions: [...kept, transition] });
  };

  const addNode = (type: (typeof BUILDER_NODE_TYPES)[number]) => {
    if (!graph) return;
    const key = nextKey(graph, type);
    const labels = { fr: t(`nodeTypes.${type}`) };
    const position = {
      x: Math.max(0, ...graph.nodes.map((n) => n.position?.x ?? 0)) + 240,
      y: 120,
    };
    const base = { key, labels, position };
    const node: BuilderNode =
      type === 'approval'
        ? { ...base, type, approvers: [{ type: 'ROLE', roleCode: TENANT_ADMIN_ROLE }], mode: 'ANY' }
        : type === 'condition'
          ? { ...base, type, expression: '' }
          : type === 'end'
            ? { ...base, type, result: 'APPROVED' }
            : ({ ...base, type } as BuilderNode);
    update({ ...graph, nodes: [...graph.nodes, node] });
    setSelected(key);
  };

  const onSaved = (data: WorkflowDefinitionDetail, message: string) => {
    queryClient.setQueryData(workflowKeys.definition(id), data);
    void queryClient.invalidateQueries({ queryKey: workflowKeys.definitions });
    toast.success(message);
  };
  const save = useMutation({
    mutationFn: () => workflowApi.saveDraft(id, graph!),
    onSuccess: (data) => onSaved(data, t('saved')),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const publish = useMutation({
    mutationFn: () => workflowApi.publish(id),
    onSuccess: (data) => onSaved(data, t('published')),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const discard = useMutation({
    mutationFn: () => workflowApi.discardDraft(id),
    onSuccess: (data) => onSaved(data, t('discarded')),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const toggle = useMutation({
    mutationFn: (isActive: boolean) => workflowApi.update(id, { isActive }),
    onSuccess: (data) => onSaved(data, data.isActive ? t('activated') : t('deactivated')),
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (detail.isPending || !graph)
    return <p className="text-sm text-muted-foreground">{tc('loading')}</p>;
  if (detail.error)
    return (
      <p role="alert" className="text-sm text-destructive">
        {errorMessage(detail.error)}
      </p>
    );
  const definition = d!;
  const selectedNode = graph.nodes.find((n) => n.key === selected) ?? null;
  const issueText = (i: (typeof issues)[number]) => {
    const node = graph.nodes.find((n) => n.key === i.nodeKey);
    const where = node ? `${label(node.labels, node.key)} : ` : '';
    return `${where}${t(`issues.${i.code}`)}`;
  };

  return (
    <div className="space-y-4">
      <Link
        href="/app/workflows"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="size-4 rtl:rotate-180" />
        {tw('title')}
      </Link>
      <PageHeader
        title={label(definition.labels, definition.code)}
        subtitle={`${definition.code} · ${tw(`subjects.${definition.subjectType}`)}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={definition.isActive ? 'success' : 'neutral'}>
              {definition.isActive ? tw('active') : tw('inactive')}
            </Badge>
            {manage && definition.currentVersion !== null && (
              <Button
                variant="outline"
                size="sm"
                disabled={toggle.isPending}
                onClick={() => toggle.mutate(!definition.isActive)}
              >
                {definition.isActive ? t('deactivate') : t('activate')}
              </Button>
            )}
          </div>
        }
      />

      {manage && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-card p-2">
          {definition.editable ? (
            <>
              <span className="text-xs font-medium text-muted-foreground">{t('palette')}</span>
              {BUILDER_NODE_TYPES.filter((type) => type !== 'start').map((type) => (
                <Button key={type} variant="outline" size="sm" onClick={() => addNode(type)}>
                  <Plus aria-hidden />
                  {t(`nodeTypes.${type}`)}
                </Button>
              ))}
              <span className="mx-1 h-6 w-px bg-border" />
              <Button size="sm" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>
                <Save aria-hidden />
                {t('save')}
              </Button>
              <ConfirmDialog
                title={t('publishTitle')}
                description={t('publishIntro')}
                confirmLabel={t('publish')}
                disabled={dirty || issues.length > 0}
                onConfirm={() => publish.mutateAsync()}
                trigger={(open) => (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={dirty || issues.length > 0}
                    onClick={open}
                  >
                    <Upload aria-hidden />
                    {t('publish')}
                  </Button>
                )}
              />
              {definition.versions.length > 1 && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={discard.isPending}
                  onClick={() => discard.mutate()}
                >
                  {t('discard')}
                </Button>
              )}
              {dirty && <span className="text-xs text-warning">{t('unsaved')}</span>}
            </>
          ) : (
            <>
              <span className="text-sm text-muted-foreground">
                {t('readOnlyVersion', { version: definition.currentVersion ?? 1 })}
              </span>
              <Button size="sm" disabled={save.isPending} onClick={() => save.mutate()}>
                {t('newVersion')}
              </Button>
            </>
          )}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
        <div dir="ltr" className="h-[32rem] overflow-hidden rounded-lg border bg-card">
          <ReactFlow
            colorMode={colorMode}
            nodes={nodes}
            edges={edges}
            nodeTypes={NODE_TYPES}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onPaneClick={() => setSelected(null)}
            nodesConnectable={!readOnly}
            fitView
            proOptions={{ hideAttribution: true }}
          >
            <Background />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>{selectedNode ? t('nodeSettings') : t('help')}</CardTitle>
            </CardHeader>
            <CardContent>
              {selectedNode ? (
                <NodePanel
                  key={selectedNode.key}
                  node={selectedNode}
                  subjectType={subjectType}
                  readOnly={readOnly}
                  onChange={(node) =>
                    update({
                      ...graph,
                      nodes: graph.nodes.map((n) => (n.key === node.key ? node : n)),
                    })
                  }
                  onDelete={() => onNodesChange([{ type: 'remove', id: selectedNode.key }])}
                />
              ) : (
                <p className="text-xs">{t('helpText')}</p>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>{t('issuesTitle')}</CardTitle>
              <Badge tone={issues.length ? 'destructive' : 'success'}>{issues.length}</Badge>
            </CardHeader>
            <CardContent>
              {issues.length === 0 ? (
                <p className="text-success">{t('noIssues')}</p>
              ) : (
                <ul className="list-disc space-y-1 ps-4 text-destructive">
                  {issues.map((i, index) => (
                    <li key={index}>
                      <button
                        type="button"
                        className="text-start hover:underline"
                        onClick={() => i.nodeKey && setSelected(i.nodeKey)}
                      >
                        {issueText(i)}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>{t('simulation')}</CardTitle>
            </CardHeader>
            <CardContent>
              <SimulationPanel
                definitionId={id}
                subjectType={subjectType}
                graph={graph}
                disabled={dirty || issues.length > 0}
                onResult={setSimulation}
              />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>{t('versions')}</CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="space-y-1">
                {definition.versions.map((v) => (
                  <li key={v.id} className="flex items-center justify-between gap-2">
                    <span>v{v.versionNumber}</span>
                    <span className="flex items-center gap-2 text-xs">
                      {v.publishedAt && format.date(v.publishedAt)}
                      <Badge
                        tone={
                          v.status === 'PUBLISHED'
                            ? 'success'
                            : v.status === 'DRAFT'
                              ? 'warning'
                              : 'neutral'
                        }
                      >
                        {tw(`enums.version.${v.status}`)}
                      </Badge>
                      <span title={t('instances')}>{v.instanceCount}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {t('handlesHint', {
          list: SOURCE_HANDLES.approval.map((h) => outcomeLabels[h]).join(' / '),
        })}
      </p>
    </div>
  );
}
