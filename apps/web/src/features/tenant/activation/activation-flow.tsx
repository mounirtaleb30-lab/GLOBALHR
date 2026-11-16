'use client';

import { type InvitationInfo, PASSWORD_MAX_LENGTH } from '@ghr/contracts';
import { zodResolver } from '@hookform/resolvers/zod';
import { CheckCircle2, KeyRound, UserCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button, buttonVariants } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/form-controls';
import { ErrorMessage } from '@/features/auth/mfa-steps';
import { useFormatDate } from '@/features/shared/ui';
import { Link } from '@/i18n/navigation';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { cn } from '@/lib/utils';
import { tenantAuthApi } from '../api';

type State =
  | { kind: 'LOADING' }
  | { kind: 'INVALID'; message: string }
  | { kind: 'FORM'; tenant: string; token: string; info: InvitationInfo }
  | { kind: 'DONE'; tenant: string; email: string };

export type LinkPurpose = 'ACTIVATION' | 'PASSWORD_RESET';

const CLIENT = {
  ACTIVATION: { lookup: tenantAuthApi.lookupInvitation, accept: tenantAuthApi.acceptInvitation },
  PASSWORD_RESET: {
    lookup: tenantAuthApi.lookupPasswordReset,
    accept: tenantAuthApi.acceptPasswordReset,
  },
} as const;
const NAMESPACE = { ACTIVATION: 'activation', PASSWORD_RESET: 'passwordReset' } as const;

/**
 * Lien à usage unique : activation d'un compte invité, ou réinitialisation du mot de passe.
 * Le lien porte l'espace et le jeton dans le FRAGMENT (#) : ils ne sont jamais envoyés au
 * serveur web ni journalisés ; le fragment est effacé de la barre d'adresse et de
 * l'historique dès sa lecture.
 */
export function ActivationFlow({ purpose = 'ACTIVATION' }: { purpose?: LinkPurpose }) {
  const t = useTranslations(NAMESPACE[purpose]);
  const client = CLIENT[purpose];
  const errorMessage = useApiErrorMessage();
  const format = useFormatDate();
  const [state, setState] = useState<State>({ kind: 'LOADING' });
  // Lu UNE fois : l'effet peut être rejoué (StrictMode) alors que le fragment est déjà effacé
  const link = useRef<{ tenant: string | null; token: string | null } | null>(null);

  useEffect(() => {
    if (!link.current) {
      const fragment = new URLSearchParams(window.location.hash.slice(1));
      link.current = { tenant: fragment.get('tenant'), token: fragment.get('token') };
      window.history.replaceState(null, '', window.location.pathname);
    }
    const { tenant, token } = link.current;
    if (!tenant || !token) {
      setState({ kind: 'INVALID', message: t('missingLink') });
      return;
    }
    let cancelled = false;
    client
      .lookup({ tenant, token })
      .then((info) => !cancelled && setState({ kind: 'FORM', tenant, token, info }))
      .catch((e: unknown) => !cancelled && setState({ kind: 'INVALID', message: errorMessage(e) }));
    return () => {
      cancelled = true;
    };
  }, [t, errorMessage, client]);

  return (
    <div className="w-full max-w-md space-y-6 rounded-2xl border bg-card p-6 shadow-[var(--shadow-raised)] sm:p-8">
      <div className="space-y-2">
        <span className="flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
          {state.kind === 'DONE' ? (
            <CheckCircle2 aria-hidden className="size-5" />
          ) : purpose === 'ACTIVATION' ? (
            <UserCheck aria-hidden className="size-5" />
          ) : (
            <KeyRound aria-hidden className="size-5" />
          )}
        </span>
        <h1 className="text-xl font-semibold tracking-tight">
          {state.kind === 'DONE' ? t('doneTitle') : t('title')}
        </h1>
      </div>
      {state.kind === 'LOADING' && <p className="text-sm text-muted-foreground">{t('checking')}</p>}
      {state.kind === 'INVALID' && (
        <div className="space-y-4">
          <ErrorMessage message={state.message} />
          <p className="text-sm text-muted-foreground">{t('invalidHelp')}</p>
        </div>
      )}
      {state.kind === 'FORM' && (
        <>
          <p className="text-sm text-muted-foreground">
            {t('intro', { tenant: state.info.tenantName, email: state.info.email })}
          </p>
          <p className="text-xs text-muted-foreground">
            {t('expires', { date: format.dateTime(state.info.expiresAt) })}
          </p>
          <PasswordForm
            namespace={NAMESPACE[purpose]}
            minLength={state.info.passwordMinLength}
            onSubmit={async (password) => {
              const result = await client.accept({
                tenant: state.tenant,
                token: state.token,
                password,
              });
              setState({ kind: 'DONE', tenant: state.tenant, email: result.email });
            }}
          />
        </>
      )}
      {state.kind === 'DONE' && (
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">{t('doneBody', { email: state.email })}</p>
          <Link
            href={`/login?tenant=${encodeURIComponent(state.tenant)}`}
            className={cn(buttonVariants(), 'w-full')}
          >
            {t('toLogin')}
          </Link>
        </div>
      )}
    </div>
  );
}

function PasswordForm({
  namespace,
  minLength,
  onSubmit,
}: {
  namespace: (typeof NAMESPACE)[LinkPurpose];
  minLength: number;
  onSubmit: (password: string) => Promise<void>;
}) {
  const t = useTranslations(namespace);
  const errorMessage = useApiErrorMessage();
  const [error, setError] = useState<string | null>(null);
  const schema = z
    .object({
      password: z
        .string()
        .min(minLength, t('tooShort', { min: minLength }))
        .max(PASSWORD_MAX_LENGTH),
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
          await onSubmit(password);
        } catch (e) {
          setError(errorMessage(e));
        }
      })}
    >
      <Field
        id="new-password"
        label={t('password')}
        hint={t('passwordHint', { min: minLength })}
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
        {form.formState.isSubmitting ? t('submitting') : t('submit')}
      </Button>
    </form>
  );
}
