'use client';

import {
  PLATFORM_SETTINGS,
  type PlatformSetting,
  SUPPORTED_LOCALES,
  isPlatformSettingKey,
} from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label, Select } from '@/components/ui/form-controls';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { platformApi, platformKeys } from './api';
import { useCanWrite } from './session';
import { PageHeader } from './ui';

function SettingRow({ setting }: { setting: PlatformSetting }) {
  const t = useTranslations('settings');
  const tc = useTranslations('common');
  const tLocale = useTranslations('locale');
  const canWrite = useCanWrite();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [value, setValue] = useState<string>(String(setting.value));
  const [error, setError] = useState<string | null>(null);
  const id = `setting-${setting.key}`;

  const save = useMutation({
    mutationFn: (v: unknown) => platformApi.updateSetting(setting.key, v),
    onSuccess: () => {
      toast.success(t('saved'));
      void queryClient.invalidateQueries({ queryKey: platformKeys.settings });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const parse = (): unknown =>
    typeof setting.defaultValue === 'number'
      ? Number(value)
      : typeof setting.defaultValue === 'boolean'
        ? value === 'true'
        : value.trim();

  const submit = () => {
    const parsed = parse();
    // Même règle que l'API (registre partagé) : retour immédiat, l'API reste l'arbitre
    const check = isPlatformSettingKey(setting.key)
      ? PLATFORM_SETTINGS[setting.key].schema.safeParse(parsed)
      : { success: false };
    if (!check.success) {
      setError(tc('invalidValue'));
      return;
    }
    setError(null);
    save.mutate(parsed);
  };

  const control =
    typeof setting.defaultValue === 'boolean' ? (
      <Select id={id} value={value} disabled={!canWrite} onChange={(e) => setValue(e.target.value)}>
        <option value="true">{t('enabled')}</option>
        <option value="false">{t('disabled')}</option>
      </Select>
    ) : setting.key === 'tenancy.defaultLocale' ? (
      <Select id={id} value={value} disabled={!canWrite} onChange={(e) => setValue(e.target.value)}>
        {SUPPORTED_LOCALES.map((l) => (
          <option key={l} value={l}>
            {tLocale(l)}
          </option>
        ))}
      </Select>
    ) : (
      <Input
        id={id}
        dir="ltr"
        disabled={!canWrite}
        type={typeof setting.defaultValue === 'number' ? 'number' : 'text'}
        value={value}
        aria-invalid={Boolean(error)}
        onChange={(e) => setValue(e.target.value)}
      />
    );

  return (
    <div className="grid items-start gap-2 border-b py-4 last:border-0 sm:grid-cols-[1fr_16rem_auto] sm:gap-4">
      <div className="space-y-1">
        <Label htmlFor={id} className="text-foreground">
          {t(`keys.${setting.key.replaceAll('.', '_')}`)}
        </Label>
        <p className="text-xs text-muted-foreground">
          {t('default', { value: String(setting.defaultValue) })}
          {!setting.isDefault && (
            <Badge tone="warning" className="ms-2">
              {t('modified')}
            </Badge>
          )}
        </p>
      </div>
      <div className="space-y-1">
        {control}
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
      {canWrite && (
        <Button
          variant="outline"
          disabled={save.isPending || value === String(setting.value)}
          onClick={submit}
        >
          {tc('save')}
        </Button>
      )}
    </div>
  );
}

export function SettingsPage() {
  const t = useTranslations('settings');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const settings = useQuery({ queryKey: platformKeys.settings, queryFn: platformApi.settings });
  const groups = ['tenancy', 'security', 'invitations'] as const;

  return (
    <div className="space-y-6">
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      {settings.isPending && <p className="text-sm text-muted-foreground">{tc('loading')}</p>}
      {settings.error && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(settings.error)}
        </p>
      )}
      {settings.data &&
        groups.map((group) => (
          <Card key={group}>
            <CardHeader>
              <CardTitle>{t(`groups.${group}`)}</CardTitle>
            </CardHeader>
            <CardContent>
              {settings.data
                .filter((s) => s.group === group)
                .map((s) => (
                  <SettingRow key={`${s.key}:${String(s.value)}`} setting={s} />
                ))}
            </CardContent>
          </Card>
        ))}
    </div>
  );
}
