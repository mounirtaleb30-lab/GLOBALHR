'use client';

import {
  type BuilderGraph,
  type SimulationResultDto,
  WORKFLOW_SUBJECTS,
  type WorkflowSubjectDefinition,
  type WorkflowSubjectType,
} from '@ghr/contracts';
import { useMutation } from '@tanstack/react-query';
import { Play } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { useLabel } from '@/features/shared/ui';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { workflowApi } from '../api';
import { INSTANCE_TONE } from '../instance-dialog';

/**
 * Simulation côté serveur (graphe enregistré) : valeurs de l'objet, décision par étape ;
 * le parcours obtenu est surligné sur le canevas.
 */
export function SimulationPanel({
  definitionId,
  subjectType,
  graph,
  disabled,
  onResult,
}: {
  definitionId: string;
  subjectType: WorkflowSubjectType;
  graph: BuilderGraph;
  disabled: boolean;
  onResult: (result: SimulationResultDto | null) => void;
}) {
  const t = useTranslations('workflow.designer');
  const te = useTranslations('workflow.enums.instance');
  const locale = useLocale() as 'fr' | 'en' | 'ar';
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  // Type élargi : chaque objet déclare ses propres types de variables (date comprise)
  const variables: WorkflowSubjectDefinition['variables'] =
    WORKFLOW_SUBJECTS[subjectType].variables;
  const [context, setContext] = useState<Record<string, string | boolean>>({});
  const [decisions, setDecisions] = useState<Record<string, 'APPROVE' | 'REJECT'>>({});
  const run = useMutation({
    mutationFn: () =>
      workflowApi.simulate(definitionId, {
        context: Object.fromEntries(
          Object.entries(variables).map(([name, v]) => {
            const raw = context[name];
            if (v.type === 'boolean') return [name, raw === true];
            return [name, raw === undefined || raw === '' ? null : String(raw)];
          }),
        ),
        decisions,
      }),
    onSuccess: onResult,
    onError: () => onResult(null),
  });
  const approvals = graph.nodes.filter((n) => n.type === 'approval');

  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">{t('simulationIntro')}</p>
      {Object.entries(variables).map(([name, v]) => (
        <Field key={name} id={`sim-${name}`} label={v.labels[locale]}>
          {v.type === 'boolean' ? (
            <input
              id={`sim-${name}`}
              type="checkbox"
              checked={context[name] === true}
              onChange={(e) => setContext({ ...context, [name]: e.target.checked })}
            />
          ) : (
            <Input
              id={`sim-${name}`}
              type={v.type === 'number' ? 'number' : v.type === 'date' ? 'date' : 'text'}
              dir="ltr"
              value={(context[name] as string | undefined) ?? ''}
              onChange={(e) => setContext({ ...context, [name]: e.target.value })}
            />
          )}
        </Field>
      ))}
      {approvals.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm font-medium">{t('simulatedDecisions')}</p>
          {approvals.map((node) => (
            <Field
              key={node.key}
              id={`sim-decision-${node.key}`}
              label={label(node.labels, node.key)}
            >
              <Select
                id={`sim-decision-${node.key}`}
                value={decisions[node.key] ?? 'APPROVE'}
                onChange={(e) =>
                  setDecisions({ ...decisions, [node.key]: e.target.value as 'APPROVE' | 'REJECT' })
                }
              >
                <option value="APPROVE">{t('decisionApprove')}</option>
                <option value="REJECT">{t('decisionReject')}</option>
              </Select>
            </Field>
          ))}
        </div>
      )}
      <Button
        variant="outline"
        size="sm"
        disabled={disabled || run.isPending}
        onClick={() => run.mutate()}
      >
        <Play aria-hidden />
        {t('simulate')}
      </Button>
      {disabled && <p className="text-xs text-muted-foreground">{t('simulateDisabled')}</p>}
      {run.error && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(run.error)}
        </p>
      )}
      {run.data && (
        <div className="space-y-2 rounded-md border p-3 text-sm">
          <Badge tone={INSTANCE_TONE[run.data.status]}>{te(run.data.status)}</Badge>
          <p dir="ltr" className="font-mono text-xs text-muted-foreground">
            {run.data.path.join(' → ')}
          </p>
          {run.data.error && <p className="text-destructive">{run.data.error}</p>}
        </div>
      )}
    </div>
  );
}
