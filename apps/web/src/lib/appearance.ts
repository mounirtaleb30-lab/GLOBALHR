'use client';

import { THEME_COOKIE, type ThemePreference, brandPalette } from '@ghr/contracts';
import { useEffect, useState } from 'react';

/**
 * Apparence de l'interface (ADR-061) : thème choisi par l'utilisateur et couleur de son client.
 * Le thème est porté par <html data-theme> (cookie relu au rendu serveur) ; la couleur du
 * client par des variables CSS --brand-* (palette contrôlée par brandPalette).
 */
const ATTRIBUTE: Record<ThemePreference, string> = {
  SYSTEM: 'system',
  LIGHT: 'light',
  DARK: 'dark',
};

/** Applique le thème tout de suite et le retient pour le prochain rendu serveur */
export function applyTheme(theme: ThemePreference): void {
  document.documentElement.dataset['theme'] = ATTRIBUTE[theme];
  document.cookie = `${THEME_COOKIE}=${theme}; path=/; max-age=31536000; samesite=lax`;
}

export function currentTheme(): ThemePreference {
  const value = document.documentElement.dataset['theme'];
  return value === 'light' ? 'LIGHT' : value === 'dark' ? 'DARK' : 'SYSTEM';
}

/** Aligne l'appareil sur la préférence enregistrée dans le compte (autre poste, autre navigateur) */
export function useThemeFromAccount(theme: ThemePreference | undefined): void {
  useEffect(() => {
    if (theme && theme !== currentTheme()) applyTheme(theme);
  }, [theme]);
}

const BRAND_VARS = [
  '--brand-primary',
  '--brand-primary-foreground',
  '--brand-text-light',
  '--brand-text-dark',
  '--brand-soft-light',
  '--brand-soft-dark',
] as const;

/** Couleur du client sur toute la page (null : couleurs de la plateforme) */
export function useBrandColor(primaryColor: string | null | undefined): void {
  useEffect(() => {
    const style = document.documentElement.style;
    if (!primaryColor) return;
    const p = brandPalette(primaryColor);
    const values = [
      p.primary,
      p.primaryForeground,
      p.primaryTextLight,
      p.primaryTextDark,
      p.primarySoftLight,
      p.primarySoftDark,
    ];
    BRAND_VARS.forEach((name, i) => style.setProperty(name, values[i]!));
    return () => BRAND_VARS.forEach((name) => style.removeProperty(name));
  }, [primaryColor]);
}

/** Thème effectivement affiché (« système » résolu), pour les composants à mode propre */
export function useColorMode(): 'light' | 'dark' {
  const [mode, setMode] = useState<'light' | 'dark'>('light');
  useEffect(() => {
    const root = document.documentElement;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const resolve = () => {
      const theme = root.dataset['theme'];
      setMode(theme === 'dark' || (theme !== 'light' && media.matches) ? 'dark' : 'light');
    };
    resolve();
    const observer = new MutationObserver(resolve);
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    media.addEventListener('change', resolve);
    return () => {
      observer.disconnect();
      media.removeEventListener('change', resolve);
    };
  }, []);
  return mode;
}
