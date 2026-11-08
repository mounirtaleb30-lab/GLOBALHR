'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/form-controls';
import { type Realm, api, setReauthHandler } from '@/lib/api-client';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { ErrorMessage } from './mfa-steps';

const ENDPOINT: Record<Realm, string> = {
  platform: '/api/v1/platform/auth/reauth',
  tenant: '/api/v1/account/reauth',
};

/**
 * Demande de ré-authentification avant une action critique (ADR-047). Enregistrée auprès du
 * client API : lorsqu'une requête est refusée avec REAUTH_REQUIRED, la fenêtre s'ouvre ;
 * après validation, la requête initiale est rejouée automatiquement.
 */
export function ReauthDialog({ realm, requireCode }: { realm: Realm; requireCode: boolean }) {
  const t = useTranslations('reauth');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  useEffect(() => {
    setReauthHandler(
      () =>
        new Promise<boolean>((resolve) => {
          resolver.current = resolve;
          setPassword('');
          setCode('');
          setError(null);
          setOpen(true);
        }),
      realm,
    );
    return () => setReauthHandler(undefined, realm);
  }, [realm]);

  const finish = (ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    setOpen(false);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && finish(false)}>
      {open && (
        <DialogContent title={t('title')} description={t('intro')} closeLabel={tc('close')}>
          <form
            noValidate
            className="space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              setError(null);
              setPending(true);
              try {
                await api<void>(ENDPOINT[realm], {
                  method: 'POST',
                  body: requireCode ? { password, code } : { password },
                  noRefresh: true,
                });
                finish(true);
              } catch (err) {
                setError(errorMessage(err));
              } finally {
                setPending(false);
              }
            }}
          >
            <Field id="reauth-password" label={t('password')}>
              <Input
                id="reauth-password"
                type="password"
                autoComplete="current-password"
                autoFocus
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
            {requireCode && (
              <Field id="reauth-code" label={t('code')}>
                <Input
                  id="reauth-code"
                  dir="ltr"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                />
              </Field>
            )}
            <ErrorMessage message={error} />
            <DialogFooter>
              <Button variant="outline" onClick={() => finish(false)}>
                {tc('cancel')}
              </Button>
              <Button
                type="submit"
                disabled={pending || !password || (requireCode && code.length !== 6)}
              >
                {t('submit')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      )}
    </Dialog>
  );
}
