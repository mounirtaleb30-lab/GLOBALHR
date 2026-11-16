import { Globe, Languages, ShieldCheck, Users } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { type ReactNode, Suspense } from 'react';
import { BlurFade, BorderBeam } from '@/components/effects';
import { LocaleSwitcher } from './locale-switcher';
import { ThemeSwitcher } from './theme-switcher';

/**
 * Cadre des pages d'authentification (connexion, activation, réinitialisation), ADR-073 :
 * panneau en dégradé de la couleur d'accent (celle du client sur sa page de connexion) avec
 * quadrillage, halos et points clés en verre dépoli ; formulaire parcouru d'un faisceau.
 */
export async function AuthFrame({ children }: { children: ReactNode }) {
  const t = await getTranslations('app');
  const points = [
    { icon: Users, text: t('auth.point1') },
    { icon: ShieldCheck, text: t('auth.point2') },
    { icon: Languages, text: t('auth.point3') },
  ];
  return (
    <div className="flex min-h-screen">
      <aside className="relative hidden w-[42%] max-w-xl overflow-hidden bg-gradient-brand text-primary-foreground lg:flex lg:flex-col lg:justify-between lg:p-12">
        {/* Quadrillage clair estompé et halos animés */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,rgb(255_255_255/0.09)_1px,transparent_1px),linear-gradient(to_bottom,rgb(255_255_255/0.09)_1px,transparent_1px)] bg-[size:40px_40px] [mask-image:radial-gradient(ellipse_80%_70%_at_30%_20%,#000_35%,transparent_100%)]"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute -end-24 -top-24 size-96 animate-aurora rounded-full bg-white/20 blur-3xl"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute -bottom-32 -start-16 size-96 animate-aurora rounded-full bg-[color-mix(in_oklab,var(--color-brand-2)_70%,transparent)] blur-3xl [animation-delay:-8s]"
        />
        <div className="relative flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-xl bg-white/15 ring-1 ring-white/30 backdrop-blur-md">
            <Globe aria-hidden className="size-5" />
          </span>
          <span className="text-base font-semibold">{t('name')}</span>
        </div>
        <div className="relative space-y-8">
          <BlurFade>
            <p className="max-w-sm text-4xl font-semibold leading-[1.1] tracking-tight">
              {t('auth.headline')}
            </p>
          </BlurFade>
          <ul className="space-y-3">
            {points.map(({ icon: Icon, text }, i) => (
              <BlurFade key={text} as="li" delay={0.15 + i * 0.1}>
                <span className="flex items-start gap-3 rounded-xl bg-white/10 p-3 text-sm ring-1 ring-white/20 backdrop-blur-md">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-white/15">
                    <Icon aria-hidden className="size-4" />
                  </span>
                  <span className="pt-1">{text}</span>
                </span>
              </BlurFade>
            ))}
          </ul>
        </div>
        <p className="relative text-xs opacity-80">{t('auth.footer')}</p>
      </aside>
      <div className="relative flex min-w-0 flex-1 flex-col">
        <div aria-hidden className="pointer-events-none absolute inset-0 bg-dots" />
        <header className="relative flex items-center justify-between gap-3 px-4 py-4 sm:px-8">
          <div className="flex items-center gap-2 lg:invisible">
            <span className="flex size-8 items-center justify-center rounded-lg bg-gradient-brand text-primary-foreground shadow-[var(--shadow-glow)]">
              <Globe aria-hidden className="size-4" />
            </span>
            <span className="text-sm font-semibold">{t('name')}</span>
          </div>
          <div className="flex items-center gap-2">
            <ThemeSwitcher />
            <LocaleSwitcher />
          </div>
        </header>
        <main className="relative flex flex-1 items-center justify-center px-4 pb-16">
          <BlurFade y={12} className="relative w-full max-w-md rounded-2xl">
            <Suspense>{children}</Suspense>
            <BorderBeam size={180} duration={10} />
          </BlurFade>
        </main>
      </div>
    </div>
  );
}
