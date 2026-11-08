# GLOBAL HR PLATFORM

Plateforme SIRH multi-tenant pour grandes entreprises et groupes internationaux : administration du personnel, organisation, temps, recrutement, formation, talents, paie et Builder no-code.

> **État : Phase 3 — espace SuperAdmin.** Conception dans [`docs/`](docs/README.md) ; rapports : [Phase 2](docs/11-rapport-phase-2.md), [Phase 3](docs/12-rapport-phase-3.md).

## Démarrage rapide

```powershell
pnpm install
$env:PGPASSWORD = '<mot de passe postgres>'; .\infra\scripts\db-setup.ps1; Remove-Item Env:PGPASSWORD
pnpm db:generate; pnpm db:migrate; pnpm db:seed
pnpm dev     # web : http://localhost:3000 — API : http://localhost:4000/api
```

**Mise à jour automatique de la base** : `pnpm dev` commence par `pnpm db:sync`, qui applique les migrations en attente puis synchronise les référentiels, le catalogue de permissions et les rôles système (sans les données de démonstration, qui écraseraient les réglages SuperAdmin). Le seed est sauté si rien n'a changé (empreinte dans `platform.catalog_sync_state`). Hors connexion à la base : `pnpm dev:no-sync`. Base distante (service managé) : voir les exemples de [`infra/scripts/db-setup.ps1`](infra/scripts/db-setup.ps1) et `.env.example`.

Guide complet : [docs/guides/installation-locale.md](docs/guides/installation-locale.md) — Contribuer : [docs/guides/developpeur.md](docs/guides/developpeur.md).

## Stack

| Couche         | Technologies                                                                                                                       |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Frontend       | Next.js 16, React 19, TypeScript, Tailwind CSS 4, composants style shadcn/ui, Lucide, TanStack Query, next-intl (FR / EN / AR-RTL) |
| Backend        | Node.js, NestJS 12 (monolithe modulaire), Zod 4, pino                                                                              |
| Données        | PostgreSQL 18, Prisma 7, Row Level Security forcée, migrations SQL versionnées                                                     |
| Outillage      | pnpm workspaces, Turborepo, Vitest, Supertest, ESLint, Prettier, dependency-cruiser                                                |
| Infrastructure | Scripts PowerShell / Bash, Docker Compose, Caddy, GitHub Actions                                                                   |

## Sécurité multi-tenant

Chaque client dispose d'un espace de données isolé, défendu sur quatre couches :

1. le tenant est lu dans le jeton signé uniquement ;
2. des gardes applicatifs contrôlent chaque accès ;
3. des clés étrangères composites `(tenant_id, id)` empêchent de lier les données de deux tenants ;
4. la **Row Level Security PostgreSQL est forcée** sur toutes les tables tenant.

Des tests automatiques bloquants vérifient cette isolation à chaque modification (voir [docs/04](docs/04-architecture-multi-tenant.md)).
