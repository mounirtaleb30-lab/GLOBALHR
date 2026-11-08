'use client';

import {
  type BuilderNode,
  WORKFLOW_SUBJECTS,
  type WorkflowSubjectType,
  subjectVariableSchema,
} from '@ghr/contracts';
import { ExpressionError, compile } from '@ghr/expression-engine';
import { useQuery } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo } from 'react';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { useLabel } from '@/features/shared/ui';
import { iamApi, tenantKeys } from '@/features/tenant/api';
import { useCan } from '@/features/tenant/session';

type Approval = Extract<BuilderNode, { type: 'approval' }>;
type Rule = Approval['approvers'][number];

/** Liste de validateurs : rôle (liste des rôles du tenant) ou utilisateur désigné */
function RulesEditor({
  id,
  rules,
  onChange,
  readOnly,
}: {
  id: string;
  rules: Rule[];
  onChange: (rules: Rule[]) => void;
  readOnly: boolean;
}) {
  const t = useTranslations('workflow.designer');
  const label = useLabel();
  const can = useCan();
  const roles = useQuery({
    queryKey: tenantKeys.roles,
    queryFn: iamApi.roles,
    enabled: can('iam.role:read'),
  });
  const users = useQuery({
    queryKey: tenantKeys.users({ status: 'ACTIVE', limit: 100 }),
    queryFn: () => iamApi.users({ status: 'ACTIVE', limit: 100 }),
    enabled: can('iam.user:read'),
  });
  const update = (index: number, rule: Rule) =>
    onChange(rules.map((r, i) => (i === index ? rule : r)));
  const initial = (type: string): Rule => {
    switch (type) {
      case 'USER':
        return { type: 'USER', userId: users.data?.data[0]?.id ?? '' };
      case 'SUBJECT_MANAGER':
      case 'INITIATOR_MANAGER':
        return { type, level: 1 };
      default:
        return { type: 'ROLE', roleCode: roles.data?.[0]?.code ?? 'TENANT_ADMIN' };
    }
  };
  return (
    <div className="space-y-2">
      {rules.map((rule, index) => (
        <div key={index} className="flex gap-2">
          <Select
            aria-label={t('approverType')}
            className="w-40 shrink-0"
            disabled={readOnly}
            value={rule.type}
            onChange={(e) => update(index, initial(e.target.value))}
          >
            <option value="ROLE">{t('approverRole')}</option>
            {(can('iam.user:read') || rule.type === 'USER') && (
              <option value="USER">{t('approverUser')}</option>
            )}
            <option value="SUBJECT_MANAGER">{t('approverSubjectManager')}</option>
            <option value="INITIATOR_MANAGER">{t('approverInitiatorManager')}</option>
          </Select>
          {rule.type === 'SUBJECT_MANAGER' || rule.type === 'INITIATOR_MANAGER' ? (
            <Select
              id={`${id}-${index}`}
              aria-label={t('managerLevel')}
              disabled={readOnly}
              value={String(rule.level)}
              onChange={(e) =>
                update(index, { type: rule.type, level: e.target.value === '2' ? 2 : 1 })
              }
            >
              <option value="1">{t('managerLevel1')}</option>
              <option value="2">{t('managerLevel2')}</option>
            </Select>
          ) : rule.type === 'ROLE' ? (
            roles.data ? (
              <Select
                id={`${id}-${index}`}
                aria-label={t('approverRole')}
                disabled={readOnly}
                value={rule.roleCode}
                onChange={(e) => update(index, { type: 'ROLE', roleCode: e.target.value })}
              >
                {roles.data.map((r) => (
                  <option key={r.id} value={r.code}>
                    {label(r.labels, r.code)}
                  </option>
                ))}
              </Select>
            ) : (
              <Input
                id={`${id}-${index}`}
                dir="ltr"
                disabled={readOnly}
                value={rule.roleCode}
                onChange={(e) =>
                  update(index, { type: 'ROLE', roleCode: e.target.value.toUpperCase() })
                }
              />
            )
          ) : rule.type === 'USER' ? (
            <Select
              id={`${id}-${index}`}
              aria-label={t('approverUser')}
              disabled={readOnly}
              value={rule.userId}
              onChange={(e) => update(index, { type: 'USER', userId: e.target.value })}
            >
              {users.data?.data.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.displayName} ({u.email})
                </option>
              ))}
            </Select>
          ) : (
            <p className="text-xs text-muted-foreground">{t('approverUnsupported')}</p>
          )}
          {!readOnly && (
            <Button
              variant="ghost"
              size="sm"
              aria-label={t('remove')}
              onClick={() => onChange(rules.filter((_, i) => i !== index))}
            >
              <Trash2 aria-hidden />
            </Button>
          )}
        </div>
      ))}
      {!readOnly && (
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            onChange([
              ...rules,
              { type: 'ROLE', roleCode: roles.data?.[0]?.code ?? 'TENANT_ADMIN' },
            ])
          }
        >
          <Plus aria-hidden />
          {t('addApprover')}
        </Button>
      )}
    </div>
  );
}

/** Contrôle d'une condition AU FIL DE LA SAISIE (même moteur que le serveur) */
function ConditionEditor({
  node,
  subjectType,
  onChange,
  readOnly,
}: {
  node: Extract<BuilderNode, { type: 'condition' }>;
  subjectType: WorkflowSubjectType;
  onChange: (expression: string) => void;
  readOnly: boolean;
}) {
  const t = useTranslations('workflow.designer');
  const locale = useLocale() as 'fr' | 'en' | 'ar';
  const subject = WORKFLOW_SUBJECTS[subjectType];
  const error = useMemo(() => {
    try {
      compile(node.expression, subjectVariableSchema(subjectType), { expect: 'boolean' });
      return null;
    } catch (e) {
      return e instanceof ExpressionError
        ? `${t(`expressionErrors.${e.code}`)}${e.subject ? ` (${e.subject})` : ''}`
        : String(e);
    }
  }, [node.expression, subjectType, t]);
  return (
    <div className="space-y-2">
      <Field
        id="node-expression"
        label={t('expression')}
        error={node.expression ? (error ?? undefined) : undefined}
        hint={t('expressionHint')}
      >
        <Textarea
          id="node-expression"
          dir="ltr"
          className="font-mono text-xs"
          disabled={readOnly}
          value={node.expression}
          onChange={(e) => onChange(e.target.value)}
        />
      </Field>
      {!error && node.expression && <p className="text-xs text-success">{t('expressionValid')}</p>}
      <div className="space-y-1">
        <p className="text-xs font-medium text-muted-foreground">{t('variables')}</p>
        <ul className="flex flex-wrap gap-1">
          {Object.entries(subject.variables).map(([name, v]) => (
            <li key={name}>
              <button
                type="button"
                disabled={readOnly}
                title={v.labels[locale]}
                className="rounded border bg-muted/50 px-1.5 py-0.5 font-mono text-xs hover:bg-muted disabled:opacity-50"
                onClick={() => onChange(node.expression ? `${node.expression} ${name}` : name)}
              >
                {name}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** Paramètres du nœud sélectionné */
export function NodePanel({
  node,
  subjectType,
  readOnly,
  onChange,
  onDelete,
}: {
  node: BuilderNode;
  subjectType: WorkflowSubjectType;
  readOnly: boolean;
  onChange: (node: BuilderNode) => void;
  onDelete: () => void;
}) {
  const t = useTranslations('workflow.designer');
  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">
        {t(`nodeTypes.${node.type}`)} · <code dir="ltr">{node.key}</code>
      </p>
      {(['fr', 'en', 'ar'] as const).map((l) => (
        <Field key={l} id={`node-label-${l}`} label={t(`label_${l}`)}>
          <Input
            id={`node-label-${l}`}
            dir={l === 'ar' ? 'rtl' : 'ltr'}
            disabled={readOnly}
            maxLength={200}
            value={node.labels[l] ?? ''}
            onChange={(e) => {
              const labels = { ...node.labels, [l]: e.target.value };
              if (l !== 'fr' && !e.target.value) delete labels[l];
              onChange({ ...node, labels } as BuilderNode);
            }}
          />
        </Field>
      ))}
      {node.type === 'approval' && (
        <>
          <Field id="node-mode" label={t('mode')}>
            <Select
              id="node-mode"
              disabled={readOnly}
              value={node.mode}
              onChange={(e) => onChange({ ...node, mode: e.target.value as 'ANY' | 'ALL' })}
            >
              <option value="ANY">{t('modeAny')}</option>
              <option value="ALL">{t('modeAll')}</option>
            </Select>
          </Field>
          <Field id="node-sla" label={t('sla')} hint={t('slaHint')}>
            <Input
              id="node-sla"
              type="number"
              min={1}
              max={8760}
              disabled={readOnly}
              value={node.slaHours ?? ''}
              onChange={(e) => {
                const { slaHours: _, ...rest } = node;
                onChange(e.target.value ? { ...rest, slaHours: Number(e.target.value) } : rest);
              }}
            />
          </Field>
          <div className="space-y-1.5">
            <p className="text-sm font-medium">{t('approvers')}</p>
            <p className="text-xs text-muted-foreground">{t('approversHint')}</p>
            <RulesEditor
              id="node-approvers"
              rules={node.approvers}
              readOnly={readOnly}
              onChange={(approvers) => onChange({ ...node, approvers })}
            />
          </div>
          <div className="space-y-1.5">
            <p className="text-sm font-medium">{t('escalation')}</p>
            <p className="text-xs text-muted-foreground">{t('escalationHint')}</p>
            <RulesEditor
              id="node-escalation"
              rules={node.escalation ?? []}
              readOnly={readOnly}
              onChange={(escalation) => {
                const { escalation: _, ...rest } = node;
                onChange(escalation.length ? { ...rest, escalation } : rest);
              }}
            />
          </div>
        </>
      )}
      {node.type === 'condition' && (
        <ConditionEditor
          node={node}
          subjectType={subjectType}
          readOnly={readOnly}
          onChange={(expression) => onChange({ ...node, expression })}
        />
      )}
      {node.type === 'end' && (
        <Field id="node-result" label={t('result')}>
          <Select
            id="node-result"
            disabled={readOnly}
            value={node.result}
            onChange={(e) =>
              onChange({ ...node, result: e.target.value as 'APPROVED' | 'REJECTED' })
            }
          >
            <option value="APPROVED">{t('resultApproved')}</option>
            <option value="REJECTED">{t('resultRejected')}</option>
          </Select>
        </Field>
      )}
      {!readOnly && node.type !== 'start' && (
        <Button variant="outline" size="sm" onClick={onDelete}>
          <Trash2 aria-hidden />
          {t('deleteNode')}
        </Button>
      )}
    </div>
  );
}
