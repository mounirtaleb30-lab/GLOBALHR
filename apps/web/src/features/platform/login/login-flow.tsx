'use client';

import {
  type AuthStepResponse,
  ErrorCode,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  loginRequestSchema,
} from '@ghr/contracts';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/form-controls';
import {
  ErrorMessage,
  type MfaClient,
  MfaSetupStep,
  MfaVerifyStep,
  RecoveryCodesStep,
} from '@/features/auth/mfa-steps';
import { useRouter } from '@/i18n/navigation';
import { ApiError } from '@/lib/api-client';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { authApi } from '../api';

const mfaClient: MfaClient<AuthStepResponse> = authApi;

type Step =
  | { kind: 'CREDENTIALS' }
  | { kind: 'MFA_SETUP'; challengeToken: string }
  | { kind: 'RECOVERY_CODES'; codes: string[]; next: AuthStepResponse }
  | { kind: 'MFA_VERIFY'; challengeToken: string }
  | { kind: 'PASSWORD_CHANGE'; challengeToken: string };

function CredentialsStep({ onStep }: { onStep: (r: AuthStepResponse) => void }) {
  const t = useTranslations('login');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const [error, setError] = useState<string | null>(null);
  const form = useForm({
    resolver: zodResolver(loginRequestSchema),
    defaultValues: { email: '', password: '' },
  });
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={form.handleSubmit(async (values) => {
        setError(null);
        try {
          onStep(await authApi.login(values));
        } catch (e) {
          setError(errorMessage(e));
        }
      })}
    >
      <Field
        id="email"
        label={t('email')}
        error={form.formState.errors.email ? tc('invalidValue') : undefined}
      >
        <Input
          id="email"
          type="email"
          autoComplete="username"
          autoFocus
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

function PasswordStep({
  challengeToken,
  onStep,
  onExpired,
}: {
  challengeToken: string;
  onStep: (r: AuthStepResponse) => void;
  onExpired: (e: unknown) => void;
}) {
  const t = useTranslations('login.passwordStep');
  const errorMessage = useApiErrorMessage();
  const [error, setError] = useState<string | null>(null);
  const schema = z
    .object({
      password: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH),
      confirm: z.string(),
    })
    .refine((v) => v.password === v.confirm, { path: ['confirm'], message: t('mismatch') });
  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: { password: '', confirm: '' },
  });
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={form.handleSubmit(async ({ password }) => {
        setError(null);
        try {
          onStep(await authApi.changePassword(challengeToken, password));
        } catch (e) {
          if (e instanceof ApiError && e.code === ErrorCode.CHALLENGE_EXPIRED) onExpired(e);
          else setError(errorMessage(e));
        }
      })}
    >
      <p className="text-sm text-muted-foreground">{t('intro')}</p>
      <Field
        id="new-password"
        label={t('newPassword')}
        error={form.formState.errors.password?.message}
      >
        <Input
          id="new-password"
          type="password"
          autoComplete="new-password"
          {...form.register('password')}
        />
      </Field>
      <Field
        id="confirm-password"
        label={t('confirm')}
        error={form.formState.errors.confirm?.message}
      >
        <Input
          id="confirm-password"
          type="password"
          autoComplete="new-password"
          {...form.register('confirm')}
        />
      </Field>
      <ErrorMessage message={error} />
      <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>
        {t('submit')}
      </Button>
    </form>
  );
}

/** Parcours de connexion SuperAdmin : identifiants → MFA → [mot de passe] → console */
export function LoginFlow() {
  const t = useTranslations('login');
  const router = useRouter();
  const queryClient = useQueryClient();
  const errorMessage = useApiErrorMessage();
  const nextPath = useSearchParams().get('next');
  const [step, setStep] = useState<Step>({ kind: 'CREDENTIALS' });
  const [notice, setNotice] = useState<string | null>(null);

  const finish = () => {
    queryClient.removeQueries({ queryKey: ['platform'] });
    // Seuls les chemins internes de la console sont acceptés (pas de redirection ouverte)
    const target = nextPath && /^\/platform(\/[\w-]*)*$/.test(nextPath) ? nextPath : '/platform';
    router.replace(target);
  };

  const handle = (r: AuthStepResponse) => {
    setNotice(null);
    if (r.recoveryCodes?.length) {
      setStep({
        kind: 'RECOVERY_CODES',
        codes: r.recoveryCodes,
        next: { ...r, recoveryCodes: undefined },
      });
    } else if (r.step === 'DONE') finish();
    else if (r.challengeToken) setStep({ kind: r.step, challengeToken: r.challengeToken });
  };

  const restart = (e?: unknown) => {
    setNotice(e ? errorMessage(e) : null);
    setStep({ kind: 'CREDENTIALS' });
  };

  const titles: Record<Step['kind'], string> = {
    CREDENTIALS: t('title'),
    MFA_SETUP: t('mfaSetup.title'),
    RECOVERY_CODES: t('recovery.title'),
    MFA_VERIFY: t('mfaVerify.title'),
    PASSWORD_CHANGE: t('passwordStep.title'),
  };

  return (
    <div className="w-full max-w-md space-y-6 rounded-lg border bg-card p-6 shadow-sm sm:p-8">
      <div className="space-y-2">
        <span className="flex size-10 items-center justify-center rounded-md bg-primary text-primary-foreground">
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
      {step.kind === 'CREDENTIALS' && <CredentialsStep onStep={handle} />}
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
        <PasswordStep challengeToken={step.challengeToken} onStep={handle} onExpired={restart} />
      )}
      {step.kind !== 'CREDENTIALS' && step.kind !== 'RECOVERY_CODES' && (
        <Button variant="ghost" className="w-full" onClick={() => restart()}>
          {t('restart')}
        </Button>
      )}
    </div>
  );
}
