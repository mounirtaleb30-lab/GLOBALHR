'use client';

import type { InvitationIssued } from '@ghr/contracts';
import { Copy, Info } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { useFormatDate } from './ui';

/**
 * Affiche UNE SEULE FOIS un lien à usage unique — activation ou réinitialisation du mot de
 * passe (le serveur n'en conserve que l'empreinte).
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
          description={t('intro', {
            email: invitation.email,
            date: format.dateTime(invitation.expiresAt),
          })}
          closeLabel={tc('close')}
        >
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
                await navigator.clipboard.writeText(invitation.invitationUrl);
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
          <DialogFooter>
            <Button onClick={onClose}>{t('done')}</Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}
