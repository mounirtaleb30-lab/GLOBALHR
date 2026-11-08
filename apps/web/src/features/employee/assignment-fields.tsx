'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { orgApi, orgKeys } from '@/features/organization/api';
import { useLabel } from '@/features/shared/ui';
import { employeeApi, employeeKeys } from './api';
import type { AssignmentDraft } from './assignment-draft';

export {
  type AssignmentDraft,
  assignmentChanges,
  draftAt,
  emptyAssignment,
} from './assignment-draft';

const validDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);

/**
 * Situation d'affectation : unités, établissements et centres de coûts de la société EN
 * VIGUEUR à la date ; manager parmi les collaborateurs de la société ; intitulé de poste.
 */
export function AssignmentFields({
  companyId,
  date,
  value,
  onChange,
  excludeEmploymentId,
}: {
  companyId: string;
  date: string;
  value: AssignmentDraft;
  onChange: (v: AssignmentDraft) => void;
  excludeEmploymentId?: string;
}) {
  const t = useTranslations('employees.assignment');
  const label = useLabel();
  const ready = Boolean(companyId) && validDate(date);
  const tree = useQuery({
    queryKey: orgKeys.tree(companyId, date),
    queryFn: () => orgApi.tree(companyId, date),
    enabled: ready,
  });
  const establishments = useQuery({
    queryKey: orgKeys.establishments(companyId),
    queryFn: () => orgApi.establishments(companyId),
    enabled: Boolean(companyId),
  });
  const costCenters = useQuery({
    queryKey: orgKeys.costCenters(companyId),
    queryFn: () => orgApi.costCenters(companyId),
    enabled: Boolean(companyId),
  });
  const jobs = useQuery({ queryKey: employeeKeys.jobs, queryFn: employeeApi.jobs });
  const managers = useQuery({
    queryKey: employeeKeys.list({ companyId, limit: 100 }),
    queryFn: () => employeeApi.list({ companyId }),
    enabled: Boolean(companyId),
  });
  const openAt = (p: { validFrom: string; validTo: string | null }) =>
    p.validFrom <= date && (!p.validTo || p.validTo > date);
  const set = (patch: Partial<AssignmentDraft>) => onChange({ ...value, ...patch });
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field id="asg-unit" label={t('orgUnit')}>
        <Select
          id="asg-unit"
          value={value.orgUnitId}
          onChange={(e) => set({ orgUnitId: e.target.value })}
        >
          <option value="">{t('none')}</option>
          {tree.data?.nodes.map((n) => (
            <option key={n.id} value={n.id}>
              {'  '.repeat(n.depth)}
              {label(n.labels, n.code)}
            </option>
          ))}
        </Select>
      </Field>
      <Field id="asg-establishment" label={t('establishment')}>
        <Select
          id="asg-establishment"
          value={value.establishmentId}
          onChange={(e) => set({ establishmentId: e.target.value })}
        >
          <option value="">{t('none')}</option>
          {establishments.data?.filter(openAt).map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field id="asg-job" label={t('job')}>
        <Select id="asg-job" value={value.jobId} onChange={(e) => set({ jobId: e.target.value })}>
          <option value="">{t('none')}</option>
          {jobs.data
            ?.filter((j) => j.isActive || j.id === value.jobId)
            .map((j) => (
              <option key={j.id} value={j.id}>
                {label(j.labels, j.code)}
              </option>
            ))}
        </Select>
      </Field>
      <Field id="asg-manager" label={t('manager')}>
        <Select
          id="asg-manager"
          value={value.managerEmploymentId}
          onChange={(e) => set({ managerEmploymentId: e.target.value })}
        >
          <option value="">{t('none')}</option>
          {managers.data?.data
            .filter(
              (m) =>
                m.employment &&
                m.employment.id !== excludeEmploymentId &&
                m.employment.status !== 'TERMINATED',
            )
            .map((m) => (
              <option key={m.employment!.id} value={m.employment!.id}>
                {m.displayName} ({m.employment!.employeeNumber})
              </option>
            ))}
        </Select>
      </Field>
      <Field id="asg-cc" label={t('costCenter')}>
        <Select
          id="asg-cc"
          value={value.costCenterId}
          onChange={(e) => set({ costCenterId: e.target.value })}
        >
          <option value="">{t('none')}</option>
          {costCenters.data?.filter(openAt).map((cc) => (
            <option key={cc.id} value={cc.id}>
              {cc.code} — {label(cc.labels, cc.code)}
            </option>
          ))}
        </Select>
      </Field>
      <Field id="asg-fte" label={t('fte')} hint={t('fteHint')}>
        <Input
          id="asg-fte"
          type="number"
          min={0.01}
          max={1}
          step={0.01}
          value={value.fte}
          onChange={(e) => set({ fte: e.target.value })}
        />
      </Field>
    </div>
  );
}
