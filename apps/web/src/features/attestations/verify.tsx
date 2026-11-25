'use client';

import type { AttestationVerification } from '@ghr/contracts';
import { BadgeCheck, ShieldAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form-controls';
import { useFormatDate } from '@/features/shared/ui';
import { api } from '@/lib/api-client';

/** Vérification publique d'un document délivré (code imprimé sur le document) */
export function VerifyAttestation({ tenant }: { tenant: string }) {
  const t = useTranslations('attestations.verify');
  const { dateTime } = useFormatDate();
  const [code, setCode] = useState('');
  const [result, setResult] = useState<AttestationVerification | null>(null);
  const [busy, setBusy] = useState(false);
  const check = async () => {
    setBusy(true);
    try {
      setResult(
        await api<AttestationVerification>(
          `/api/v1/verify/${encodeURIComponent(tenant)}/${encodeURIComponent(code.trim())}`,
          { noRefresh: true },
        ),
      );
    } catch {
      setResult({ valid: false, reference: null, issuedAt: null, company: null, template: null });
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="mx-auto w-full max-w-lg px-4 py-12">
      <Card>
        <CardHeader>
          <CardTitle>{t('title')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <p className="text-muted-foreground">{t('intro')}</p>
          <Field id="verify-code" label={t('code')}>
            <Input
              id="verify-code"
              dir="ltr"
              autoComplete="off"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
            />
          </Field>
          <Button disabled={busy || code.trim().length < 8} onClick={() => void check()}>
            {t('check')}
          </Button>
          {result && (
            <div role="status" className="rounded-xl border p-4">
              {result.valid ? (
                <div className="space-y-1">
                  <p className="flex items-center gap-2 font-medium text-success">
                    <BadgeCheck aria-hidden className="size-5" />
                    {t('valid')}
                  </p>
                  <p>
                    {t('details', {
                      template: result.template ?? '',
                      company: result.company ?? '',
                    })}
                  </p>
                  <p className="text-muted-foreground">
                    {t('issued', {
                      reference: result.reference ?? '',
                      date: dateTime(result.issuedAt ?? ''),
                    })}
                  </p>
                </div>
              ) : (
                <p className="flex items-center gap-2 font-medium text-destructive">
                  <ShieldAlert aria-hidden className="size-5" />
                  {t('invalid')}
                </p>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
