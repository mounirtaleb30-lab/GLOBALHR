'use client';

import { motion } from 'motion/react';
import { Tabs as TabsPrimitive } from 'radix-ui';
import { type ComponentProps, createContext, useContext, useId, useState } from 'react';
import { cn } from '@/lib/utils';

/** Onglet actif et identifiant du groupe : la pastille glisse d'un onglet à l'autre */
const TabsState = createContext<{ value: string | undefined; group: string }>({
  value: undefined,
  group: '',
});

/**
 * Onglets (ADR-073) : contrôle segmenté, pastille animée sous l'onglet actif. Même usage que
 * Radix (`defaultValue` ou `value` + `onValueChange`).
 */
export function Tabs({
  value,
  defaultValue,
  onValueChange,
  ...props
}: ComponentProps<typeof TabsPrimitive.Root>) {
  const [inner, setInner] = useState(defaultValue);
  const current = value ?? inner;
  const group = useId();
  return (
    <TabsState.Provider value={{ value: current, group }}>
      <TabsPrimitive.Root
        value={current}
        onValueChange={(v) => {
          setInner(v);
          onValueChange?.(v);
        }}
        {...props}
      />
    </TabsState.Provider>
  );
}

export function TabsList({ className, ...props }: ComponentProps<typeof TabsPrimitive.List>) {
  return (
    <TabsPrimitive.List
      className={cn(
        'inline-flex max-w-full gap-1 overflow-x-auto rounded-xl border bg-muted/70 p-1 backdrop-blur-sm',
        className,
      )}
      {...props}
    />
  );
}

export function TabsTrigger({
  className,
  children,
  value,
  ...props
}: ComponentProps<typeof TabsPrimitive.Trigger>) {
  const state = useContext(TabsState);
  const active = state.value === value;
  return (
    <TabsPrimitive.Trigger
      value={value}
      className={cn(
        'relative isolate whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground data-[state=active]:text-foreground',
        className,
      )}
      {...props}
    >
      {active && (
        <motion.span
          layoutId={`tab-${state.group}`}
          aria-hidden
          className="absolute inset-0 -z-10 rounded-lg bg-card shadow-sm ring-1 ring-[color-mix(in_oklab,var(--color-brand)_25%,var(--color-border))]"
          transition={{ type: 'spring', bounce: 0.18, duration: 0.45 }}
        />
      )}
      {children}
    </TabsPrimitive.Trigger>
  );
}

export const TabsContent = TabsPrimitive.Content;
