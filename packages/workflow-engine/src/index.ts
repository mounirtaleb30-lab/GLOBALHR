/**
 * @ghr/workflow-engine — moteur de workflow pur (docs/03 §8.2, ADR-049).
 * Le module `workflow` de l'API persiste l'état et réalise les effets.
 */
export {
  WorkflowError,
  WorkflowRuntime,
  describeRule,
  simulate,
  type SimulationResult,
  type SimulationStep,
} from './runtime.js';
export { GRAPH_ISSUE_CODES, MAX_NODES, validateGraph, type GraphIssue } from './validate.js';
export * from './types.js';
