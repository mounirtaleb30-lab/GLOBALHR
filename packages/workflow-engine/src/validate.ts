import { ExpressionError, type VariableSchema, compile } from '@ghr/expression-engine';
import {
  WORKFLOW_ACTIONS,
  type Transition,
  type WorkflowGraph,
  type WorkflowNode,
} from './types.js';

/** Codes stables des anomalies (traduits par l'interface) */
export const GRAPH_ISSUE_CODES = [
  'NO_START',
  'MULTIPLE_START',
  'NO_END',
  'DUPLICATE_KEY',
  'INVALID_KEY',
  'UNKNOWN_NODE',
  'INVALID_OUTCOME',
  'MISSING_OUTCOME',
  'DUPLICATE_OUTCOME',
  'NO_OUTGOING',
  'END_HAS_OUTGOING',
  'START_HAS_INCOMING',
  'TOO_MANY_OUTGOING',
  'UNREACHABLE',
  'CYCLE',
  'JOIN_INCOMING',
  'PARALLEL_OUTGOING',
  'NO_APPROVER',
  'INVALID_EXPRESSION',
  'INVALID_ACTION',
  'INVALID_DURATION',
  'TOO_LARGE',
] as const;

export interface GraphIssue {
  code: (typeof GRAPH_ISSUE_CODES)[number];
  nodeKey?: string;
  detail?: string;
}
export const MAX_NODES = 100;
const KEY = /^[a-z][a-z0-9_]{0,49}$/;

/** Sorties attendues selon le type de nœud */
function expectedOutcomes(
  node: WorkflowNode,
): readonly (Transition['outcome'] | undefined)[] | 'MANY' | 'NONE' {
  switch (node.type) {
    case 'approval':
      return ['APPROVED', 'REJECTED'];
    case 'condition':
      return ['TRUE', 'FALSE'];
    case 'parallel':
      return 'MANY';
    case 'end':
      return 'NONE';
    default:
      return [undefined];
  }
}

/**
 * Valide un graphe AVANT publication : structure, accessibilité depuis le départ, absence de
 * cycle (terminaison garantie), sorties cohérentes avec le type de chaque nœud, conditions
 * compilées et typées par le moteur d'expressions (variables de l'objet du workflow).
 */
export function validateGraph(graph: WorkflowGraph, schema: VariableSchema): GraphIssue[] {
  const issues: GraphIssue[] = [];
  if (graph.nodes.length > MAX_NODES) return [{ code: 'TOO_LARGE', detail: String(MAX_NODES) }];

  const nodes = new Map<string, WorkflowNode>();
  for (const node of graph.nodes) {
    if (!KEY.test(node.key)) issues.push({ code: 'INVALID_KEY', nodeKey: node.key });
    if (nodes.has(node.key)) issues.push({ code: 'DUPLICATE_KEY', nodeKey: node.key });
    nodes.set(node.key, node);
  }
  const starts = graph.nodes.filter((n) => n.type === 'start');
  if (starts.length === 0) issues.push({ code: 'NO_START' });
  if (starts.length > 1) issues.push({ code: 'MULTIPLE_START' });
  if (!graph.nodes.some((n) => n.type === 'end')) issues.push({ code: 'NO_END' });

  const outgoing = new Map<string, Transition[]>();
  const incoming = new Map<string, number>();
  for (const t of graph.transitions) {
    if (!nodes.has(t.from)) issues.push({ code: 'UNKNOWN_NODE', nodeKey: t.from });
    if (!nodes.has(t.to)) issues.push({ code: 'UNKNOWN_NODE', nodeKey: t.to });
    outgoing.set(t.from, [...(outgoing.get(t.from) ?? []), t]);
    incoming.set(t.to, (incoming.get(t.to) ?? 0) + 1);
  }

  for (const node of graph.nodes) {
    const outs = outgoing.get(node.key) ?? [];
    const expected = expectedOutcomes(node);
    if (expected === 'NONE') {
      if (outs.length) issues.push({ code: 'END_HAS_OUTGOING', nodeKey: node.key });
    } else if (expected === 'MANY') {
      if (outs.length < 2) issues.push({ code: 'PARALLEL_OUTGOING', nodeKey: node.key });
      if (outs.some((t) => t.outcome)) issues.push({ code: 'INVALID_OUTCOME', nodeKey: node.key });
    } else if (outs.length === 0) {
      issues.push({ code: 'NO_OUTGOING', nodeKey: node.key });
    } else {
      for (const t of outs) {
        if (!expected.includes(t.outcome))
          issues.push({ code: 'INVALID_OUTCOME', nodeKey: node.key, detail: t.outcome });
      }
      for (const outcome of expected) {
        const count = outs.filter((t) => t.outcome === outcome).length;
        if (count === 0)
          issues.push({ code: 'MISSING_OUTCOME', nodeKey: node.key, detail: outcome ?? 'NEXT' });
        if (count > 1) {
          issues.push({
            code: outcome ? 'DUPLICATE_OUTCOME' : 'TOO_MANY_OUTGOING',
            nodeKey: node.key,
            detail: outcome,
          });
        }
      }
    }
    if (node.type === 'start' && (incoming.get(node.key) ?? 0) > 0) {
      issues.push({ code: 'START_HAS_INCOMING', nodeKey: node.key });
    }
    if (node.type === 'join' && (incoming.get(node.key) ?? 0) < 2) {
      issues.push({ code: 'JOIN_INCOMING', nodeKey: node.key });
    }
    if (node.type === 'approval' && node.approvers.length === 0) {
      issues.push({ code: 'NO_APPROVER', nodeKey: node.key });
    }
    if (node.type === 'notification' && node.recipients.length === 0) {
      issues.push({ code: 'NO_APPROVER', nodeKey: node.key });
    }
    if (
      node.type === 'approval' &&
      node.slaHours !== undefined &&
      !(node.slaHours > 0 && node.slaHours <= 8760)
    ) {
      issues.push({ code: 'INVALID_DURATION', nodeKey: node.key });
    }
    if (node.type === 'wait' && !(node.hours > 0 && node.hours <= 8760)) {
      issues.push({ code: 'INVALID_DURATION', nodeKey: node.key });
    }
    if (node.type === 'action' && !(WORKFLOW_ACTIONS as readonly string[]).includes(node.action)) {
      issues.push({ code: 'INVALID_ACTION', nodeKey: node.key, detail: node.action });
    }
    if (node.type === 'condition') {
      try {
        compile(node.expression, schema, { expect: 'boolean' });
      } catch (error) {
        issues.push({
          code: 'INVALID_EXPRESSION',
          nodeKey: node.key,
          detail: error instanceof ExpressionError ? `${error.code}: ${error.message}` : 'invalid',
        });
      }
    }
  }

  // Accessibilité et absence de cycle (parcours en profondeur depuis le départ)
  const start = starts[0];
  if (start) {
    const state = new Map<string, 'visiting' | 'done'>();
    const visit = (key: string): void => {
      state.set(key, 'visiting');
      for (const t of outgoing.get(key) ?? []) {
        const s = state.get(t.to);
        if (s === 'visiting') issues.push({ code: 'CYCLE', nodeKey: t.to });
        else if (!s && nodes.has(t.to)) visit(t.to);
      }
      state.set(key, 'done');
    };
    visit(start.key);
    for (const node of graph.nodes) {
      if (!state.has(node.key)) issues.push({ code: 'UNREACHABLE', nodeKey: node.key });
    }
  }
  return issues;
}
