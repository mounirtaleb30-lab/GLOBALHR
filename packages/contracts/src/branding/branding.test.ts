import { describe, expect, it } from 'vitest';
import {
  THEME_SURFACES,
  brandPalette,
  contrastRatio,
  foregroundOn,
  readableOn,
  updateBrandingSchema,
} from './index.js';

describe('Couleurs de la marque', () => {
  it('calcule le contraste WCAG (blanc / noir = 21:1, couleur / elle-même = 1:1)', () => {
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 5);
    expect(contrastRatio('#336699', '#336699')).toBeCloseTo(1, 5);
  });

  it('choisit le texte le plus lisible sur l’accent', () => {
    expect(foregroundOn('#1d4ed8')).toBe('#ffffff');
    expect(foregroundOn('#facc15')).toBe('#111827');
  });

  it('garantit 4,5:1 pour le texte sur l’accent et pour l’accent utilisé comme texte', () => {
    // Échantillon couvrant tout le cercle chromatique et toutes les clartés
    for (let r = 0; r <= 255; r += 51) {
      for (let g = 0; g <= 255; g += 51) {
        for (let b = 0; b <= 255; b += 51) {
          const hex = `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
          const p = brandPalette(hex);
          expect(contrastRatio(p.primary, p.primaryForeground), hex).toBeGreaterThanOrEqual(4.5);
          expect(
            contrastRatio(p.primaryTextLight, THEME_SURFACES.light),
            hex,
          ).toBeGreaterThanOrEqual(4.5);
          expect(contrastRatio(p.primaryTextDark, THEME_SURFACES.dark), hex).toBeGreaterThanOrEqual(
            4.5,
          );
        }
      }
    }
  });

  it('ne modifie pas une couleur déjà lisible', () => {
    expect(readableOn('#1d4ed8', '#ffffff')).toBe('#1d4ed8');
  });

  it('n’accepte que #rrggbb (normalisé en minuscules) ou null', () => {
    expect(updateBrandingSchema.parse({ primaryColor: ' #1D4ED8 ' })).toEqual({
      primaryColor: '#1d4ed8',
    });
    expect(updateBrandingSchema.parse({ primaryColor: null })).toEqual({ primaryColor: null });
    for (const bad of ['red', '#123', '#12345g', 'rgb(1,2,3)', 'url(x)']) {
      expect(updateBrandingSchema.safeParse({ primaryColor: bad }).success, bad).toBe(false);
    }
  });
});
