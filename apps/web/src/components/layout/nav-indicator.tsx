'use client';

import { LayoutGroup, motion } from 'motion/react';
import { type ReactNode, useId } from 'react';
import { cn } from '@/lib/utils';

/** Lien du menu latéral (ADR-073) : l'élément actif porte la pastille animée */
export const navLinkClass = (active: boolean) =>
  cn(
    'group relative isolate flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
    active
      ? 'text-link [&_svg]:text-link'
      : 'text-muted-foreground hover:bg-muted/80 hover:text-foreground',
  );

/** Groupe d'animation propre à chaque menu (le menu mobile et le menu latéral coexistent) */
export function NavGroup({ children }: { children: ReactNode }) {
  return <LayoutGroup id={useId()}>{children}</LayoutGroup>;
}

/** Pastille de l'élément actif : glisse d'une entrée à l'autre lors de la navigation */
export function NavIndicator() {
  return (
    <motion.span
      layoutId="nav-active"
      aria-hidden
      transition={{ type: 'spring', bounce: 0.2, duration: 0.5 }}
      className={cn(
        'absolute inset-0 -z-10 rounded-lg bg-primary-soft ring-1 ring-inset ring-[color-mix(in_oklab,var(--color-brand)_22%,transparent)] shadow-[0_6px_18px_-12px_var(--color-brand)]',
        'before:absolute before:inset-y-2 before:start-0 before:w-[3px] before:rounded-full before:bg-[linear-gradient(180deg,var(--color-brand),var(--color-brand-2))]',
      )}
    />
  );
}
