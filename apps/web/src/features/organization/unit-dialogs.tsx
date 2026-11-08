'use client';

import type { OrgTreeNode, OrgUnitDetail } from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { useLabel } from '@/features/shared/ui';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { orgApi, orgKeys } from './api';
import { LabelsFields, cleanLabels, toLabelsDraft, todayIso } from './org-ui';

/** Sélecteurs partagés : type d'unité, unité parente (structure à la date), centre de coûts */
function useUnitChoices(companyId: string, date: string) {
  const unitTypes = useQuery({ queryKey: orgKeys.unitTypes, queryFn: orgApi.unitTypes });
  const tree = useQuery({
    queryKey: orgKeys.tree(companyId, date),
    queryFn: () => orgApi.tree(companyId, date),
    enabled: /^\d{4}-\d{2}-\d{2}$/.test(date),
  });
  const costCenters = useQuery({
    queryKey: orgKeys.costCenters(companyId),
    queryFn: () => orgApi.costCenters(companyId),
  });
  return { unitTypes, tree, costCenters };
}

function SituationFields({
  companyId,
  date,
  excludeUnitId,
  unitTypeId,
  parentId,
  costCenterId,
  onChange,
}: {
  companyId: string;
  date: string;
  excludeUnitId?: string;
  unitTypeId: string;
  parentId: string;
  costCenterId: string;
  onChange: (patch: { unitTypeId?: string; parentId?: string; costCenterId?: string }) => void;
}) {
  const t = useTranslations('organization.unit');
  const label = useLabel();
  const { unitTypes, tree, costCenters } = useUnitChoices(companyId, date);
  const parents: OrgTreeNode[] = (tree.data?.nodes ?? []).filter((n) => n.id !== excludeUnitId);
  const indent = (depth: number) => '  '.repeat(depth);
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <Field id="unit-type" label={t('type')}>
        <Select
          id="unit-type"
          value={unitTypeId}
          onChange={(e) => onChange({ unitTypeId: e.target.value })}
        >
          <option value="">{t('choose')}</option>
          {unitTypes.data
            ?.filter((ty) => ty.isActive || ty.id === unitTypeId)
            .map((ty) => (
              <option key={ty.id} value={ty.id}>
                {label(ty.labels, ty.code)} ({t('rank', { rank: ty.rank })})
              </option>
            ))}
        </Select>
      </Field>
      <Field id="unit-parent" label={t('parent')} hint={t('parentHint')}>
        <Select
          id="unit-parent"
          value={parentId}
          onChange={(e) => onChange({ parentId: e.target.value })}
        >
          <option value="">{t('noParent')}</option>
          {parents.map((n) => (
            <option key={n.id} value={n.id}>
              {indent(n.depth)}
              {label(n.labels, n.code)}
            </option>
          ))}
        </Select>
      </Field>
      <Field id="unit-cc" label={t('costCenter')}>
        <Select
          id="unit-cc"
          value={costCenterId}
          onChange={(e) => onChange({ costCenterId: e.target.value })}
        >
          <option value="">{t('noCostCenter')}</option>
          {costCenters.data?.map((cc) => (
            <option key={cc.id} value={cc.id}>
              {cc.code} — {label(cc.labels, cc.code)}
            </option>
          ))}
        </Select>
      </Field>
    </div>
  );
}

/** Nouvelle unité (racine ou sous-unité) */
export function CreateUnitDialog({
  companyId,
  parentId,
  defaultDate,
  onClose,
  onCreated,
}: {
  companyId: string;
  parentId: string | null;
  defaultDate: string;
  onClose: () => void;
  onCreated: (unit: OrgUnitDetail) => void;
}) {
  const t = useTranslations('organization.unit');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [code, setCode] = useState('');
  const [labels, setLabels] = useState(toLabelsDraft());
  const [validFrom, setValidFrom] = useState(defaultDate);
  const [situation, setSituation] = useState({
    unitTypeId: '',
    parentId: parentId ?? '',
    costCenterId: '',
  });
  const [invalid, setInvalid] = useState(false);
  const create = useMutation({
    mutationFn: () =>
      orgApi.createUnit({
        companyId,
        code: code.trim(),
        labels: cleanLabels(labels),
        unitTypeId: situation.unitTypeId,
        parentId: situation.parentId || null,
        costCenterId: situation.costCenterId || null,
        validFrom,
      }),
    onSuccess: (unit) => {
      toast.success(t('created'));
      void queryClient.invalidateQueries({ queryKey: orgKeys.all });
      onCreated(unit);
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-w-3xl"
        title={t('createTitle')}
        description={t('createIntro')}
        closeLabel={tc('close')}
      >
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const ok =
              /^[A-Za-z0-9][A-Za-z0-9_-]{0,29}$/.test(code.trim()) &&
              Boolean(cleanLabels(labels).fr) &&
              Boolean(situation.unitTypeId) &&
              Boolean(validFrom);
            setInvalid(!ok);
            if (ok) create.mutate();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="unit-code" label={t('code')} hint={t('codeHint')}>
              <Input
                id="unit-code"
                dir="ltr"
                className="font-mono"
                maxLength={30}
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
              />
            </Field>
            <Field id="unit-from" label={t('validFrom')}>
              <Input
                id="unit-from"
                type="date"
                value={validFrom}
                onChange={(e) => setValidFrom(e.target.value)}
              />
            </Field>
          </div>
          <LabelsFields id="unit-label" value={labels} onChange={setLabels} />
          <SituationFields
            companyId={companyId}
            date={validFrom}
            {...situation}
            onChange={(patch) => setSituation((s) => ({ ...s, ...patch }))}
          />
          {invalid && (
            <p role="alert" className="text-sm text-destructive">
              {t('incomplete')}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              {tc('cancel')}
            </Button>
            <Button type="submit" disabled={create.isPending}>
              {tc('create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Changement daté : situation de la version en vigueur à la date, modifiable */
export function ChangeUnitDialog({
  unit,
  onClose,
  onChanged,
}: {
  unit: OrgUnitDetail;
  onClose: () => void;
  onChanged: (unit: OrgUnitDetail) => void;
}) {
  const t = useTranslations('organization.unit');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [date, setDate] = useState(todayIso());
  const at = (d: string) =>
    unit.versions.find((v) => v.validFrom <= d && (!v.validTo || d < v.validTo)) ??
    unit.versions.at(-1)!;
  const base = at(date);
  const [labels, setLabels] = useState(toLabelsDraft(base.labels));
  const [situation, setSituation] = useState({
    unitTypeId: base.unitType.id,
    parentId: base.parent?.id ?? '',
    costCenterId: base.costCenter?.id ?? '',
  });
  const [noChange, setNoChange] = useState(false);
  /** Uniquement ce qui diffère de la situation en vigueur à la date d'effet */
  const changes = () => {
    const v = at(date);
    const next = cleanLabels(labels);
    return {
      ...(JSON.stringify(next) !== JSON.stringify(cleanLabels(toLabelsDraft(v.labels)))
        ? { labels: next }
        : {}),
      ...(situation.unitTypeId !== v.unitType.id ? { unitTypeId: situation.unitTypeId } : {}),
      ...((situation.parentId || null) !== (v.parent?.id ?? null)
        ? { parentId: situation.parentId || null }
        : {}),
      ...((situation.costCenterId || null) !== (v.costCenter?.id ?? null)
        ? { costCenterId: situation.costCenterId || null }
        : {}),
    };
  };
  const change = useMutation({
    mutationFn: () => orgApi.changeUnit(unit.id, { effectiveDate: date, ...changes() }),
    onSuccess: (u) => {
      toast.success(t('changed'));
      void queryClient.invalidateQueries({ queryKey: orgKeys.all });
      onChanged(u);
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-w-3xl"
        title={t('changeTitle')}
        description={t('changeIntro')}
        closeLabel={tc('close')}
      >
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!cleanLabels(labels).fr || !date) return;
            const none = Object.keys(changes()).length === 0;
            setNoChange(none);
            if (!none) change.mutate();
          }}
        >
          <Field id="change-date" label={t('effectiveDate')} hint={t('effectiveDateHint')}>
            <Input
              id="change-date"
              type="date"
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                // La situation proposée suit la version en vigueur à la nouvelle date
                const v = e.target.value ? at(e.target.value) : base;
                setLabels(toLabelsDraft(v.labels));
                setSituation({
                  unitTypeId: v.unitType.id,
                  parentId: v.parent?.id ?? '',
                  costCenterId: v.costCenter?.id ?? '',
                });
              }}
            />
          </Field>
          <LabelsFields id="change-label" value={labels} onChange={setLabels} />
          <SituationFields
            companyId={unit.companyId}
            date={date}
            excludeUnitId={unit.id}
            {...situation}
            onChange={(patch) => setSituation((s) => ({ ...s, ...patch }))}
          />
          {noChange && (
            <p role="alert" className="text-sm text-destructive">
              {t('noChange')}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              {tc('cancel')}
            </Button>
            <Button type="submit" disabled={change.isPending}>
              {t('applyChange')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
