'use client';

/**
 * Effets visuels (ADR-073), inspirés des motifs d'Eldora UI (MIT) et de Spectrum UI
 * (Apache-2.0), réécrits pour nos jetons : tout suit la couleur du client (--color-brand*).
 * Les animations respectent « réduire les animations » (MotionConfig + règle CSS globale).
 */
import {
  MotionConfig,
  animate,
  motion,
  useInView,
  useMotionValue,
  useReducedMotion,
} from 'motion/react';
import { useLocale } from 'next-intl';
import {
  type CSSProperties,
  type ComponentProps,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useRef,
} from 'react';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';

/** Configuration des animations : suit la préférence « réduire les animations » du système */
export function MotionProvider({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}

/** Apparition en fondu (flou → net, léger glissement vers le haut), éventuellement retardée */
export function BlurFade({
  children,
  delay = 0,
  y = 8,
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
  const hidden = { opacity: 0, y, filter: 'blur(6px)' };
  // Une fois affiché, plus aucun filtre : un ancêtre filtré capterait les éléments « fixed »
  const shown = { opacity: 1, y: 0, filter: 'blur(0px)', transitionEnd: { filter: 'none' } };
  return (
    <Component
      className={className}
      initial={hidden}
      {...(inView
        ? { whileInView: shown, viewport: { once: true, margin: '-40px' } }
        : { animate: shown })}
      transition={{ duration: 0.45, delay, ease: [0.21, 0.47, 0.32, 0.98] }}
    >
      {children}
    </Component>
  );
}

/** Nombre qui défile jusqu'à sa valeur (indicateurs) ; formaté selon la langue */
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
  const ref = useRef<HTMLSpanElement>(null);
  const seen = useInView(ref, { once: true });
  const reduced = useReducedMotion();
  const motionValue = useMotionValue(0);
  const format = (n: number) =>
    new Intl.NumberFormat(locale, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(n);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (reduced) {
      node.textContent = format(value);
      return;
    }
    if (!seen) return;
    const controls = animate(motionValue, value, {
      duration: 1.1,
      ease: [0.16, 1, 0.3, 1],
      onUpdate: (n) => {
        node.textContent = format(n);
      },
    });
    return () => controls.stop();
  }, [value, seen, reduced]);
  // Valeur finale pour les lecteurs d'écran ; les chiffres animés sont décoratifs
  return (
    <span className={cn('tabular-nums', className)}>
      <span ref={ref} aria-hidden>
        {format(0)}
      </span>
      <span className="sr-only">{format(value)}</span>
    </span>
  );
}
/** Faisceau lumineux qui parcourt la bordure d'un bloc (le parent doit être `relative`) */
export function BorderBeam({
  size = 160,
  duration = 9,
  delay = 0,
  width = 1.5,
  className,
}: {
  size?: number;
  duration?: number;
  delay?: number;
  width?: number;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      style={
        {
          '--beam-size': `${size}px`,
          '--beam-duration': `${duration}s`,
          borderWidth: `${width}px`,
        } as CSSProperties
      }
      className={cn(
        'pointer-events-none absolute inset-0 rounded-[inherit] border-solid border-transparent',
        '[mask-clip:padding-box,border-box] [mask-composite:intersect] [mask-image:linear-gradient(transparent,transparent),linear-gradient(#000,#000)]',
        className,
      )}
    >
      <span
        style={{ animationDelay: `-${delay}s` }}
        className="absolute aspect-square w-[var(--beam-size)] animate-border-beam bg-[linear-gradient(to_left,var(--color-brand),var(--color-brand-2),transparent)] [offset-anchor:90%_50%] [offset-path:rect(0_auto_auto_0_round_var(--beam-size))]"
      />
    </span>
  );
}

/** Carte éclairée par un halo qui suit le pointeur (cartes cliquables, indicateurs) */
export function SpotlightCard({ className, children, ...props }: ComponentProps<typeof Card>) {
  const ref = useRef<HTMLDivElement>(null);
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const node = ref.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    node.style.setProperty('--spot-x', `${e.clientX - rect.left}px`);
    node.style.setProperty('--spot-y', `${e.clientY - rect.top}px`);
  };
  return (
    <Card
      ref={ref}
      onPointerMove={move}
      className={cn(
        'group/spot overflow-hidden',
        'after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:opacity-0 after:transition-opacity after:duration-300 hover:after:opacity-100',
        'after:bg-[radial-gradient(22rem_circle_at_var(--spot-x,50%)_var(--spot-y,0%),color-mix(in_oklab,var(--color-brand)_14%,transparent),transparent_65%)]',
        className,
      )}
      {...props}
    >
      {children}
    </Card>
  );
}

/** Halos colorés flottants (arrière-plans des pages d'accueil, de connexion et carrière) */
export function Aurora({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={cn('pointer-events-none absolute inset-0 overflow-hidden', className)}
    >
      <div className="absolute -start-[10%] -top-[30%] h-[70%] w-[55%] animate-aurora rounded-full bg-[radial-gradient(closest-side,color-mix(in_oklab,var(--color-brand)_45%,transparent),transparent)] blur-3xl" />
      <div className="absolute -end-[12%] -top-[20%] h-[60%] w-[50%] animate-aurora rounded-full bg-[radial-gradient(closest-side,color-mix(in_oklab,var(--color-brand-2)_40%,transparent),transparent)] blur-3xl [animation-delay:-6s]" />
      <div className="absolute -bottom-[35%] start-[25%] h-[60%] w-[50%] animate-aurora rounded-full bg-[radial-gradient(closest-side,color-mix(in_oklab,var(--color-brand-3)_30%,transparent),transparent)] blur-3xl [animation-delay:-12s]" />
    </div>
  );
}

/** Pastille animée (annonce, statut « en direct ») */
export function PulseDot({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn('relative inline-flex size-2', className)}>
      <span className="absolute inline-flex size-full animate-pulse-ring rounded-full bg-[var(--color-brand)]" />
      <span className="relative inline-flex size-2 rounded-full bg-[var(--color-brand)]" />
    </span>
  );
}
