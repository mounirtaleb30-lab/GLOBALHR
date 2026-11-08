import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@': resolve(import.meta.dirname, 'src') },
  },
  // Les tests unitaires ne compilent pas de CSS : configuration PostCSS vide, pour ne pas
  // charger Tailwind (et son binaire natif) à chaque exécution de tests
  css: { postcss: {} },
  test: {
    environment: 'jsdom',
    // Recherche des tests limitée à src/ : ne jamais parcourir .next/ (serveur `next dev`
    // éventuellement actif, fichiers verrouillés ou en cours d'écriture) ni les builds E2E
    dir: 'src',
    include: ['**/*.test.{ts,tsx}'],
    exclude: ['**/node_modules/**', '**/.next/**', '**/.next-e2e/**'],
  },
});
