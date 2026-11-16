'use client';

import {
  TEMPORARY_PASSWORD_TTL_HOURS,
  type TemporaryPasswordIssued,
  type UserDetail,
} from '@ghr/contracts';
import { useMutation } from '@tanstack/react-query';
import { Copy, Info, KeyRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/form-controls';
import { useFormatDate } from '@/features/shared/ui';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { iamApi } from '../api';

type Mode = 'GENERATE' | 'MANUAL';

/**
 * Mot de passe provisoire fixé par l'administrateur (ADR-069) : généré (recommandé) ou saisi,
 * affiché UNE SEULE FOIS, à remplacer par l'utilisateur à sa prochaine connexion.
 */
export function TemporaryPasswordDialog({
  user,
  onDone,
}: {
  user: UserDetail;
  onDone: () => void;
}) {
  const t = useTranslations('users.actions.temporaryPassword');
  const tc = useTranslations('common');
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>('GENERATE');
  const [password, setPassword] = useState('');
  const [issued, setIssued] = useState<TemporaryPasswordIssued | null>(null);
  const [copied, setCopied] = useState(false);
  const save = useMutation({
    mutationFn: () => iamApi.setTemporaryPassword(user.id, mode === 'MANUAL' ? { password } : {}),
    onSuccess: (result) => {
      setPassword('');
      setIssued(result);
      onDone();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const close = () => {
    setOpen(false);
    setMode('GENERATE');
    setPassword('');
    setIssued(null);
    setCopied(false);
  };
  const manualInvalid = mode === 'MANUAL' && password.length < 10;

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? setOpen(true) : close())}>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <KeyRound aria-hidden />
        {t('button')}
      </Button>
      {issued ? (
        <DialogContent title={t('doneTitle')} closeLabel={tc('close')}>
          <div className="space-y-3">
            {issued.password ? (
              <>
                <p className="text-sm">{t('generatedIntro', { name: user.displayName })}</p>
                <code
                  dir="ltr"
                  data-testid="temporary-password"
                  className="block select-all rounded-md border bg-muted/50 p-3 text-center font-mono text-lg tracking-wider"
                >
                  {issued.password}
                </code>
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={async () => {
                    await navigator.clipboard.writeText(issued.password ?? '');
                    setCopied(true);
                  }}
                >
                  <Copy aria-hidden />
                  {copied ? tc('copied') : tc('copy')}
                </Button>
              </>
            ) : (
              <p className="text-sm">{t('manualDone', { name: user.displayName })}</p>
            )}
            <p className="text-sm text-muted-foreground">
              {t('expires', { date: format.dateTime(issued.expiresAt) })}
            </p>
            <p className="flex items-start gap-2 text-xs text-muted-foreground">
              <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
              {t('note')}
            </p>
          </div>
          <DialogFooter>
            <Button onClick={close}>{t(issued.password ? 'doneGenerated' : 'done')}</Button>
          </DialogFooter>
        </DialogContent>
      ) : (
        <DialogContent
          title={t('title')}
          description={t('intro', { hours: TEMPORARY_PASSWORD_TTL_HOURS })}
          closeLabel={tc('close')}
        >
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!manualInvalid) save.mutate();
            }}
          >
            {user.status === 'INVITED' && (
              <p className="flex items-start gap-2 text-sm">
                <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
                {t('invitedNote')}
              </p>
            )}
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t('mode')}</legend>
              {(['GENERATE', 'MANUAL'] as const).map((m) => (
                <label key={m} className="flex items-start gap-2 text-sm">
                  <input
                    type="radio"
                    name="temporary-password-mode"
                    className="mt-1"
                    checked={mode === m}
                    onChange={() => setMode(m)}
                  />
                  <span>
                    <strong>{t(`modes.${m}`)}</strong>
                    <span className="block text-xs text-muted-foreground">
                      {t(`modeHints.${m}`)}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
            {mode === 'MANUAL' && (
              <Field id="temporary-password" label={t('password')} hint={t('passwordHint')}>
                <Input
                  id="temporary-password"
                  dir="ltr"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={128}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </Field>
            )}
            <DialogFooter>
              <Button variant="outline" onClick={close}>
                {tc('cancel')}
              </Button>
              <Button type="submit" disabled={save.isPending || manualInvalid}>
                {t('submit')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      )}
    </Dialog>
  );
}
