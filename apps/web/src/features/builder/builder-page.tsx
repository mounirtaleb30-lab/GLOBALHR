'use client';

import {
  CUSTOM_FIELD_ENTITIES,
  CUSTOM_FIELD_ENTITY_TYPES,
  type CustomFieldEntity,
} from '@ghr/contracts';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Field, Select } from '@/components/ui/form-controls';
import { PageHeader, useLabel } from '@/features/shared/ui';
import { useCan } from '@/features/tenant/session';
import { cn } from '@/lib/utils';
import { FieldsTab } from './fields-tab';
import { FormTab } from './form-designer';
import { MenuTab } from './menu-tab';

const TAB_PERMISSION = {
  fields: 'builder.field:manage',
  form: 'builder.form:manage',
  menu: 'builder.menu:manage',
} as const;

export function BuilderPage() {
  const t = useTranslations('builder');
  const can = useCan();
  const label = useLabel();
  const tabs = (['fields', 'form', 'menu'] as const).filter((k) => can(TAB_PERMISSION[k]));
  const [tab, setTab] = useState<(typeof tabs)[number]>(tabs[0] ?? 'fields');
  const [entity, setEntity] = useState<CustomFieldEntity>('USER');
  return (
    <div className="space-y-6">
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      <p className="text-sm text-muted-foreground">{t('scopeNotice')}</p>
      <div className="flex flex-wrap items-end gap-4">
        {tabs.length > 1 && (
          <div role="tablist" className="inline-flex rounded-md border bg-card p-1">
            {tabs.map((k) => (
              <button
                key={k}
                role="tab"
                type="button"
                aria-selected={tab === k}
                onClick={() => setTab(k)}
                className={cn(
                  'rounded px-3 py-1.5 text-sm font-medium',
                  tab === k
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {t(`tab_${k}`)}
              </button>
            ))}
          </div>
        )}
        {tab !== 'menu' && (
          <Field id="builder-entity" label={t('entity')}>
            <Select
              id="builder-entity"
              className="w-auto"
              value={entity}
              onChange={(e) => setEntity(e.target.value as CustomFieldEntity)}
            >
              {CUSTOM_FIELD_ENTITY_TYPES.map((k) => (
                <option key={k} value={k}>
                  {label(CUSTOM_FIELD_ENTITIES[k].labels, k)}
                </option>
              ))}
            </Select>
          </Field>
        )}
      </div>
      {tab === 'fields' ? (
        <FieldsTab key={entity} entity={entity} />
      ) : tab === 'form' ? (
        <FormTab key={entity} entity={entity} />
      ) : (
        <MenuTab />
      )}
    </div>
  );
}
