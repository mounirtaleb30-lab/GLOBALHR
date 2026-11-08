import { ArrowRight, Info } from 'lucide-react';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { SystemStatus } from '@/features/system-status/system-status';
import { Link } from '@/i18n/navigation';

export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('phase');

  return (
    <div className="space-y-8">
      <SystemStatus />
      <aside className="flex flex-wrap items-start justify-between gap-4 rounded-lg border bg-card p-4 text-sm">
        <div className="flex items-start gap-3">
          <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
          <div>
            <p className="font-medium">{t('label')}</p>
            <p className="text-muted-foreground">{t('next')}</p>
          </div>
        </div>
        <Link
          href="/platform"
          className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-2 font-medium text-primary-foreground hover:bg-primary/90"
        >
          {t('platformLink')}
          <ArrowRight aria-hidden className="size-4 rtl:rotate-180" />
        </Link>
      </aside>
    </div>
  );
}
