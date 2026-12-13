// @ts-check
/**
 * Configuration ESLint (flat config) commune au monorepo.
 * Règles de sécurité projet : docs/07-strategie-securite.md §6 et docs/08-structure-projet.md §3.
 */
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.next/**',
      '**/.next-e2e/**',
      '**/.next-demo/**',
      '**/playwright-report/**',
      '**/test-results/**',
      '**/coverage/**',
      '**/next-env.d.ts',
      'packages/database/src/generated/**',
      'packages/database/prisma/migrations/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.node },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-restricted-syntax': [
        'error',
        {
          selector: 'MemberExpression[property.name=/^\\$(queryRawUnsafe|executeRawUnsafe)$/]',
          message:
            'SQL brut non paramétré interdit : utiliser $queryRaw`…` / Prisma.sql (docs/07 §6).',
        },
      ],
    },
  },
  {
    // Interface de l'assistant d'installation (ADR-081) : navigateur, aucun HTML injecté
    files: ['apps/installer/ui/**/*.js'],
    languageOptions: { globals: { ...globals.browser }, sourceType: 'module' },
    rules: {
      'no-restricted-properties': [
        'error',
        { property: 'innerHTML', message: 'Insertion en texte seulement (textContent) — ADR-081.' },
        { property: 'outerHTML', message: 'Insertion en texte seulement (textContent) — ADR-081.' },
      ],
    },
  },
  {
    // Frontend : environnement navigateur, pas de HTML brut injecté
    files: ['apps/web/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: 'dangerouslySetInnerHTML interdit (XSS) — docs/07 §6.',
        },
      ],
    },
  },
  {
    // NestJS : l'injection de dépendances repose sur les imports de classes à l'exécution
    files: ['apps/api/src/**/*.ts', 'apps/worker/src/**/*.ts', 'apps/*/test/**/*.ts'],
    rules: { '@typescript-eslint/consistent-type-imports': 'off' },
  },
);
