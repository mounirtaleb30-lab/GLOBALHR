'use client';

import type { ThemePreference } from '@ghr/contracts';
import { Monitor, Moon, Sun } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { applyTheme, currentTheme } from '@/lib/appearance';
import { cn } from '@/lib/utils';

const OPTIONS = [
  { value: 'LIGHT', icon: Sun },
  { value: 'DARK', icon: Moon },
  { value: 'SYSTEM', icon: Monitor },
] as const satisfies readonly { value: ThemePreference; icon: typeof Sun }[];

/**
 * Choix du thème : appliqué aussitôt (et retenu par cookie), puis enregistré dans le compte
 * de l'utilisateur quand il est connecté (`persist`).
 */
export function ThemeSwitcher({
  persist,
}: {
  persist?: (theme: ThemePreference) => Promise<unknown>;
}) {
  const t = useTranslations('appearance');
  const [theme, setTheme] = useState<ThemePreference>('SYSTEM');
  useEffect(() => setTheme(currentTheme()), []);
  return (
    <div
      role="radiogroup"
      aria-label={t('theme')}
      className="inline-flex items-center gap-0.5 rounded-lg border bg-card p-0.5"
    >
      {OPTIONS.map(({ value, icon: Icon }) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={theme === value}
          aria-label={t(`themes.${value}`)}
          title={t(`themes.${value}`)}
          onClick={() => {
            setTheme(value);
            applyTheme(value);
            persist?.(value).catch(() => toast.error(t('saveFailed')));
          }}
          className={cn(
            'flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground',
            theme === value && 'bg-muted text-foreground shadow-sm',
          )}
        >
          <Icon aria-hidden className="size-4" />
        </button>
      ))}
    </div>
  );
}
