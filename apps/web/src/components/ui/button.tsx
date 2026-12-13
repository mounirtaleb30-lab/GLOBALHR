import { cva, type VariantProps } from 'class-variance-authority';
import type { ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

/**
 * Boutons (ADR-073) : le bouton principal porte le dégradé de la couleur du client, un halo
 * et un reflet qui balaie le bouton au survol ; les autres restent sobres (verre, contour).
 * Exporté pour donner l'apparence d'un bouton à un lien de navigation.
 */
export const buttonVariants = cva(
  'relative inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-medium transition-all duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default: [
          'isolate overflow-hidden bg-gradient-brand text-primary-foreground shadow-[var(--shadow-glow)]',
          'ring-1 ring-inset ring-white/15 hover:brightness-110 hover:shadow-[0_10px_30px_-10px_var(--color-brand)]',
          // Reflet : bande claire qui traverse le bouton au survol
          'after:pointer-events-none after:absolute after:inset-0 after:-z-10 after:bg-[linear-gradient(110deg,transparent_30%,rgb(255_255_255/0.32)_50%,transparent_70%)] after:bg-[length:250%_100%] after:bg-[position:200%_0] after:transition-[background-position] after:duration-700 hover:after:bg-[position:-50%_0]',
        ],
        outline:
          'border border-input bg-card/70 text-foreground shadow-xs backdrop-blur-sm hover:border-[color-mix(in_oklab,var(--color-brand)_45%,var(--color-input))] hover:bg-primary-soft/60',
        ghost: 'text-foreground hover:bg-primary-soft/70 hover:text-link',
        destructive:
          'bg-destructive text-white shadow-sm ring-1 ring-inset ring-white/10 hover:brightness-110',
      },
      size: {
        default: 'h-9 px-4 pointer-coarse:h-11',
        sm: 'h-8 px-3 text-xs pointer-coarse:h-11 pointer-coarse:text-sm',
        lg: 'h-11 rounded-xl px-6 text-[0.95rem]',
        icon: 'size-9 pointer-coarse:size-11',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {}

export function Button({ className, variant, size, type = 'button', ...props }: ButtonProps) {
  return (
    <button type={type} className={cn(buttonVariants({ variant, size }), className)} {...props} />
  );
}
