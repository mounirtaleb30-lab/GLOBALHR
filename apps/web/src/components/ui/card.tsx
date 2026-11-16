import type { ComponentProps, HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

/**
 * Carte (ADR-073) : surface nette, bordure fine teintée, liseré lumineux en haut (couleur du
 * client) ; `interactive` ajoute l'élévation au survol (cartes cliquables).
 */
export function Card({
  className,
  interactive,
  ...props
}: ComponentProps<'div'> & { interactive?: boolean }) {
  return (
    <div
      className={cn(
        'relative rounded-2xl border bg-card text-card-foreground shadow-[var(--shadow-card)]',
        'before:pointer-events-none before:absolute before:inset-x-6 before:top-0 before:h-px before:bg-[linear-gradient(90deg,transparent,color-mix(in_oklab,var(--color-brand)_55%,transparent),transparent)] before:opacity-70',
        interactive &&
          'transition-[transform,box-shadow,border-color] duration-300 hover:-translate-y-0.5 hover:border-[color-mix(in_oklab,var(--color-brand)_40%,var(--color-border))] hover:shadow-[var(--shadow-raised)]',
        className,
      )}
      {...props}
    />
  );
}

export function CardHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('flex flex-wrap items-start justify-between gap-3 p-5 pb-3', className)}
      {...props}
    />
  );
}

export function CardTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h3
      className={cn(
        'text-[0.95rem] font-semibold leading-tight tracking-tight text-foreground',
        className,
      )}
      {...props}
    />
  );
}

export function CardContent({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('space-y-1 p-5 pt-0 text-sm text-muted-foreground', className)} {...props} />
  );
}
