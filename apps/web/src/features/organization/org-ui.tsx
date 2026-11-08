'use client';

import { useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/form-controls';
import { useFormatDate } from '@/features/shared/ui';

export const todayIso = () => new Date().toISOString().slice(0, 10);
const LOCALES = ['fr', 'en', 'ar'] as const;
export type LabelsDraft = Record<(typeof LOCALES)[number], string>;

export const toLabelsDraft = (labels?: Record<string, string>): LabelsDraft => ({
  fr: labels?.['fr'] ?? '',
  en: labels?.['en'] ?? '',
  ar: labels?.['ar'] ?? '',
});
/** Langues vides retirées (repli sur le français) */
export const cleanLabels = (draft: LabelsDraft) =>
  Object.fromEntries(
    Object.entries(draft)
      .map(([k, v]) => [k, v.trim()])
      .filter(([, v]) => v),
  ) as { fr: string };

export function LabelsFields({
  id,
  value,
  onChange,
  error,
}: {
  id: string;
  value: LabelsDraft;
  onChange: (v: LabelsDraft) => void;
  error?: string | undefined;
}) {
  const t = useTranslations('organization');
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {LOCALES.map((l) => (
        <Field
          key={l}
          id={`${id}-${l}`}
          label={t(`label_${l}`)}
          error={l === 'fr' ? error : undefined}
        >
          <Input
            id={`${id}-${l}`}
            dir={l === 'ar' ? 'rtl' : 'auto'}
            maxLength={200}
            value={value[l]}
            onChange={(e) => onChange({ ...value, [l]: e.target.value })}
          />
        </Field>
      ))}
    </div>
  );
}

/** Situation d'un objet daté aujourd'hui */
export function PeriodBadge({ validFrom, validTo }: { validFrom: string; validTo: string | null }) {
  const t = useTranslations('organization.status');
  const today = todayIso();
  const status = validFrom > today ? 'PLANNED' : validTo && validTo <= today ? 'CLOSED' : 'ACTIVE';
  return (
    <Badge tone={status === 'ACTIVE' ? 'success' : status === 'PLANNED' ? 'warning' : 'neutral'}>
      {t(status)}
    </Badge>
  );
}

export function PeriodText({ validFrom, validTo }: { validFrom: string; validTo: string | null }) {
  const t = useTranslations('organization');
  const format = useFormatDate();
  return (
    <span className="text-xs text-muted-foreground">
      {validTo
        ? t('period', { from: format.date(validFrom), to: format.date(validTo) })
        : t('since', { from: format.date(validFrom) })}
    </span>
  );
}

/** Action datée (fermeture…) : date d'effet saisie puis confirmée */
export function DateActionDialog({
  trigger,
  title,
  description,
  confirmLabel,
  dateLabel,
  onConfirm,
  destructive,
  children,
}: {
  trigger: (open: () => void) => ReactNode;
  title: string;
  description: string;
  confirmLabel: string;
  dateLabel: string;
  onConfirm: (date: string) => Promise<unknown>;
  destructive?: boolean;
  children?: ReactNode;
}) {
  const tc = useTranslations('common');
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(todayIso());
  const [pending, setPending] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {trigger(() => {
        setDate(todayIso());
        setOpen(true);
      })}
      <DialogContent title={title} description={description} closeLabel={tc('close')}>
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setPending(true);
            try {
              await onConfirm(date);
              setOpen(false);
            } catch {
              // erreur notifiée par l'appelant ; la boîte reste ouverte
            } finally {
              setPending(false);
            }
          }}
        >
          <Field id="date-action" label={dateLabel}>
            <Input
              id="date-action"
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>
          {children}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {tc('cancel')}
            </Button>
            <Button
              type="submit"
              disabled={pending || !date}
              className={
                destructive ? 'bg-destructive text-white hover:bg-destructive/90' : undefined
              }
            >
              {confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Fuseaux IANA connus du navigateur (liste de suggestions) */
export function TimezoneOptions({ id }: { id: string }) {
  const zones =
    typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : ['UTC'];
  return (
    <datalist id={id}>
      {zones.map((z) => (
        <option key={z} value={z} />
      ))}
    </datalist>
  );
}
