'use client';

import { SUPPORTED_LOCALES } from '@ghr/contracts';
import { Languages } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useTransition } from 'react';
import { usePathname, useRouter } from '@/i18n/navigation';
import { cn } from '@/lib/utils';

export function LocaleSwitcher() {
  const t = useTranslations('locale');
  const current = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();

  return (
    <div
      role="group"
      aria-label={t('label')}
      className="flex items-center gap-1 rounded-md border bg-card p-1"
    >
      <Languages aria-hidden className="mx-1 size-4 text-muted-foreground" />
      {SUPPORTED_LOCALES.map((locale) => (
        <button
          key={locale}
          type="button"
          lang={locale}
          disabled={pending}
          aria-pressed={locale === current}
          onClick={() => startTransition(() => router.replace(pathname, { locale }))}
          className={cn(
            'rounded px-2 py-1 text-xs font-medium transition-colors',
            locale === current
              ? 'bg-primary text-primary-foreground'
              : 'text-muted-foreground hover:bg-muted',
          )}
        >
          {t(locale)}
        </button>
      ))}
    </div>
  );
}
