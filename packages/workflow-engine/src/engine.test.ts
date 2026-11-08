import type { VariableSchema } from '@ghr/expression-engine';
import { describe, expect, it } from 'vitest';
import {
  type ApproverRule,
  type Transition,
  type WorkflowGraph,
  type WorkflowNode,
  WorkflowError,
  WorkflowRuntime,
  simulate,
  validateGraph,
} from './index.js';

const schema: VariableSchema = { amount: 'number', category: 'string' };
const L = (fr: string) => ({ fr });
const role = (roleCode: string): ApproverRule => ({ type: 'ROLE', roleCode });

const n = {
  start: (key = 'start'): WorkflowNode => ({ key, type: 'start', labels: L('Début') }),
  approval: (
    key: string,
    approvers: ApproverRule[],
    mode: 'ANY' | 'ALL' = 'ANY',
    extra: object = {},
  ): WorkflowNode => ({
    key,
    type: 'approval',
    labels: L(key),
    approvers,
    mode,
    ...extra,
  }),
  condition: (key: string, expression: string): WorkflowNode => ({
    key,
    type: 'condition',
    labels: L(key),
    expression,
  }),
  end: (key: string, result: 'APPROVED' | 'REJECTED'): WorkflowNode => ({
    key,
    type: 'end',
    labels: L(key),
    result,
  }),
};
const t = (from: string, to: string, outcome?: Transition['outcome']): Transition => ({
  from,
  to,
  ...(outcome ? { outcome } : {}),
});

/** Annuaire fictif : rôle → utilisateurs */
const directory: Record<string, string[]> = {
  HR: ['hr-1'],
  DIRECTOR: ['dir-1'],
  BOARD: ['b-1', 'b-2'],
  EMPTY: [],
};
const resolver = (rule: ApproverRule) =>
  rule.type === 'ROLE'
    ? (directory[rule.roleCode] ?? [])
    : rule.type === 'USER'
      ? [rule.userId]
      : [];

/** Validation RH puis, au-delà de 1000, validation de la direction */
const leaveGraph: WorkflowGraph = {
  nodes: [
    n.start(),
    n.approval('hr', [role('HR')], 'ANY', { slaHours: 48 }),
    n.condition('big', 'amount > 1000'),
    n.approval('director', [role('DIRECTOR')]),
    n.end('approved', 'APPROVED'),
    n.end('rejected', 'REJECTED'),
  ],
  transitions: [
    t('start', 'hr'),
    t('hr', 'big', 'APPROVED'),
    t('hr', 'rejected', 'REJECTED'),
    t('big', 'director', 'TRUE'),
    t('big', 'approved', 'FALSE'),
    t('director', 'approved', 'APPROVED'),
    t('director', 'rejected', 'REJECTED'),
  ],
};

describe('validateGraph', () => {
  it('accepte un graphe valide', () => {
    expect(validateGraph(leaveGraph, schema)).toEqual([]);
  });

  const codes = (graph: WorkflowGraph) => validateGraph(graph, schema).map((i) => i.code);

  it('détecte les défauts de structure', () => {
    expect(codes({ nodes: [n.end('e', 'APPROVED')], transitions: [] })).toContain('NO_START');
    expect(
      codes({
        nodes: [n.start('a'), n.start('b'), n.end('e', 'APPROVED')],
        transitions: [t('a', 'e'), t('b', 'e')],
      }),
    ).toContain('MULTIPLE_START');
    expect(
      codes({ nodes: [n.start(), n.approval('x', [role('HR')])], transitions: [t('start', 'x')] }),
    ).toEqual(expect.arrayContaining(['NO_END', 'NO_OUTGOING']));
    expect(
      codes({
        nodes: [n.start(), n.end('e', 'APPROVED'), n.end('lost', 'REJECTED')],
        transitions: [t('start', 'e')],
      }),
    ).toContain('UNREACHABLE');
    expect(
      codes({
        nodes: [n.start(), n.end('e', 'APPROVED')],
        transitions: [t('start', 'e'), t('e', 'start')],
      }),
    ).toEqual(expect.arrayContaining(['END_HAS_OUTGOING', 'START_HAS_INCOMING']));
    expect(
      codes({ nodes: [n.start(), n.end('E', 'APPROVED')], transitions: [t('start', 'E')] }),
    ).toContain('INVALID_KEY');
    expect(
      codes({ nodes: [n.start(), n.end('e', 'APPROVED')], transitions: [t('start', 'nowhere')] }),
    ).toContain('UNKNOWN_NODE');
  });

  it('refuse les cycles (terminaison garantie)', () => {
    const graph: WorkflowGraph = {
      nodes: [
        n.start(),
        n.approval('a', [role('HR')]),
        n.approval('b', [role('HR')]),
        n.end('e', 'APPROVED'),
      ],
      transitions: [
        t('start', 'a'),
        t('a', 'b', 'APPROVED'),
        t('a', 'e', 'REJECTED'),
        t('b', 'a', 'APPROVED'),
        t('b', 'e', 'REJECTED'),
      ],
    };
    expect(codes(graph)).toContain('CYCLE');
  });

  it('contrôle les sorties, validateurs, durées, actions et expressions', () => {
    const graph: WorkflowGraph = {
      nodes: [
        n.start(),
        n.condition('c', 'amount + "x"'),
        n.approval('a', [], 'ANY', { slaHours: 0 }),
        { key: 'w', type: 'wait', labels: L('w'), hours: -1 },
        { key: 'act', type: 'action', labels: L('act'), action: 'DROP_TABLE' as never, params: {} },
        { key: 'j', type: 'join', labels: L('j') },
        n.end('e', 'APPROVED'),
      ],
      transitions: [
        t('start', 'c'),
        t('c', 'a', 'TRUE'),
        t('c', 'a', 'TRUE'),
        t('a', 'w', 'APPROVED'),
        t('a', 'e', 'REJECTED'),
        t('w', 'act'),
        t('act', 'j'),
        t('j', 'e'),
      ],
    };
    expect(codes(graph)).toEqual(
      expect.arrayContaining([
        'INVALID_EXPRESSION',
        'DUPLICATE_OUTCOME',
        'MISSING_OUTCOME',
        'NO_APPROVER',
        'INVALID_DURATION',
        'INVALID_ACTION',
        'JOIN_INCOMING',
      ]),
    );
  });

  it('refuse un graphe invalide à l’exécution', () => {
    expect(() => new WorkflowRuntime({ nodes: [], transitions: [] }, schema, resolver)).toThrow(
      WorkflowError,
    );
  });
});

describe('Exécution', () => {
  const runtime = new WorkflowRuntime(leaveGraph, schema, resolver);

  it('crée les tâches de la première étape puis suit la condition (petit montant)', () => {
    const started = runtime.start({ amount: 500 });
    expect(started.state).toMatchObject({ status: 'RUNNING', waiting: ['hr'] });
    expect(started.effects).toEqual([
      { type: 'CREATE_TASKS', nodeKey: 'hr', assignees: ['hr-1'], slaHours: 48 },
    ]);

    const done = runtime.apply(
      started.state,
      { type: 'DECISION', nodeKey: 'hr', userId: 'hr-1', decision: 'APPROVE' },
      { amount: 500 },
    );
    expect(done.state.status).toBe('APPROVED');
    expect(done.state.path).toEqual(['start', 'hr', 'big', 'approved']);
    expect(done.effects).toEqual([
      { type: 'CANCEL_TASKS', nodeKey: 'hr' },
      { type: 'COMPLETED', status: 'APPROVED' },
    ]);
  });

  it('ajoute la validation de la direction au-delà du seuil, et termine sur un refus', () => {
    const ctx = { amount: '1500.00' };
    let step = runtime.start(ctx);
    step = runtime.apply(
      step.state,
      { type: 'DECISION', nodeKey: 'hr', userId: 'hr-1', decision: 'APPROVE' },
      ctx,
    );
    expect(step.state.waiting).toEqual(['director']);
    step = runtime.apply(
      step.state,
      { type: 'DECISION', nodeKey: 'director', userId: 'dir-1', decision: 'REJECT' },
      ctx,
    );
    expect(step.state).toMatchObject({
      status: 'REJECTED',
      path: ['start', 'hr', 'big', 'director', 'rejected'],
    });
  });

  it('refuse une décision d’un non-validateur, une double décision et tout événement après la fin', () => {
    const started = runtime.start({ amount: 1 });
    expect(() =>
      runtime.apply(
        started.state,
        { type: 'DECISION', nodeKey: 'hr', userId: 'intrus', decision: 'APPROVE' },
        {},
      ),
    ).toThrow(expect.objectContaining({ code: 'NOT_ASSIGNEE' }));
    expect(() => runtime.apply(started.state, { type: 'TIMER_FIRED', nodeKey: 'big' }, {})).toThrow(
      expect.objectContaining({ code: 'NOT_WAITING' }),
    );
    const done = runtime.apply(
      started.state,
      { type: 'DECISION', nodeKey: 'hr', userId: 'hr-1', decision: 'REJECT' },
      {},
    );
    expect(() =>
      runtime.apply(
        done.state,
        { type: 'DECISION', nodeKey: 'hr', userId: 'hr-1', decision: 'APPROVE' },
        {},
      ),
    ).toThrow(expect.objectContaining({ code: 'NOT_RUNNING' }));
  });

  it('ne modifie jamais l’état reçu', () => {
    const started = runtime.start({ amount: 1 });
    const snapshot = JSON.stringify(started.state);
    runtime.apply(
      started.state,
      { type: 'DECISION', nodeKey: 'hr', userId: 'hr-1', decision: 'APPROVE' },
      { amount: 1 },
    );
    expect(JSON.stringify(started.state)).toBe(snapshot);
  });

  it('annule une instance et ses tâches ouvertes', () => {
    const started = runtime.start({ amount: 1 });
    const cancelled = runtime.apply(started.state, { type: 'CANCEL' }, {});
    expect(cancelled.state.status).toBe('CANCELLED');
    expect(cancelled.effects).toEqual([
      { type: 'CANCEL_TASKS', nodeKey: 'hr' },
      { type: 'COMPLETED', status: 'CANCELLED' },
    ]);
  });
});

describe('Modes d’approbation, parallélisme, escalade, attente', () => {
  it('ALL : il faut l’accord de tous ; un seul refus rejette', () => {
    const graph: WorkflowGraph = {
      nodes: [
        n.start(),
        n.approval('board', [role('BOARD')], 'ALL'),
        n.end('ok', 'APPROVED'),
        n.end('ko', 'REJECTED'),
      ],
      transitions: [
        t('start', 'board'),
        t('board', 'ok', 'APPROVED'),
        t('board', 'ko', 'REJECTED'),
      ],
    };
    const runtime = new WorkflowRuntime(graph, schema, resolver);
    const s0 = runtime.start({});
    const s1 = runtime.apply(
      s0.state,
      { type: 'DECISION', nodeKey: 'board', userId: 'b-1', decision: 'APPROVE' },
      {},
    );
    expect(s1.state.status).toBe('RUNNING');
    expect(s1.effects).toEqual([]);
    expect(() =>
      runtime.apply(
        s1.state,
        { type: 'DECISION', nodeKey: 'board', userId: 'b-1', decision: 'APPROVE' },
        {},
      ),
    ).toThrow(expect.objectContaining({ code: 'ALREADY_DECIDED' }));
    expect(
      runtime.apply(
        s1.state,
        { type: 'DECISION', nodeKey: 'board', userId: 'b-2', decision: 'APPROVE' },
        {},
      ).state.status,
    ).toBe('APPROVED');
    expect(
      runtime.apply(
        s0.state,
        { type: 'DECISION', nodeKey: 'board', userId: 'b-2', decision: 'REJECT' },
        {},
      ).state.status,
    ).toBe('REJECTED');
  });

  const parallelGraph: WorkflowGraph = {
    nodes: [
      n.start(),
      { key: 'split', type: 'parallel', labels: L('split') },
      n.approval('hr', [role('HR')]),
      n.approval('director', [role('DIRECTOR')]),
      { key: 'join', type: 'join', labels: L('join') },
      {
        key: 'notify',
        type: 'notification',
        labels: L('notify'),
        template: 'REQUEST_APPROVED',
        recipients: [{ type: 'USER', userId: 'requester' }],
      },
      {
        key: 'apply',
        type: 'action',
        labels: L('apply'),
        action: 'SET_SUBJECT_STATUS',
        params: { status: 'APPROVED' },
      },
      n.end('ok', 'APPROVED'),
      n.end('ko', 'REJECTED'),
    ],
    transitions: [
      t('start', 'split'),
      t('split', 'hr'),
      t('split', 'director'),
      t('hr', 'join', 'APPROVED'),
      t('hr', 'ko', 'REJECTED'),
      t('director', 'join', 'APPROVED'),
      t('director', 'ko', 'REJECTED'),
      t('join', 'notify'),
      t('notify', 'apply'),
      t('apply', 'ok'),
    ],
  };

  it('parallèle / jonction : attend toutes les branches, puis notifie et exécute l’action', () => {
    const runtime = new WorkflowRuntime(parallelGraph, schema, resolver);
    const s0 = runtime.start({});
    expect(s0.state.waiting.sort()).toEqual(['director', 'hr']);
    const s1 = runtime.apply(
      s0.state,
      { type: 'DECISION', nodeKey: 'hr', userId: 'hr-1', decision: 'APPROVE' },
      {},
    );
    expect(s1.state).toMatchObject({
      status: 'RUNNING',
      waiting: ['director'],
      joins: { join: 1 },
    });
    const s2 = runtime.apply(
      s1.state,
      { type: 'DECISION', nodeKey: 'director', userId: 'dir-1', decision: 'APPROVE' },
      {},
    );
    expect(s2.state.status).toBe('APPROVED');
    expect(s2.effects).toEqual([
      { type: 'CANCEL_TASKS', nodeKey: 'director' },
      {
        type: 'NOTIFY',
        nodeKey: 'notify',
        template: 'REQUEST_APPROVED',
        recipients: ['requester'],
      },
      {
        type: 'RUN_ACTION',
        nodeKey: 'apply',
        action: 'SET_SUBJECT_STATUS',
        params: { status: 'APPROVED' },
      },
      { type: 'COMPLETED', status: 'APPROVED' },
    ]);
  });

  it('un refus sur une branche termine l’instance et annule les tâches de l’autre branche', () => {
    const runtime = new WorkflowRuntime(parallelGraph, schema, resolver);
    const s0 = runtime.start({});
    const s1 = runtime.apply(
      s0.state,
      { type: 'DECISION', nodeKey: 'hr', userId: 'hr-1', decision: 'REJECT' },
      {},
    );
    expect(s1.state.status).toBe('REJECTED');
    expect(s1.effects).toEqual([
      { type: 'CANCEL_TASKS', nodeKey: 'hr' },
      { type: 'CANCEL_TASKS', nodeKey: 'director' },
      { type: 'COMPLETED', status: 'REJECTED' },
    ]);
  });

  it('sans validateur : escalade, sinon instance en erreur (jamais d’attribution arbitraire)', () => {
    const make = (escalation?: ApproverRule[]) =>
      new WorkflowRuntime(
        {
          nodes: [
            n.start(),
            n.approval(
              'mgr',
              [{ type: 'INITIATOR_MANAGER', level: 1 }],
              'ANY',
              escalation ? { escalation } : {},
            ),
            n.end('ok', 'APPROVED'),
            n.end('ko', 'REJECTED'),
          ],
          transitions: [t('start', 'mgr'), t('mgr', 'ok', 'APPROVED'), t('mgr', 'ko', 'REJECTED')],
        },
        schema,
        resolver,
      );
    expect(make([role('HR')]).start({}).effects[0]).toMatchObject({
      type: 'CREATE_TASKS',
      assignees: ['hr-1'],
    });
    const failed = make().start({});
    expect(failed.state).toMatchObject({
      status: 'ERROR',
      error: 'No approver found for step mgr',
    });
    expect(failed.effects).toEqual([{ type: 'COMPLETED', status: 'ERROR' }]);
  });

  it('attente : programme une minuterie et reprend à son déclenchement', () => {
    const runtime = new WorkflowRuntime(
      {
        nodes: [
          n.start(),
          { key: 'cool', type: 'wait', labels: L('cool'), hours: 24 },
          n.end('ok', 'APPROVED'),
        ],
        transitions: [t('start', 'cool'), t('cool', 'ok')],
      },
      schema,
      resolver,
    );
    const s0 = runtime.start({});
    expect(s0.effects).toEqual([{ type: 'START_TIMER', nodeKey: 'cool', hours: 24 }]);
    expect(runtime.apply(s0.state, { type: 'TIMER_FIRED', nodeKey: 'cool' }, {}).state.status).toBe(
      'APPROVED',
    );
  });
});

describe('Simulation (éditeur)', () => {
  it('rejoue un parcours avec des validateurs fictifs et des décisions scriptées', () => {
    const approved = simulate(leaveGraph, schema, { amount: 5000 });
    expect(approved.status).toBe('APPROVED');
    expect(approved.path).toEqual(['start', 'hr', 'big', 'director', 'approved']);
    expect(approved.steps[0]).toMatchObject({
      nodeKey: 'hr',
      effect: { type: 'CREATE_TASKS', assignees: ['role:HR'] },
    });

    const rejected = simulate(leaveGraph, schema, { amount: 5000 }, { director: 'REJECT' });
    expect(rejected.path.at(-1)).toBe('rejected');
  });
});
