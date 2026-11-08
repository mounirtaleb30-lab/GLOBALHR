'use client';

import { ErrorCode } from '@ghr/contracts';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslations } from 'next-intl';
import QRCode from 'qrcode';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/form-controls';
import { ApiError } from '@/lib/api-client';
import { useApiErrorMessage } from '@/lib/use-api-error';

/**
 * Étapes MFA communes aux deux espaces (éditeur et utilisateurs clients). Chaque parcours
 * fournit ses propres appels d'API ; l'interface et les règles d'affichage sont partagées.
 */
export interface AuthStep {
  step: 'MFA_SETUP' | 'MFA_VERIFY' | 'PASSWORD_CHANGE' | 'DONE';
  challengeToken?: string | undefined;
  recoveryCodes?: string[] | undefined;
}

export interface MfaClient<R extends AuthStep> {
  mfaSetup: (challengeToken: string) => Promise<{ secret: string; otpauthUri: string }>;
  mfaActivate: (challengeToken: string, code: string) => Promise<R>;
  mfaVerify: (body: { challengeToken: string; code?: string; recoveryCode?: string }) => Promise<R>;
}

export function ErrorMessage({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      className="rounded-md border border-destructive/30 bg-destructive-soft px-3 py-2 text-sm text-destructive"
    >
      {message}
    </p>
  );
}

const codeSchema = z.object({ code: z.string().regex(/^\d{6}$/) });

/** QR code + clé manuelle, générés localement (le secret n'est transmis à aucun tiers) */
export function TotpEnrollment({ secret, otpauthUri }: { secret: string; otpauthUri: string }) {
  const t = useTranslations('login.mfaSetup');
  const [qr, setQr] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void QRCode.toDataURL(otpauthUri, { margin: 1, width: 192 }).then((url) => {
      if (!cancelled) setQr(url);
    });
    return () => {
      cancelled = true;
    };
  }, [otpauthUri]);
  return (
    <div className="flex flex-col items-center gap-3 rounded-lg border bg-muted/40 p-4">
      {qr && (
        <img src={qr} alt={t('qrAlt')} width={192} height={192} className="rounded bg-white p-1" />
      )}
      <p className="text-xs text-muted-foreground">{t('manualEntry')}</p>
      <code
        dir="ltr"
        className="break-all rounded bg-card px-2 py-1 font-mono text-xs tracking-wider"
      >
        {secret.match(/.{1,4}/g)?.join(' ')}
      </code>
    </div>
  );
}

/** Saisie d'un code TOTP à 6 chiffres */
export function TotpCodeForm({
  submitLabel,
  disabled,
  onSubmit,
}: {
  submitLabel: string;
  disabled?: boolean;
  onSubmit: (code: string) => Promise<string | null>;
}) {
  const t = useTranslations('login.mfaSetup');
  const [error, setError] = useState<string | null>(null);
  const form = useForm({ resolver: zodResolver(codeSchema), defaultValues: { code: '' } });
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={form.handleSubmit(async ({ code }) => {
        setError(null);
        setError(await onSubmit(code));
      })}
    >
      <Field id="code" label={t('code')}>
        <Input
          id="code"
          dir="ltr"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          {...form.register('code')}
        />
      </Field>
      <ErrorMessage message={error} />
      <Button type="submit" className="w-full" disabled={disabled || form.formState.isSubmitting}>
        {submitLabel}
      </Button>
    </form>
  );
}

export function MfaSetupStep<R extends AuthStep>({
  client,
  challengeToken,
  onStep,
  onExpired,
}: {
  client: MfaClient<R>;
  challengeToken: string;
  onStep: (r: R) => void;
  onExpired: (e: unknown) => void;
}) {
  const t = useTranslations('login.mfaSetup');
  const errorMessage = useApiErrorMessage();
  const [setup, setSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);

  // Références stables : l'effet ne dépend QUE du jeton d'étape (sinon il serait rejoué à
  // chaque rendu du parent). Le serveur renvoie de toute façon le même secret (Phase 3).
  const onExpiredRef = useRef(onExpired);
  const clientRef = useRef(client);
  useEffect(() => {
    onExpiredRef.current = onExpired;
    clientRef.current = client;
  }, [onExpired, client]);

  useEffect(() => {
    let cancelled = false;
    clientRef.current
      .mfaSetup(challengeToken)
      .then((s) => {
        if (!cancelled) setSetup(s);
      })
      .catch((e: unknown) => {
        if (!cancelled) onExpiredRef.current(e);
      });
    return () => {
      cancelled = true;
    };
  }, [challengeToken]);

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t('intro')}</p>
      {setup && <TotpEnrollment secret={setup.secret} otpauthUri={setup.otpauthUri} />}
      <TotpCodeForm
        submitLabel={t('activate')}
        disabled={!setup}
        onSubmit={async (code) => {
          try {
            onStep(await client.mfaActivate(challengeToken, code));
            return null;
          } catch (e) {
            if (e instanceof ApiError && e.code === ErrorCode.CHALLENGE_EXPIRED) onExpired(e);
            return errorMessage(e);
          }
        }}
      />
    </div>
  );
}

export function RecoveryCodesStep({
  codes,
  onContinue,
}: {
  codes: string[];
  onContinue: () => void;
}) {
  const t = useTranslations('login.recovery');
  const tc = useTranslations('common');
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t('intro')}</p>
      <ul
        dir="ltr"
        className="grid grid-cols-2 gap-2 rounded-lg border bg-muted/40 p-4 font-mono text-sm"
      >
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <Button
        variant="outline"
        className="w-full"
        onClick={async () => {
          await navigator.clipboard.writeText(codes.join('\n'));
          setCopied(true);
        }}
      >
        {copied ? tc('copied') : t('copyAll')}
      </Button>
      <Button className="w-full" onClick={onContinue}>
        {t('confirm')}
      </Button>
    </div>
  );
}

export function MfaVerifyStep<R extends AuthStep>({
  client,
  challengeToken,
  onStep,
  onExpired,
}: {
  client: MfaClient<R>;
  challengeToken: string;
  onStep: (r: R) => void;
  onExpired: (e: unknown) => void;
}) {
  const t = useTranslations('login.mfaVerify');
  const errorMessage = useApiErrorMessage();
  const [useRecovery, setUseRecovery] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useForm({ defaultValues: { value: '' } });
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={form.handleSubmit(async ({ value }) => {
        setError(null);
        try {
          const input = value.trim();
          onStep(
            await client.mfaVerify(
              useRecovery
                ? { challengeToken, recoveryCode: input }
                : { challengeToken, code: input },
            ),
          );
        } catch (e) {
          if (e instanceof ApiError && e.code === ErrorCode.CHALLENGE_EXPIRED) onExpired(e);
          else setError(errorMessage(e));
        }
      })}
    >
      <p className="text-sm text-muted-foreground">{t('intro')}</p>
      <Field id="mfa" label={useRecovery ? t('recoveryCode') : t('code')}>
        <Input
          id="mfa"
          dir="ltr"
          autoFocus
          inputMode={useRecovery ? 'text' : 'numeric'}
          autoComplete="one-time-code"
          maxLength={useRecovery ? 11 : 6}
          {...form.register('value', { required: true })}
        />
      </Field>
      <ErrorMessage message={error} />
      <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>
        {t('verify')}
      </Button>
      <Button
        type="button"
        variant="ghost"
        className="w-full"
        onClick={() => {
          setUseRecovery((r) => !r);
          form.reset();
          setError(null);
        }}
      >
        {useRecovery ? t('useCode') : t('useRecovery')}
      </Button>
    </form>
  );
}
