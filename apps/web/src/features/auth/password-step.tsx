'use client';

import { ErrorCode, PASSWORD_MAX_LENGTH } from '@ghr/contracts';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/form-controls';
import { ApiError } from '@/lib/api-client';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { ErrorMessage } from './mfa-steps';

/**
 * Étape de connexion « choisissez votre mot de passe » : mot de passe initial (console
 * SuperAdmin) ou provisoire fixé par un administrateur (espace client, ADR-069).
 */
export function PasswordStep<R>({
  minLength,
  intro,
  submit,
  onStep,
  onExpired,
}: {
  minLength: number;
  intro: string;
  submit: (password: string) => Promise<R>;
  onStep: (r: R) => void;
  onExpired: (e: unknown) => void;
}) {
  const t = useTranslations('login.passwordStep');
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
          onStep(await submit(password));
        } catch (e) {
          if (
            e instanceof ApiError &&
            (e.code === ErrorCode.CHALLENGE_EXPIRED ||
              e.code === ErrorCode.TEMPORARY_PASSWORD_EXPIRED)
          )
            onExpired(e);
          else setError(errorMessage(e));
        }
      })}
    >
      <p className="text-sm text-muted-foreground">{intro}</p>
      <Field
        id="new-password"
        label={t('newPassword')}
        error={form.formState.errors.password?.message}
      >
        <Input
          id="new-password"
          type="password"
          autoComplete="new-password"
          autoFocus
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
