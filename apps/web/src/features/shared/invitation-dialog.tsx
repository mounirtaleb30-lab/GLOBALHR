'use client';

import type { InvitationIssued } from '@ghr/contracts';
import { Copy, Info, MailCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { useFormatDate } from './ui';

/**
 * Lien à usage unique — activation ou réinitialisation du mot de passe (le serveur n'en
 * conserve que l'empreinte). Envoyé par e-mail au titulaire quand l'envoi est configuré
 * (ADR-066) ; sinon affiché UNE SEULE FOIS, à transmettre par l'administrateur.
 */
export function InvitationDialog({
  invitation,
  onClose,
  kind = 'invitation',
}: {
  invitation: InvitationIssued | null;
  onClose: () => void;
  kind?: 'invitation' | 'passwordResetLink';
}) {
  const t = useTranslations(kind);
  const tc = useTranslations('common');
  const format = useFormatDate();
  const [copied, setCopied] = useState(false);
  return (
    <Dialog
      open={invitation !== null}
      onOpenChange={(open) => {
        if (!open) {
          setCopied(false);
          onClose();
        }
      }}
    >
      {invitation && (
        <DialogContent
          title={t('title')}
          description={t(invitation.invitationUrl ? 'intro' : 'emailIntro', {
            email: invitation.email,
            date: format.dateTime(invitation.expiresAt),
          })}
          closeLabel={tc('close')}
        >
          {invitation.invitationUrl === null ? (
            <p className="flex items-start gap-2 text-sm">
              <MailCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
              {t('emailNote')}
            </p>
          ) : (
            <div className="space-y-3">
              <code
                dir="ltr"
                className="block break-all rounded-md border bg-muted/50 p-3 font-mono text-xs"
              >
                {invitation.invitationUrl}
              </code>
              <Button
                variant="outline"
                className="w-full"
                onClick={async () => {
                  await navigator.clipboard.writeText(invitation.invitationUrl ?? '');
                  setCopied(true);
                }}
              >
                <Copy aria-hidden />
                {copied ? tc('copied') : tc('copy')}
              </Button>
              <p className="flex items-start gap-2 text-xs text-muted-foreground">
                <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                {t('note')}
              </p>
            </div>
          )}
          <DialogFooter>
            <Button onClick={onClose}>
              {t(invitation.invitationUrl === null ? 'emailDone' : 'done')}
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}
