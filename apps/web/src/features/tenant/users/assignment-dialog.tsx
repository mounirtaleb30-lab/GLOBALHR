'use client';

import type { ScopeInput } from '@ghr/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { orgApi, orgKeys } from '@/features/organization/api';
import { useLabel } from '@/features/shared/ui';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { iamApi, tenantKeys } from '../api';
import { useCan } from '../session';

const todayIso = () => new Date().toISOString().slice(0, 10);
const RELATIONS = ['MANAGED_DIRECT', 'MANAGED_ALL', 'SELF'] as const;
type RelationScope = (typeof RELATIONS)[number];

/**
 * Attribution d'un rôle et de ses périmètres (ADR-053) : tout l'espace, ou une union de
 * pays, sociétés, établissements, unités (avec leurs sous-unités) et relations (équipe
 * directe, équipe complète, soi-même). Les populations ne sont pas encore proposées.
 */
export function AssignmentDialog({ userId, onSaved }: { userId: string; onSaved: () => void }) {
  const t = useTranslations('assignments');
  const ts = useTranslations('enums.scopeType');
  const tc = useTranslations('common');
  const can = useCan();
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const [open, setOpen] = useState(false);
  const [roleId, setRoleId] = useState('');
  const [validFrom, setValidFrom] = useState(todayIso());
  const [validTo, setValidTo] = useState('');
  const [mode, setMode] = useState<'TENANT' | 'RESTRICTED'>('TENANT');
  const [countries, setCountries] = useState<string[]>([]);
  const [companies, setCompanies] = useState<string[]>([]);
  const [orgCompany, setOrgCompany] = useState('');
  const [establishments, setEstablishments] = useState<string[]>([]);
  const [units, setUnits] = useState<string[]>([]);
  const [relations, setRelations] = useState<RelationScope[]>([]);
  const [error, setError] = useState<string | null>(null);

  const roles = useQuery({ queryKey: tenantKeys.roles, queryFn: iamApi.roles, enabled: open });
  const countryList = useQuery({
    queryKey: tenantKeys.countries,
    queryFn: iamApi.countries,
    enabled: open && mode === 'RESTRICTED',
  });
  const canSeeCompanies = can('organization.company:read');
  const companyList = useQuery({
    queryKey: tenantKeys.companies({ limit: 100 }),
    queryFn: () => iamApi.companies({ limit: 100 }),
    enabled: open && mode === 'RESTRICTED' && canSeeCompanies,
  });

  // Établissements et unités : choisis société par société (structure en vigueur)
  const canSeeStructure = can('organization.structure:read');
  const structureCompany = orgCompany || companyList.data?.data[0]?.id || '';
  const structureEnabled =
    open && mode === 'RESTRICTED' && canSeeStructure && Boolean(structureCompany);
  const establishmentList = useQuery({
    queryKey: orgKeys.establishments(structureCompany),
    queryFn: () => orgApi.establishments(structureCompany),
    enabled: structureEnabled,
  });
  const unitTree = useQuery({
    queryKey: orgKeys.tree(structureCompany, todayIso()),
    queryFn: () => orgApi.tree(structureCompany, todayIso()),
    enabled: structureEnabled,
  });

  const reset = () => {
    setRoleId('');
    setValidFrom(todayIso());
    setValidTo('');
    setMode('TENANT');
    setCountries([]);
    setCompanies([]);
    setOrgCompany('');
    setEstablishments([]);
    setUnits([]);
    setRelations([]);
    setError(null);
  };

  const scopes: ScopeInput[] =
    mode === 'TENANT'
      ? [{ type: 'TENANT' }]
      : [
          ...countries.map((refCode) => ({ type: 'COUNTRY' as const, refCode })),
          ...companies.map((refId) => ({ type: 'COMPANY' as const, refId })),
          ...establishments.map((refId) => ({ type: 'ESTABLISHMENT' as const, refId })),
          ...units.map((refId) => ({ type: 'ORG_UNIT_TREE' as const, refId })),
          ...relations.map((type) => ({ type })),
        ];

  const save = useMutation({
    mutationFn: () =>
      iamApi.assign(userId, { roleId, validFrom, validTo: validTo || null, scopes }),
    onSuccess: (assignment) => {
      // Double validation : l'attribution peut être en attente, ou déjà refusée (aucun validateur)
      if (assignment.status === 'PENDING_APPROVAL') toast.info(t('pendingApproval'));
      else if (assignment.status === 'REJECTED') toast.error(t('rejectedNoApprover'));
      else toast.success(t('assigned'));
      setOpen(false);
      reset();
      onSaved();
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const toggle = (list: string[], set: (v: string[]) => void, value: string) =>
    set(list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);
  const valid = roleId && validFrom && (!validTo || validTo > validFrom) && scopes.length > 0;

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) reset();
      }}
    >
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Plus aria-hidden />
        {t('add')}
      </Button>
      <DialogContent
        title={t('addTitle')}
        description={t('addIntro')}
        closeLabel={tc('close')}
        className="max-w-xl"
      >
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            if (valid) save.mutate();
          }}
        >
          <Field id="as-role" label={t('role')}>
            <Select id="as-role" value={roleId} onChange={(e) => setRoleId(e.target.value)}>
              <option value="">{t('chooseRole')}</option>
              {roles.data?.map((r) => (
                <option key={r.id} value={r.id}>
                  {label(r.labels, r.code)}
                  {r.isPrivileged ? ` — ${t('privileged')}` : ''}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="as-from" label={t('validFrom')}>
              <Input
                id="as-from"
                type="date"
                min={todayIso()}
                value={validFrom}
                onChange={(e) => setValidFrom(e.target.value)}
              />
            </Field>
            <Field id="as-to" label={t('validTo')} hint={t('validToHint')}>
              <Input
                id="as-to"
                type="date"
                min={validFrom}
                value={validTo}
                onChange={(e) => setValidTo(e.target.value)}
              />
            </Field>
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t('scope')}</legend>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="scope-mode"
                checked={mode === 'TENANT'}
                onChange={() => setMode('TENANT')}
              />
              {t('scopeTenant')}
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="scope-mode"
                checked={mode === 'RESTRICTED'}
                onChange={() => setMode('RESTRICTED')}
              />
              {t('scopeRestricted')}
            </label>
            {mode === 'RESTRICTED' && (
              <div className="space-y-3 rounded-md border p-3">
                <p className="text-xs text-muted-foreground">{t('restrictedHint')}</p>
                <div className="space-y-1">
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    {t('countries')}
                  </p>
                  <div className="grid max-h-36 grid-cols-2 gap-1 overflow-y-auto">
                    {countryList.data?.map((c) => (
                      <label key={c.code} className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={countries.includes(c.code)}
                          onChange={() => toggle(countries, setCountries, c.code)}
                        />
                        {label(c.labels, c.code)}
                      </label>
                    ))}
                  </div>
                </div>
                {canSeeCompanies && (
                  <div className="space-y-1">
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      {t('companies')}
                    </p>
                    {companyList.data?.data.length === 0 && (
                      <p className="text-sm text-muted-foreground">{t('noCompanies')}</p>
                    )}
                    <div className="grid max-h-36 gap-1 overflow-y-auto">
                      {companyList.data?.data.map((c) => (
                        <label key={c.id} className="flex items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            checked={companies.includes(c.id)}
                            onChange={() => toggle(companies, setCompanies, c.id)}
                          />
                          {c.legalName}{' '}
                          <span className="text-xs text-muted-foreground">({c.countryCode})</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}
                {canSeeStructure && (companyList.data?.data.length ?? 0) > 0 && (
                  <div className="space-y-2 border-t pt-3">
                    <Field id="as-org-company" label={t('structureOf')}>
                      <Select
                        id="as-org-company"
                        value={structureCompany}
                        onChange={(e) => setOrgCompany(e.target.value)}
                      >
                        {companyList.data?.data.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.legalName}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                          {t('establishments')}
                        </p>
                        <div className="grid max-h-36 gap-1 overflow-y-auto">
                          {establishmentList.data
                            ?.filter((e) => !e.validTo || e.validTo > todayIso())
                            .map((e) => (
                              <label key={e.id} className="flex items-center gap-2 text-sm">
                                <input
                                  type="checkbox"
                                  checked={establishments.includes(e.id)}
                                  onChange={() => toggle(establishments, setEstablishments, e.id)}
                                />
                                {e.name}
                              </label>
                            ))}
                        </div>
                      </div>
                      <div className="space-y-1">
                        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                          {t('units')}
                        </p>
                        <div className="grid max-h-36 gap-1 overflow-y-auto">
                          {unitTree.data?.nodes.map((n) => (
                            <label
                              key={n.id}
                              className="flex items-center gap-2 text-sm"
                              style={{ paddingInlineStart: `${n.depth * 0.75}rem` }}
                            >
                              <input
                                type="checkbox"
                                checked={units.includes(n.id)}
                                onChange={() => toggle(units, setUnits, n.id)}
                              />
                              {label(n.labels, n.code)}
                            </label>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
                <div className="space-y-1 border-t pt-3">
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    {t('relations')}
                  </p>
                  {RELATIONS.map((r) => (
                    <label key={r} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={relations.includes(r)}
                        onChange={() =>
                          setRelations(
                            relations.includes(r)
                              ? relations.filter((v) => v !== r)
                              : [...relations, r],
                          )
                        }
                      />
                      {ts(r)}
                    </label>
                  ))}
                </div>
              </div>
            )}
          </fieldset>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {tc('cancel')}
            </Button>
            <Button type="submit" disabled={!valid || save.isPending}>
              {t('assign')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
