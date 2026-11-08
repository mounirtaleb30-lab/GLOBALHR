'use client';

import type { BuilderNode } from '@ghr/contracts';
import { Handle, type NodeProps, Position } from '@xyflow/react';
import {
  CheckCircle2,
  CircleDot,
  GitBranch,
  GitFork,
  GitMerge,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { useLocale } from 'next-intl';
import { cn } from '@/lib/utils';

export interface CanvasNodeData extends Record<string, unknown> {
  node: BuilderNode;
  hasIssue: boolean;
  onPath: boolean;
  outcomeLabels: Record<string, string>;
  subtitle: string;
}

const ICONS = {
  start: CircleDot,
  approval: UserCheck,
  condition: GitBranch,
  parallel: GitFork,
  join: GitMerge,
  end: CheckCircle2,
} as const;

/** Sorties nommées (poignées) par type : la transition créée porte l'issue correspondante */
export const SOURCE_HANDLES: Record<BuilderNode['type'], string[]> = {
  start: ['next'],
  approval: ['APPROVED', 'REJECTED'],
  condition: ['TRUE', 'FALSE'],
  parallel: ['next'],
  join: ['next'],
  end: [],
};

const HANDLE_TONE: Record<string, string> = {
  APPROVED: '!bg-success',
  TRUE: '!bg-success',
  REJECTED: '!bg-destructive',
  FALSE: '!bg-destructive',
  next: '!bg-primary',
};

export function WorkflowCanvasNode({ data, selected }: NodeProps) {
  const { node, hasIssue, onPath, outcomeLabels, subtitle } = data as CanvasNodeData;
  const locale = useLocale();
  const Icon = node.type === 'end' && node.result === 'REJECTED' ? XCircle : ICONS[node.type];
  const handles = SOURCE_HANDLES[node.type];
  return (
    <div
      className={cn(
        'min-w-40 max-w-56 rounded-lg border-2 bg-card px-3 py-2 text-start shadow-sm',
        selected ? 'border-primary' : hasIssue ? 'border-destructive' : 'border-border',
        onPath && 'ring-2 ring-success ring-offset-2',
      )}
    >
      {node.type !== 'start' && (
        <Handle type="target" position={Position.Left} className="!size-3 !bg-muted-foreground" />
      )}
      <p className="flex items-center gap-1.5 text-sm font-medium">
        <Icon aria-hidden className="size-4 shrink-0 text-primary" />
        <span className="truncate">{node.labels[locale] ?? node.labels.fr}</span>
      </p>
      {subtitle && <p className="mt-0.5 truncate text-xs text-muted-foreground">{subtitle}</p>}
      {handles.map((handle, index) => (
        <Handle
          key={handle}
          id={handle}
          type="source"
          position={Position.Right}
          style={{ top: `${((index + 1) / (handles.length + 1)) * 100}%` }}
          className={cn('!size-3', HANDLE_TONE[handle])}
          title={outcomeLabels[handle]}
        />
      ))}
      {handles.length > 1 && (
        <div className="pointer-events-none absolute -end-1 top-0 flex h-full translate-x-full flex-col justify-around ps-2 text-[10px] text-muted-foreground">
          {handles.map((h) => (
            <span key={h}>{outcomeLabels[h]}</span>
          ))}
        </div>
      )}
    </div>
  );
}

export const NODE_TYPES = { workflow: WorkflowCanvasNode };
