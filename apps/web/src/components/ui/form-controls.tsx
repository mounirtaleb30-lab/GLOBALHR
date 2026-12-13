import { Label as LabelPrimitive } from 'radix-ui';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/utils';

const control =
  'flex h-9 w-full rounded-lg border border-input bg-card px-3 py-1 text-sm pointer-coarse:h-11 pointer-coarse:text-base text-foreground shadow-xs transition-[color,box-shadow,border-color] placeholder:text-muted-foreground hover:border-[color-mix(in_oklab,var(--color-brand)_35%,var(--color-input))] focus-visible:border-[color-mix(in_oklab,var(--color-brand)_70%,var(--color-input))] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[color-mix(in_oklab,var(--color-brand)_18%,transparent)] disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20';

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return <input className={cn(control, className)} {...props} />;
}

export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return <textarea className={cn(control, 'h-auto min-h-20 py-2', className)} {...props} />;
}

/** Liste native (accessible, clavier, mobile) stylée */
export function Select({ className, ...props }: ComponentProps<'select'>) {
  return <select className={cn(control, 'pe-8', className)} {...props} />;
}

export function Label({ className, ...props }: ComponentProps<typeof LabelPrimitive.Root>) {
  return (
    <LabelPrimitive.Root className={cn('text-sm font-medium leading-none', className)} {...props} />
  );
}

/** Champ de formulaire : libellé, aide, message d'erreur reliés pour les lecteurs d'écran */
export function Field({
  id,
  label,
  hint,
  error,
  children,
  className,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string | undefined;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('space-y-1.5', className)}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && !error && (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
