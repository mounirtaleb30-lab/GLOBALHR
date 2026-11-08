/**
 * Règles d'architecture vérifiées en CI (docs/08-structure-projet.md §3).
 * Exécution : pnpm depcruise
 */
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'Aucune dépendance circulaire.',
      from: {},
      to: { circular: true },
    },
    {
      name: 'web-not-to-server',
      severity: 'error',
      comment: 'Le frontend ne dépend jamais du code serveur (seulement de @ghr/contracts).',
      from: { path: '^apps/web/' },
      to: { path: '^(apps/(api|worker)|packages/(database|server-kit))/' },
    },
    {
      name: 'apps-are-independent',
      severity: 'error',
      comment: 'Une application n’importe pas le code d’une autre application.',
      from: { path: '^apps/([^/]+)/' },
      to: { path: '^apps/', pathNot: '^apps/$1/' },
    },
    {
      name: 'contracts-are-pure',
      severity: 'error',
      comment: '@ghr/contracts est partagé avec le navigateur : aucune dépendance serveur.',
      from: { path: '^packages/contracts/' },
      to: { path: '^(apps|packages/(database|server-kit))/' },
    },
    {
      name: 'domain-is-framework-free',
      severity: 'error',
      comment: 'La couche domain/ des modules métier n’importe ni NestJS ni Prisma.',
      from: { path: '/modules/[^/]+/domain/' },
      to: { path: '(@nestjs|@prisma|packages/database)' },
    },
    {
      name: 'modules-public-api-only',
      severity: 'error',
      comment: 'Un module métier n’importe un autre module que via son index.ts.',
      from: { path: '^apps/api/src/modules/([^/]+)/' },
      to: {
        path: '^apps/api/src/modules/',
        pathNot: ['^apps/api/src/modules/$1/', '^apps/api/src/modules/[^/]+/index\\.ts$'],
      },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    // .next, .next-e2e… : sorties de build Next.js (NEXT_DIST_DIR)
    exclude: { path: '(node_modules|/dist/|\\.next[^/]*/|/generated/|/coverage/)' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.base.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'default', 'types'],
    },
  },
};
