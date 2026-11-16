import { z } from 'zod';

/**
 * Identité visuelle des clients et thème de l'interface (ADR-061).
 *
 * La couleur principale d'un client sert d'accent (boutons, élément actif, liens). Les
 * variantes sont DÉRIVÉES ici (code partagé navigateur / serveur) pour rester lisibles :
 * - texte posé sur l'accent : blanc ou presque noir, celui qui contraste le plus ; pour les
 *   tons moyens où aucun n'atteint 4,5:1, le fond est assombri juste assez (texte blanc) ;
 * - accent utilisé comme texte (liens, élément actif) : assombri sur fond clair, éclairci sur
 *   fond sombre, jusqu'à 4,5:1 (WCAG 2.1 AA).
 */
export const THEME_PREFERENCES = ['SYSTEM', 'LIGHT', 'DARK'] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];
export const themePreferenceSchema = z.strictObject({ theme: z.enum(THEME_PREFERENCES) });

/** Cookie lu au rendu serveur pour appliquer le thème sans flash */
export const THEME_COOKIE = 'ghr_theme';

export const BRANDING_LIMITS = {
  /** Fichier envoyé (avant ré-encodage) */
  logoInputMaxBytes: 2 * 1024 * 1024,
  /** Côté le plus long du logo stocké (pixels) */
  logoMaxSide: 512,
} as const;

export const hexColorSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^#[0-9a-f]{6}$/, { message: 'Couleur au format #rrggbb' });

export const updateBrandingSchema = z.strictObject({
  /** null : couleur de la plateforme */
  primaryColor: hexColorSchema.nullable(),
});

export const brandingSchema = z.object({
  primaryColor: z.string().nullable(),
  /** Version du logo (null : aucun) ; l'image est servie à part */
  logoVersion: z.string().nullable(),
});
export type Branding = z.infer<typeof brandingSchema>;

// ---------------------------------------------------------------------------
// Couleurs (sRGB, luminance relative WCAG 2.1)
// ---------------------------------------------------------------------------
type Rgb = [number, number, number];

export function parseHex(hex: string): Rgb {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!m) throw new Error(`Invalid color: ${hex}`);
  return [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)];
}

const toHex = (rgb: Rgb) =>
  `#${rgb
    .map((c) =>
      Math.round(Math.min(255, Math.max(0, c)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;

export function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const [l1, l2] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x) as [
    number,
    number,
  ];
  return (l1 + 0.05) / (l2 + 0.05);
}

/** Mélange linéaire (sRGB) vers une autre couleur : t = 0 → couleur, t = 1 → cible */
function mix(hex: string, target: string, t: number): string {
  const a = parseHex(hex);
  const b = parseHex(target);
  return toHex([0, 1, 2].map((i) => a[i]! + (b[i]! - a[i]!) * t) as Rgb);
}

/** Variante la plus proche de la couleur qui atteint `ratio` contre `background` */
export function readableOn(hex: string, background: string, ratio = 4.5): string {
  if (contrastRatio(hex, background) >= ratio) return hex;
  const target = relativeLuminance(background) > 0.5 ? '#000000' : '#ffffff';
  for (let step = 1; step <= 20; step++) {
    const candidate = mix(hex, target, step / 20);
    if (contrastRatio(candidate, background) >= ratio) return candidate;
  }
  return target;
}

/** Texte posé sur la couleur : blanc ou presque noir, le plus contrasté */
export function foregroundOn(hex: string): string {
  return contrastRatio(hex, '#ffffff') >= contrastRatio(hex, '#111827') ? '#ffffff' : '#111827';
}

export interface BrandPalette {
  /** Fond des boutons et de l'élément actif */
  primary: string;
  primaryForeground: string;
  /** Accent utilisé comme texte, lisible sur fond clair / sombre */
  primaryTextLight: string;
  primaryTextDark: string;
  /** Fond teinté (élément actif du menu), clair / sombre */
  primarySoftLight: string;
  primarySoftDark: string;
}

/**
 * Surfaces les plus défavorables au texte en accent (jetons de globals.css) : fond de page en
 * clair (plus sombre que les cartes), cartes en sombre (plus claires que le fond de page)
 */
export const THEME_SURFACES = { light: '#f6f7f9', dark: '#111827' } as const;

export function brandPalette(hex: string): BrandPalette {
  const brand = hex.toLowerCase();
  // Fond des boutons : la couleur telle quelle si un texte blanc ou presque noir y atteint
  // 4,5:1 ; sinon (tons moyens) elle est assombrie juste assez pour un texte blanc
  const foreground = foregroundOn(brand);
  const primary = contrastRatio(brand, foreground) >= 4.5 ? brand : readableOn(brand, '#ffffff');
  return {
    primary,
    primaryForeground: primary === brand ? foreground : '#ffffff',
    primaryTextLight: readableOn(primary, THEME_SURFACES.light),
    primaryTextDark: readableOn(primary, THEME_SURFACES.dark),
    primarySoftLight: mix(primary, '#ffffff', 0.9),
    primarySoftDark: mix(primary, THEME_SURFACES.dark, 0.8),
  };
}
