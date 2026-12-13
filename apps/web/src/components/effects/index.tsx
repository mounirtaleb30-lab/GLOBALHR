'use client';

/**
 * Effets visuels (ADR-073, assagis par ADR-090) : tout suit la couleur du client (--color-brand*),
 * sans animation permanente ; les fondus d'apparition sont brefs et respectent « réduire les
 * animations » (MotionConfig + règle CSS globale).
 */
import { MotionConfig, motion } from 'motion/react';
import { useLocale } from 'next-intl';
import { type ComponentProps, type ReactNode } from 'react';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';

/** Configuration des animations : suit la préférence « réduire les animations » du système */
export function MotionProvider({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}

/** Apparition en fondu court (ADR-090 : 200 ms, sans flou), éventuellement légèrement retardée */
export function BlurFade({
  children,
  delay = 0,
  y = 4,
  inView = false,
  className,
  as = 'div',
}: {
  children: ReactNode;
  delay?: number;
  y?: number;
  /** Déclenche à l'entrée dans la fenêtre (sinon : au montage) */
  inView?: boolean;
  className?: string;
  as?: 'div' | 'li' | 'section';
}) {
  const Component = motion[as];
  const hidden = { opacity: 0, y };
  const shown = { opacity: 1, y: 0 };
  return (
    <Component
      className={className}
      initial={hidden}
      {...(inView
        ? { whileInView: shown, viewport: { once: true, margin: '-40px' } }
        : { animate: shown })}
      transition={{ duration: 0.2, delay: Math.min(delay, 0.15) / 2, ease: 'easeOut' }}
    >
      {children}
    </Component>
  );
}

/** Nombre formaté selon la langue (indicateurs) ; affiché d'emblée, sans défilement (ADR-090) */
export function NumberTicker({
  value,
  className,
  decimals = 0,
}: {
  value: number;
  className?: string;
  decimals?: number;
}) {
  const locale = useLocale();
  return (
    <span className={cn('tabular-nums', className)}>
      {new Intl.NumberFormat(locale, {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      }).format(value)}
    </span>
  );
}
/** Carte interactive : bordure teintée de la couleur du client au survol (ADR-090) */
export function SpotlightCard({ className, children, ...props }: ComponentProps<typeof Card>) {
  return (
    <Card
      className={cn(
        'transition-[border-color,box-shadow] duration-150 hover:border-[color-mix(in_oklab,var(--color-brand)_35%,var(--color-border))] hover:shadow-card',
        className,
      )}
      {...props}
    >
      {children}
    </Card>
  );
}

/** Lavis de la couleur du client en haut de page (pages publiques), fixe et discret (ADR-090) */
export function Aurora({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={cn(
        'pointer-events-none absolute inset-x-0 top-0 h-[28rem] bg-[radial-gradient(60%_100%_at_50%_0%,color-mix(in_oklab,var(--color-brand)_10%,transparent),transparent)]',
        className,
      )}
    />
  );
}

/** Pastille de statut (annonce, « en direct ») : fixe, sans pulsation (ADR-090) */
export function PulseDot({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn('relative inline-flex size-2', className)}>
      <span className="relative inline-flex size-2 rounded-full bg-[var(--color-brand)]" />
    </span>
  );
}
