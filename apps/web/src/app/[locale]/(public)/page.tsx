import { ArrowRight, Info } from 'lucide-react';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { BlurFade, PulseDot } from '@/components/effects';
import { buttonVariants } from '@/components/ui/button';
import { SystemStatus } from '@/features/system-status/system-status';
import { Link } from '@/i18n/navigation';

export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('phase');
  const app = await getTranslations('app');

  return (
    <div className="space-y-12">
      {/* Bandeau d'accueil (ADR-073) : titre en dégradé animé, accès à l'espace SuperAdmin */}
      <section className="mx-auto max-w-3xl space-y-6 pt-10 text-center">
        <BlurFade>
          <span className="inline-flex items-center gap-2 rounded-full border bg-card/70 px-3 py-1 text-xs font-medium text-muted-foreground backdrop-blur">
            <PulseDot />
            {t('label')}
          </span>
        </BlurFade>
        <BlurFade delay={0.08}>
          <h1 className="text-5xl font-semibold leading-[1.05] tracking-tight sm:text-6xl">
            <span className="text-gradient-brand">{app('name')}</span>
          </h1>
        </BlurFade>
        <BlurFade delay={0.16}>
          <p className="text-lg text-muted-foreground">{app('tagline')}</p>
        </BlurFade>
        <BlurFade delay={0.24}>
          <Link href="/platform" className={buttonVariants({ size: 'lg' })}>
            {t('platformLink')}
            <ArrowRight aria-hidden className="rtl:rotate-180" />
          </Link>
        </BlurFade>
      </section>
      <BlurFade delay={0.3} inView>
        <SystemStatus />
      </BlurFade>
      <aside className="flex items-start gap-3 rounded-2xl border bg-card/80 p-4 text-sm backdrop-blur">
        <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-link" />
        <p className="text-muted-foreground">{t('next')}</p>
      </aside>
    </div>
  );
}
