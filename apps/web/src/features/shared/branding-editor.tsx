'use client';

import {
  BRANDING_LIMITS,
  type Branding,
  brandPalette,
  contrastRatio,
  THEME_SURFACES,
} from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ImageUp, RotateCcw, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form-controls';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { ConfirmDialog } from './ui';

export interface BrandingAccess {
  queryKey: readonly unknown[];
  get: () => Promise<Branding>;
  setColor: (color: string | null) => Promise<Branding>;
  setLogo: (file: File) => Promise<Branding>;
  removeLogo: () => Promise<Branding>;
  logoUrl: (version: string) => string;
}

const DEFAULT_COLOR = '#1d4ed8';
const HEX = /^#[0-9a-fA-F]{6}$/;

/** Aperçu des usages de la couleur, avec les contrastes réellement appliqués */
function Preview({ color }: { color: string }) {
  const t = useTranslations('branding');
  const p = brandPalette(color.toLowerCase());
  const ratio = (a: string, b: string) => contrastRatio(a, b).toFixed(1);
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-3 rounded-xl border bg-[#f6f7f9] p-4 text-[#0f172a]">
        <p className="text-xs font-semibold uppercase tracking-wider text-[#5b6578]">
          {t('previewLight')}
        </p>
        <span
          className="inline-flex h-9 items-center rounded-lg px-4 text-sm font-medium shadow-sm"
          style={{ backgroundColor: p.primary, color: p.primaryForeground }}
        >
          {t('sampleButton')}
        </span>
        <p className="text-sm">
          <span className="font-medium underline" style={{ color: p.primaryTextLight }}>
            {t('sampleLink')}
          </span>
        </p>
        <span
          className="inline-flex rounded-lg px-3 py-1.5 text-sm font-medium"
          style={{ backgroundColor: p.primarySoftLight, color: p.primaryTextLight }}
        >
          {t('sampleActive')}
        </span>
        <p className="text-xs text-[#5b6578]">
          {t('contrast', {
            button: ratio(p.primary, p.primaryForeground),
            text: ratio(p.primaryTextLight, THEME_SURFACES.light),
          })}
        </p>
      </div>
      <div className="space-y-3 rounded-xl border border-[#243042] bg-[#111827] p-4 text-[#e6e9ef]">
        <p className="text-xs font-semibold uppercase tracking-wider text-[#9aa4b5]">
          {t('previewDark')}
        </p>
        <span
          className="inline-flex h-9 items-center rounded-lg px-4 text-sm font-medium shadow-sm"
          style={{ backgroundColor: p.primary, color: p.primaryForeground }}
        >
          {t('sampleButton')}
        </span>
        <p className="text-sm">
          <span className="font-medium underline" style={{ color: p.primaryTextDark }}>
            {t('sampleLink')}
          </span>
        </p>
        <span
          className="inline-flex rounded-lg px-3 py-1.5 text-sm font-medium"
          style={{ backgroundColor: p.primarySoftDark, color: p.primaryTextDark }}
        >
          {t('sampleActive')}
        </span>
        <p className="text-xs text-[#9aa4b5]">
          {t('contrast', {
            button: ratio(p.primary, p.primaryForeground),
            text: ratio(p.primaryTextDark, THEME_SURFACES.dark),
          })}
        </p>
      </div>
    </div>
  );
}

/**
 * Identité visuelle d'un client (ADR-061) : couleur principale (lisibilité garantie par la
 * palette dérivée, aperçu clair et sombre) et logo (PNG ou JPEG, ré-encodé par le serveur).
 * Partagé par l'espace client et l'espace SuperAdmin (accès fournis par `access`).
 */
export function BrandingEditor({
  access,
  readOnly,
}: {
  access: BrandingAccess;
  readOnly?: boolean;
}) {
  const t = useTranslations('branding');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const branding = useQuery({ queryKey: access.queryKey, queryFn: access.get });
  const [color, setColor] = useState(DEFAULT_COLOR);
  useEffect(() => {
    if (branding.data) setColor(branding.data.primaryColor ?? DEFAULT_COLOR);
  }, [branding.data]);
  const done = (message: string) => (data: Branding) => {
    toast.success(message);
    queryClient.setQueryData(access.queryKey, data);
  };
  const saveColor = useMutation({
    mutationFn: (value: string | null) => access.setColor(value),
    onSuccess: done(t('colorSaved')),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const upload = useMutation({
    mutationFn: access.setLogo,
    onSuccess: done(t('logoSaved')),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const valid = HEX.test(color);
  const current = branding.data?.primaryColor ?? null;
  return (
    <div className="space-y-6">
      {branding.error && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(branding.error)}
        </p>
      )}
      <Card role="region" aria-label={t('logoTitle')}>
        <CardHeader>
          <CardTitle>{t('logoTitle')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p>{t('logoIntro', { mb: BRANDING_LIMITS.logoInputMaxBytes / 1024 / 1024 })}</p>
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex h-20 w-48 items-center justify-center rounded-xl border border-dashed bg-muted/40 p-2">
              {branding.data?.logoVersion ? (
                <img
                  src={access.logoUrl(branding.data.logoVersion)}
                  alt={t('logoCurrent')}
                  className="max-h-16 max-w-full object-contain"
                />
              ) : (
                <span className="text-xs text-muted-foreground">{t('noLogo')}</span>
              )}
            </div>
            {!readOnly && (
              <div className="flex flex-wrap gap-2">
                <input
                  id="branding-logo"
                  type="file"
                  accept="image/png,image/jpeg"
                  className="sr-only"
                  disabled={upload.isPending}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) upload.mutate(file);
                  }}
                />
                <label htmlFor="branding-logo" className={buttonVariants({ variant: 'outline' })}>
                  <ImageUp aria-hidden />
                  {upload.isPending ? t('uploading') : t('uploadLogo')}
                </label>
                {branding.data?.logoVersion && (
                  <ConfirmDialog
                    title={t('removeTitle')}
                    description={t('removeIntro')}
                    confirmLabel={t('removeLogo')}
                    destructive
                    onConfirm={() =>
                      access
                        .removeLogo()
                        .then(done(t('logoRemoved')))
                        .catch((e: unknown) => {
                          toast.error(errorMessage(e));
                          throw e;
                        })
                    }
                    trigger={(open) => (
                      <Button variant="ghost" onClick={open}>
                        <Trash2 aria-hidden />
                        {t('removeLogo')}
                      </Button>
                    )}
                  />
                )}
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      <Card role="region" aria-label={t('colorTitle')}>
        <CardHeader>
          <CardTitle>{t('colorTitle')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p>{t('colorIntro')}</p>
          <form
            noValidate
            className="flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (valid) saveColor.mutate(color.toLowerCase());
            }}
          >
            <Field
              id="branding-color"
              label={t('color')}
              error={valid ? undefined : t('invalidColor')}
            >
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  aria-label={t('colorPicker')}
                  disabled={readOnly}
                  value={valid ? color.toLowerCase() : DEFAULT_COLOR}
                  onChange={(e) => setColor(e.target.value)}
                  className="h-9 w-12 cursor-pointer rounded-lg border border-input bg-card p-1"
                />
                <Input
                  id="branding-color"
                  dir="ltr"
                  className="w-32 font-mono"
                  maxLength={7}
                  disabled={readOnly}
                  value={color}
                  aria-invalid={!valid}
                  onChange={(e) => setColor(e.target.value.trim())}
                />
              </div>
            </Field>
            {!readOnly && (
              <>
                <Button type="submit" disabled={!valid || saveColor.isPending}>
                  {t('saveColor')}
                </Button>
                {current && (
                  <Button variant="ghost" onClick={() => saveColor.mutate(null)}>
                    <RotateCcw aria-hidden />
                    {t('resetColor')}
                  </Button>
                )}
              </>
            )}
          </form>
          {valid && <Preview color={color} />}
        </CardContent>
      </Card>
    </div>
  );
}
