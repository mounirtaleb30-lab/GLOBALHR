'use client';

import { PERMISSIONS } from '@ghr/contracts';
import { ArrowRight, ShieldAlert } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader } from '@/features/shared/ui';
import { Link } from '@/i18n/navigation';
import { useVisibleNav } from './shell';
import { useCan, useTenantMe } from './session';

/**
 * Accueil : accès disponibles selon les droits effectifs. Pas d'indicateurs RH tant que les
 * modules correspondants n'existent pas (aucune donnée fictive).
 */
export function TenantHome() {
  const t = useTranslations('app');
  const tn = useTranslations('app.nav');
  const me = useTenantMe();
  const can = useCan();
  const locale = useLocale() as 'fr' | 'en' | 'ar';
  const sections = useVisibleNav().filter((n) => n.href !== '/app');
  const granted = PERMISSIONS.filter((p) => can(p.code));

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('home.title', { name: me.displayName })}
        subtitle={t('home.subtitle', { tenant: me.tenant.name })}
      />
      {!me.mfaEnabled && (
        <p className="flex items-start gap-2 rounded-md border border-warning/30 bg-warning-soft px-4 py-3 text-sm text-warning">
          <ShieldAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>
            {t('home.mfaAdvice')}{' '}
            <Link href="/app/account" className="font-medium underline underline-offset-4">
              {t('home.mfaAdviceLink')}
            </Link>
          </span>
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {sections.map(({ href, key, icon: Icon }) => (
          <Link key={href} href={href} className="group">
            <Card className="h-full transition-colors group-hover:border-primary/40">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Icon aria-hidden className="size-4 text-primary" />
                  {tn(key)}
                </CardTitle>
                <ArrowRight aria-hidden className="size-4 text-muted-foreground rtl:rotate-180" />
              </CardHeader>
              <CardContent>{t(`home.sections.${key}`)}</CardContent>
            </Card>
          </Link>
        ))}
      </div>
      <Card>
        <CardHeader>
          <CardTitle>{t('home.access')}</CardTitle>
        </CardHeader>
        <CardContent>
          {granted.length === 0 ? (
            <p>{t('home.noAccess')}</p>
          ) : (
            <ul className="grid gap-1 sm:grid-cols-2">
              {granted.map((p) => (
                <li key={p.code}>{p.labels[locale] ?? p.labels.fr}</li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
