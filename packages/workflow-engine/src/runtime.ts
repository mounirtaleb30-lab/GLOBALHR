import {
  type CompiledExpression,
  type VariableSchema,
  compile,
  evaluateCondition,
} from '@ghr/expression-engine';
import type {
  ApproverResolver,
  ApproverRule,
  Effect,
  InstanceState,
  StepResult,
  Transition,
  WorkflowEvent,
  WorkflowGraph,
  WorkflowNode,
} from './types.js';
import { validateGraph } from './validate.js';

export class WorkflowError extends Error {
  constructor(
    readonly code:
      | 'INVALID_GRAPH'
      | 'NOT_RUNNING'
      | 'NOT_WAITING'
      | 'NOT_ASSIGNEE'
      | 'ALREADY_DECIDED'
      | 'TOO_MANY_STEPS',
    message: string,
  ) {
    super(message);
    this.name = 'WorkflowError';
  }
}

/** Copie profonde de l'état (JSON pur) : l'état reçu n'est jamais modifié */
const cloneState = (state: InstanceState): InstanceState =>
  JSON.parse(JSON.stringify(state)) as InstanceState;

/** Garde-fou : nombre maximal de nœuds traversés lors d'un même avancement */
const MAX_STEPS_PER_ADVANCE = 1_000;

type Context = Readonly<Record<string, unknown>>;

/**
 * Exécution d'un graphe PUBLIÉ (donc valide). Déterministe et sans effet de bord : chaque
 * appel renvoie le nouvel état et la liste des effets que l'hôte doit réaliser (tâches,
 * notifications, minuteries, actions). L'état reçu n'est jamais modifié.
 */
export class WorkflowRuntime {
  private readonly nodes = new Map<string, WorkflowNode>();
  private readonly outgoing = new Map<string, Transition[]>();
  private readonly incomingCount = new Map<string, number>();
  private readonly conditions = new Map<string, CompiledExpression>();

  constructor(
    private readonly graph: WorkflowGraph,
    private readonly schema: VariableSchema,
    private readonly resolve: ApproverResolver,
  ) {
    const issues = validateGraph(graph, schema);
    if (issues.length) {
      throw new WorkflowError(
        'INVALID_GRAPH',
        issues.map((i) => `${i.code}${i.nodeKey ? `@${i.nodeKey}` : ''}`).join(', '),
      );
    }
    for (const node of graph.nodes) {
      this.nodes.set(node.key, node);
      if (node.type === 'condition') {
        this.conditions.set(node.key, compile(node.expression, schema, { expect: 'boolean' }));
      }
    }
    for (const t of graph.transitions) {
      this.outgoing.set(t.from, [...(this.outgoing.get(t.from) ?? []), t]);
      this.incomingCount.set(t.to, (this.incomingCount.get(t.to) ?? 0) + 1);
    }
  }

  start(context: Context): StepResult {
    const state: InstanceState = {
      status: 'RUNNING',
      waiting: [],
      approvals: {},
      joins: {},
      path: [],
    };
    const effects: Effect[] = [];
    const start = this.graph.nodes.find((n) => n.type === 'start')!;
    this.advance(state, [start.key], effects, context);
    return { state, effects };
  }

  apply(current: InstanceState, event: WorkflowEvent, context: Context): StepResult {
    if (current.status !== 'RUNNING')
      throw new WorkflowError('NOT_RUNNING', `Instance is ${current.status}`);
    const state = cloneState(current);
    const effects: Effect[] = [];

    if (event.type === 'CANCEL') {
      this.terminate(state, 'CANCELLED', effects);
      return { state, effects };
    }
    if (!state.waiting.includes(event.nodeKey)) {
      throw new WorkflowError('NOT_WAITING', `Node ${event.nodeKey} is not waiting`);
    }
    const node = this.nodes.get(event.nodeKey)!;

    if (event.type === 'TIMER_FIRED') {
      if (node.type !== 'wait')
        throw new WorkflowError('NOT_WAITING', `Node ${node.key} is not a timer`);
      state.waiting = state.waiting.filter((k) => k !== node.key);
      this.advance(state, this.next(node.key), effects, context);
      return { state, effects };
    }

    // Décision sur une approbation
    const pending = state.approvals[node.key];
    if (!pending) throw new WorkflowError('NOT_WAITING', `Node ${node.key} is not an approval`);
    if (!pending.assignees.includes(event.userId)) {
      throw new WorkflowError('NOT_ASSIGNEE', 'This user is not an approver of this step');
    }
    if (pending.decisions[event.userId])
      throw new WorkflowError('ALREADY_DECIDED', 'Decision already recorded');
    pending.decisions[event.userId] = event.decision;

    const approvals = Object.values(pending.decisions).filter((d) => d === 'APPROVE').length;
    const outcome =
      event.decision === 'REJECT'
        ? 'REJECTED'
        : pending.mode === 'ANY' || approvals === pending.assignees.length
          ? 'APPROVED'
          : null;
    if (outcome) {
      state.waiting = state.waiting.filter((k) => k !== node.key);
      delete state.approvals[node.key];
      effects.push({ type: 'CANCEL_TASKS', nodeKey: node.key }); // tâches restantes de l'étape
      this.advance(state, this.next(node.key, outcome), effects, context);
    }
    return { state, effects };
  }

  private next(key: string, outcome?: Transition['outcome']): string[] {
    const outs = this.outgoing.get(key) ?? [];
    return outs.filter((t) => t.outcome === outcome).map((t) => t.to);
  }

  private resolveAll(rules: ApproverRule[]): string[] {
    return [...new Set(rules.flatMap((rule) => this.resolve(rule)))].sort();
  }

  private terminate(
    state: InstanceState,
    status: Exclude<InstanceState['status'], 'RUNNING'>,
    effects: Effect[],
    error?: string,
  ) {
    for (const key of Object.keys(state.approvals))
      effects.push({ type: 'CANCEL_TASKS', nodeKey: key });
    state.status = status;
    state.waiting = [];
    state.approvals = {};
    state.joins = {};
    if (error) state.error = error;
    effects.push({ type: 'COMPLETED', status });
  }

  private advance(
    state: InstanceState,
    queue: string[],
    effects: Effect[],
    context: Context,
  ): void {
    let steps = 0;
    while (queue.length && state.status === 'RUNNING') {
      if (++steps > MAX_STEPS_PER_ADVANCE)
        throw new WorkflowError('TOO_MANY_STEPS', 'Workflow did not settle');
      const node = this.nodes.get(queue.shift()!)!;
      state.path.push(node.key);
      switch (node.type) {
        case 'start':
          queue.push(...this.next(node.key));
          break;
        case 'condition': {
          const ok = evaluateCondition(this.conditions.get(node.key)!, this.schema, context);
          queue.push(...this.next(node.key, ok ? 'TRUE' : 'FALSE'));
          break;
        }
        case 'parallel':
          queue.push(...(this.outgoing.get(node.key) ?? []).map((t) => t.to));
          break;
        case 'join': {
          const arrived = (state.joins[node.key] ?? 0) + 1;
          if (arrived >= this.incomingCount.get(node.key)!) {
            delete state.joins[node.key];
            queue.push(...this.next(node.key));
          } else {
            state.joins[node.key] = arrived;
          }
          break;
        }
        case 'notification':
          effects.push({
            type: 'NOTIFY',
            nodeKey: node.key,
            template: node.template,
            recipients: this.resolveAll(node.recipients),
          });
          queue.push(...this.next(node.key));
          break;
        case 'action':
          effects.push({
            type: 'RUN_ACTION',
            nodeKey: node.key,
            action: node.action,
            params: node.params,
          });
          queue.push(...this.next(node.key));
          break;
        case 'wait':
          state.waiting.push(node.key);
          effects.push({ type: 'START_TIMER', nodeKey: node.key, hours: node.hours });
          break;
        case 'approval': {
          let assignees = this.resolveAll(node.approvers);
          if (assignees.length === 0 && node.escalation?.length)
            assignees = this.resolveAll(node.escalation);
          if (assignees.length === 0) {
            this.terminate(state, 'ERROR', effects, `No approver found for step ${node.key}`);
            break;
          }
          state.waiting.push(node.key);
          state.approvals[node.key] = { mode: node.mode, assignees, decisions: {} };
          effects.push({
            type: 'CREATE_TASKS',
            nodeKey: node.key,
            assignees,
            ...(node.slaHours ? { slaHours: node.slaHours } : {}),
          });
          break;
        }
        case 'end':
          this.terminate(state, node.result, effects);
          break;
      }
    }
  }
}

export interface SimulationStep {
  nodeKey: string;
  effect: Effect;
}

export interface SimulationResult {
  status: InstanceState['status'];
  path: string[];
  steps: SimulationStep[];
  error?: string;
}

/**
 * Simulation d'un parcours pour l'éditeur : validateurs fictifs (libellé de la règle),
 * décisions scriptées par étape (APPROVE par défaut), minuteries déclenchées aussitôt.
 */
export function simulate(
  graph: WorkflowGraph,
  schema: VariableSchema,
  context: Context,
  decisions: Readonly<Record<string, 'APPROVE' | 'REJECT'>> = {},
  resolver: ApproverResolver = describeRule,
): SimulationResult {
  const runtime = new WorkflowRuntime(graph, schema, resolver);
  const steps: SimulationStep[] = [];
  const record = (effects: Effect[]) =>
    effects.forEach((effect) =>
      steps.push({ nodeKey: 'nodeKey' in effect ? effect.nodeKey : '', effect }),
    );
  let { state, effects } = runtime.start(context);
  record(effects);
  for (let guard = 0; state.status === 'RUNNING' && guard < 500; guard++) {
    const key = state.waiting[0];
    if (!key) break;
    const pending = state.approvals[key];
    const event: WorkflowEvent = pending
      ? {
          type: 'DECISION',
          nodeKey: key,
          userId: pending.assignees.find((a) => !pending.decisions[a])!,
          decision: decisions[key] ?? 'APPROVE',
        }
      : { type: 'TIMER_FIRED', nodeKey: key };
    ({ state, effects } = runtime.apply(state, event, context));
    record(effects);
  }
  return {
    status: state.status,
    path: state.path,
    steps,
    ...(state.error ? { error: state.error } : {}),
  };
}

/** Validateur fictif lisible (simulation) */
export function describeRule(rule: ApproverRule): string[] {
  switch (rule.type) {
    case 'ROLE':
      return [`role:${rule.roleCode}`];
    case 'USER':
      return [`user:${rule.userId}`];
    case 'INITIATOR_MANAGER':
      return [`initiator-manager:N+${rule.level}`];
    case 'SUBJECT_MANAGER':
      return [`subject-manager:N+${rule.level}`];
    case 'ORG_UNIT_HEAD':
      return ['org-unit-head'];
  }
}
