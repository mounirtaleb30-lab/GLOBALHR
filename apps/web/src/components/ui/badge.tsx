import { cva, type VariantProps } from 'class-variance-authority';
import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

/** Pastilles d'état (ADR-073) : forme « pill », fond doux, liseré ; `brand` : couleur du client */
const badgeVariants = cva(
  'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset transition-colors',
  {
    variants: {
      tone: {
        success: 'bg-success-soft text-success ring-success/25',
        warning: 'bg-warning-soft text-warning ring-warning/30',
        destructive: 'bg-destructive-soft text-destructive ring-destructive/25',
        neutral: 'bg-neutral-soft text-muted-foreground ring-border',
        brand:
          'bg-primary-soft text-link ring-[color-mix(in_oklab,var(--color-brand)_30%,transparent)]',
      },
    },
    defaultVariants: { tone: 'neutral' },
  },
);

export interface BadgeProps
  extends HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

export function Badge({ className, tone, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}
