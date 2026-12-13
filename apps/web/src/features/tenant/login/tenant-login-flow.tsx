'use client';

import { PASSWORD_MIN_LENGTH, type TenantAuthStep, tenantLoginSchema } from '@ghr/contracts';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/form-controls';
import {
  ErrorMessage,
  type MfaClient,
  MfaSetupStep,
  MfaVerifyStep,
  RecoveryCodesStep,
} from '@/features/auth/mfa-steps';
import { PasswordStep } from '@/features/auth/password-step';
import { Link, useRouter } from '@/i18n/navigation';
import { useBrandColor } from '@/lib/appearance';
import { readStored, writeStored } from '@/lib/safe-storage';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { brandingApi, tenantAuthApi } from '../api';

const SLUG = /^[a-z0-9][a-z0-9-]{1,62}$/;

/**
 * Identité visuelle de l'espace sur la page de connexion (ADR-061) : identifiant passé dans
 * l'adresse ou dernier espace utilisé sur ce navigateur ; inconnu : identité de la plateforme.
 */
function useLoginBranding(fromUrl: string | null) {
  const [slug, setSlug] = useState<string | null>(fromUrl);
  useEffect(() => {
    if (!fromUrl) setSlug(readStored(LAST_TENANT_KEY));
  }, [fromUrl]);
  const valid = slug && SLUG.test(slug) ? slug : null;
  const branding = useQuery({
    queryKey: ['public', 'branding', valid],
    queryFn: () => brandingApi.public(valid!),
    enabled: valid !== null,
    staleTime: 300_000,
    retry: false,
  });
  useBrandColor(branding.data?.primaryColor);
  return valid && branding.data?.logoVersion
    ? brandingApi.publicLogoUrl(valid, branding.data.logoVersion)
    : null;
}

type Step =
  | { kind: 'CREDENTIALS' }
  | { kind: 'MFA_SETUP'; challengeToken: string }
  | { kind: 'RECOVERY_CODES'; codes: string[]; next: TenantAuthStep }
  | { kind: 'MFA_VERIFY'; challengeToken: string }
  | { kind: 'PASSWORD_CHANGE'; challengeToken: string; minLength: number };

/** Dernier espace utilisé sur ce navigateur (confort : l'identifiant d'espace n'est pas secret) */
const LAST_TENANT_KEY = 'ghr.lastTenant';

const mfaClient: MfaClient<TenantAuthStep> = tenantAuthApi;

function CredentialsStep({
  onStep,
  initialTenant,
}: {
  onStep: (r: TenantAuthStep) => void;
  initialTenant: string;
}) {
  const t = useTranslations('tenantLogin');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const [error, setError] = useState<string | null>(null);
  const form = useForm({
    resolver: zodResolver(tenantLoginSchema),
    defaultValues: { tenant: initialTenant, email: '', password: '' },
  });
  useEffect(() => {
    if (!initialTenant) {
      const last = readStored(LAST_TENANT_KEY);
      if (last) form.setValue('tenant', last);
    }
  }, [initialTenant, form]);
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={form.handleSubmit(async (values) => {
        setError(null);
        try {
          const result = await tenantAuthApi.login(values);
          writeStored(LAST_TENANT_KEY, values.tenant);
          onStep(result);
        } catch (e) {
          setError(errorMessage(e));
        }
      })}
    >
      <Field
        id="tenant"
        label={t('tenant')}
        hint={t('tenantHint')}
        error={form.formState.errors.tenant ? tc('invalidValue') : undefined}
      >
        <Input
          id="tenant"
          dir="ltr"
          autoCapitalize="none"
          spellCheck={false}
          autoComplete="organization"
          aria-invalid={Boolean(form.formState.errors.tenant)}
          {...form.register('tenant', { setValueAs: (v: string) => v.trim().toLowerCase() })}
        />
      </Field>
      <Field
        id="email"
        label={t('email')}
        error={form.formState.errors.email ? tc('invalidValue') : undefined}
      >
        <Input
          id="email"
          type="email"
          autoComplete="username"
          aria-invalid={Boolean(form.formState.errors.email)}
          {...form.register('email')}
        />
      </Field>
      <Field id="password" label={t('password')}>
        <Input
          id="password"
          type="password"
          autoComplete="current-password"
          {...form.register('password')}
        />
      </Field>
      <ErrorMessage message={error} />
      <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>
        {form.formState.isSubmitting ? t('submitting') : t('submit')}
      </Button>
    </form>
  );
}

/** Connexion des utilisateurs clients : espace + identifiants → [MFA] → application */
export function TenantLoginFlow() {
  const t = useTranslations('tenantLogin');
  const tl = useTranslations('login');
  const router = useRouter();
  const queryClient = useQueryClient();
  const errorMessage = useApiErrorMessage();
  const params = useSearchParams();
  const nextPath = params.get('next');
  const [step, setStep] = useState<Step>({ kind: 'CREDENTIALS' });
  const [notice, setNotice] = useState<string | null>(null);
  const logoUrl = useLoginBranding(params.get('tenant'));

  const finish = () => {
    queryClient.removeQueries({ queryKey: ['tenant'] });
    // Chemins internes de l'application uniquement (pas de redirection ouverte)
    const target = nextPath && /^\/app(\/[\w-]*)*$/.test(nextPath) ? nextPath : '/app';
    router.replace(target);
  };

  const handle = (r: TenantAuthStep) => {
    setNotice(null);
    if (r.recoveryCodes?.length) {
      setStep({
        kind: 'RECOVERY_CODES',
        codes: r.recoveryCodes,
        next: { ...r, recoveryCodes: undefined },
      });
    } else if (r.step === 'DONE') finish();
    else if (r.challengeToken && (r.step === 'MFA_SETUP' || r.step === 'MFA_VERIFY')) {
      setStep({ kind: r.step, challengeToken: r.challengeToken });
    } else if (r.challengeToken && r.step === 'PASSWORD_CHANGE') {
      // Mot de passe provisoire fixé par un administrateur : à remplacer avant la session
      setStep({
        kind: 'PASSWORD_CHANGE',
        challengeToken: r.challengeToken,
        minLength: r.passwordMinLength ?? PASSWORD_MIN_LENGTH,
      });
    }
  };

  const restart = (e?: unknown) => {
    setNotice(e ? errorMessage(e) : null);
    setStep({ kind: 'CREDENTIALS' });
  };

  const titles: Record<Step['kind'], string> = {
    CREDENTIALS: t('title'),
    MFA_SETUP: tl('mfaSetup.title'),
    RECOVERY_CODES: tl('recovery.title'),
    MFA_VERIFY: tl('mfaVerify.title'),
    PASSWORD_CHANGE: tl('passwordStep.title'),
  };

  return (
    <div className="w-full max-w-md space-y-6 rounded-2xl border bg-card p-6 shadow-[var(--shadow-raised)] sm:p-8">
      {logoUrl && (
        <img src={logoUrl} alt={t('tenantLogo')} className="h-12 max-w-[12rem] object-contain" />
      )}
      <div className="space-y-2">
        <span className="flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
          {step.kind === 'CREDENTIALS' ? (
            <KeyRound aria-hidden className="size-5" />
          ) : (
            <ShieldCheck aria-hidden className="size-5" />
          )}
        </span>
        <h1 className="text-xl font-semibold tracking-tight">{titles[step.kind]}</h1>
        {step.kind === 'CREDENTIALS' && (
          <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
        )}
      </div>
      <ErrorMessage message={notice} />
      {step.kind === 'CREDENTIALS' && (
        <CredentialsStep onStep={handle} initialTenant={params.get('tenant') ?? ''} />
      )}
      {step.kind === 'MFA_SETUP' && (
        <MfaSetupStep
          client={mfaClient}
          challengeToken={step.challengeToken}
          onStep={handle}
          onExpired={restart}
        />
      )}
      {step.kind === 'RECOVERY_CODES' && (
        <RecoveryCodesStep codes={step.codes} onContinue={() => handle(step.next)} />
      )}
      {step.kind === 'MFA_VERIFY' && (
        <MfaVerifyStep
          client={mfaClient}
          challengeToken={step.challengeToken}
          onStep={handle}
          onExpired={restart}
        />
      )}
      {step.kind === 'PASSWORD_CHANGE' && (
        <PasswordStep
          minLength={step.minLength}
          intro={tl('passwordStep.temporaryIntro', { min: step.minLength })}
          submit={(password) => tenantAuthApi.changeRequiredPassword(step.challengeToken, password)}
          onStep={handle}
          onExpired={restart}
        />
      )}
      {step.kind !== 'CREDENTIALS' && step.kind !== 'RECOVERY_CODES' && (
        <Button variant="ghost" className="w-full" onClick={() => restart()}>
          {tl('restart')}
        </Button>
      )}
      {step.kind === 'CREDENTIALS' && (
        <p className="text-center text-xs text-muted-foreground">
          <Link href="/platform/login" className="underline-offset-4 hover:underline">
            {t('platformLink')}
          </Link>
        </p>
      )}
    </div>
  );
}
