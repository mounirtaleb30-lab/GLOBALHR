import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

// Variables du .env racine du monorepo (sans écraser l'environnement existant)
const rootEnv = resolve(import.meta.dirname, '../../.env');
if (existsSync(rootEnv)) {
  for (const [key, value] of Object.entries(parseEnv(readFileSync(rootEnv, 'utf8')))) {
    process.env[key] ??= value;
  }
}

const apiInternalUrl = process.env['API_INTERNAL_URL'] ?? 'http://localhost:4000';

// La Content-Security-Policy (stricte, à nonce par requête) est posée par src/proxy.ts
const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Dossier de build distinct possible (ex. tests E2E en parallèle d'un `pnpm dev`)
  distDir: process.env['NEXT_DIST_DIR'] ?? '.next',
  // … avec sa propre configuration TypeScript (Next y inscrit les types de ce dossier)
  typescript: {
    tsconfigPath: process.env['NEXT_DIST_DIR'] ? 'tsconfig.dist.json' : 'tsconfig.json',
  },
  poweredByHeader: false,
  output: 'standalone',
  outputFileTracingRoot: resolve(import.meta.dirname, '../..'),
  // Même origine : le navigateur appelle /api/*, relayé vers l'API (pas de CORS à ouvrir)
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiInternalUrl}/api/:path*` }];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=(), payment=()',
          },
        ],
      },
    ];
  },
};

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');
export default withNextIntl(nextConfig);
