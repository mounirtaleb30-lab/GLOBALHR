# 08 — Structure de projet cible & standards de développement

> Statut : Proposition soumise à validation — v0.1

---

## 1. Monorepo (pnpm workspaces + Turborepo)

```text
global-hr-platform/
├── apps/
│   ├── api/                          # NestJS — API REST /api/v1
│   │   ├── src/
│   │   │   ├── main.ts
│   │   │   ├── app.module.ts
│   │   │   ├── config/               # Chargement + validation Zod de l'environnement
│   │   │   ├── core/                 # Transverse technique (aucune logique métier)
│   │   │   │   ├── auth/             # JwtStrategy, AuthGuard, cookies, CSRF
│   │   │   │   ├── authorization/    # PermissionGuard, ScopeCompiler, FieldFilter, décorateurs
│   │   │   │   ├── tenancy/          # TenantGuard, RequestContext (AsyncLocalStorage), TenantConnectionResolver
│   │   │   │   ├── database/         # PrismaService, extension tenant-scoped, UnitOfWork
│   │   │   │   ├── audit/            # AuditInterceptor, AuditWriter
│   │   │   │   ├── crypto/           # Chiffrement d'enveloppe, index aveugles, gestion des DEK
│   │   │   │   ├── errors/           # DomainError, ProblemDetails filter
│   │   │   │   ├── events/           # Outbox writer, bus d'événements
│   │   │   │   ├── files/            # Stockage S3, antivirus, URL présignées
│   │   │   │   ├── i18n/
│   │   │   │   ├── logging/          # pino, redaction
│   │   │   │   ├── pagination/
│   │   │   │   └── health/
│   │   │   ├── modules/              # Bounded contexts métier
│   │   │   │   ├── platform/         # SuperAdmin : clients, tenants, licences, modules
│   │   │   │   ├── iam/              # utilisateurs, sessions, MFA, rôles, permissions
│   │   │   │   ├── reference-data/   # pays, devises, calendriers
│   │   │   │   ├── organization/
│   │   │   │   ├── employee/         # dossier, emplois, affectations
│   │   │   │   ├── contract/
│   │   │   │   ├── movement/         # mouvements + départs
│   │   │   │   ├── document/
│   │   │   │   ├── leave/
│   │   │   │   ├── time/
│   │   │   │   ├── recruitment/
│   │   │   │   ├── training/
│   │   │   │   ├── skill/
│   │   │   │   ├── performance/
│   │   │   │   ├── talent/
│   │   │   │   ├── payroll/
│   │   │   │   ├── workflow/
│   │   │   │   ├── builder/          # champs, formulaires, menus, entités personnalisées
│   │   │   │   ├── reporting/
│   │   │   │   ├── notification/
│   │   │   │   ├── integration/      # imports/exports, webhooks, connecteurs
│   │   │   │   └── compliance/       # conservation, DSR, consentements
│   │   │   └── shared/               # Utilitaires sans dépendance métier
│   │   └── test/
│   │       ├── integration/          # Testcontainers PostgreSQL
│   │       ├── api/                  # Supertest
│   │       ├── security/             # isolation tenant, permissions, OWASP
│   │       └── fixtures/
│   │
│   ├── worker/                       # NestJS standalone : files BullMQ + tâches planifiées
│   │   └── src/
│   │       ├── main.ts
│   │       ├── processors/           # payroll.processor, import.processor, notification.processor…
│   │       └── schedulers/           # relances workflow, échéances contrats, acquisitions congés, purge
│   │
│   └── web/                          # Next.js (App Router)
│       ├── src/
│       │   ├── app/
│       │   │   ├── [locale]/
│       │   │   │   ├── (auth)/login/ …
│       │   │   │   ├── (platform)/superadmin/ …     # Espace SuperAdmin
│       │   │   │   ├── (tenant)/
│       │   │   │   │   ├── layout.tsx              # Sidebar, header, recherche globale
│       │   │   │   │   ├── dashboard/
│       │   │   │   │   ├── admin/                  # Espace administrateur client + Builder
│       │   │   │   │   ├── hr/                     # Espace RH (employés, contrats, paie…)
│       │   │   │   │   ├── manager/                # Portail manager
│       │   │   │   │   ├── me/                     # Portail collaborateur
│       │   │   │   │   └── tasks/                  # Centre de tâches
│       │   │   │   └── careers/[tenant]/           # Page carrière publique
│       │   ├── components/
│       │   │   ├── ui/               # shadcn/ui (générés, possédés)
│       │   │   ├── layout/           # AppShell, Sidebar, Header, CommandPalette
│       │   │   ├── data-table/       # TanStack Table générique (pagination serveur, vues sauvegardées)
│       │   │   ├── forms/            # Champs RHF + rendu dynamique Form Builder
│       │   │   └── charts/
│       │   ├── features/             # Un dossier par module : api hooks, composants, schémas
│       │   │   ├── employees/
│       │   │   ├── leave/
│       │   │   └── …
│       │   ├── lib/                  # client API (fetch + CSRF), query client, auth, i18n
│       │   └── messages/             # fr.json, en.json, ar.json
│       └── tests/e2e/                # Playwright
│
├── packages/
│   ├── contracts/                    # Schémas Zod partagés (DTO), types, codes d'erreur, permissions
│   ├── expression-engine/            # Parseur AST + interpréteur sécurisé + trace (pur TS)
│   ├── payroll-engine/               # Moteur de paie pur, sans I/O, 100 % testé
│   ├── workflow-engine/              # Machine à états de workflow, pure
│   ├── database/                     # Schéma Prisma, migrations, seeds, scripts SQL (RLS)
│   │   ├── prisma/
│   │   │   ├── schema/               # Schéma multi-fichiers par domaine
│   │   │   └── migrations/
│   │   ├── sql/                      # Politiques RLS, fonctions, triggers (appliqués via migrations)
│   │   └── seeds/                    # Référentiels + données de démonstration + packs pays
│   ├── ui-tokens/                    # Design tokens (couleurs, typo, espacements)
│   ├── eslint-config/
│   └── tsconfig/
│
├── infra/
│   ├── docker/                       # Dockerfiles api, worker, web (multi-stage, non-root)
│   ├── compose/                      # docker-compose.yml + override dev + profils
│   ├── caddy/                        # Caddyfile
│   ├── postgres/                     # init (rôles, extensions), postgresql.conf
│   ├── observability/                # prometheus, grafana, loki
│   └── scripts/                      # install, backup, restore, rotate-keys, migrate-all (sh + ps1)
│
├── docs/
│   ├── 01..10-*.md                   # Livrables de conception (ce dossier)
│   ├── adr/                          # Architecture Decision Records
│   ├── api/                          # OpenAPI exporté
│   ├── user-guide/
│   └── developer-guide/
│
├── .github/workflows/                # CI : lint, typecheck, tests, sécurité, build images
├── .env.example
├── package.json
├── pnpm-workspace.yaml
├── turbo.json
└── README.md
```

## 2. Structure interne d'un module backend

```text
modules/leave/
├── index.ts                          # API publique du module (seuls exports autorisés)
├── leave.module.ts
├── permissions.ts                    # Déclaration des permissions du module
├── domain/
│   ├── leave-request.entity.ts
│   ├── leave-duration.calculator.ts  # Règle pure : jours ouvrés, demi-journées, fériés
│   ├── balance-ledger.ts
│   ├── leave.errors.ts
│   └── ports/
│       └── leave-request.repository.ts
├── application/
│   ├── commands/
│   │   ├── submit-leave-request.use-case.ts
│   │   └── cancel-leave-request.use-case.ts
│   ├── queries/
│   │   └── list-leave-requests.query.ts
│   ├── policies/
│   │   └── leave-request.policy.ts
│   └── event-handlers/
│       └── on-workflow-completed.handler.ts
├── infrastructure/
│   ├── prisma-leave-request.repository.ts
│   └── mappers/
├── interface/
│   ├── http/
│   │   ├── leave-requests.controller.ts
│   │   └── dto/                      # ré-exporte les schémas de packages/contracts
│   └── jobs/
│       └── accrual.job.ts
└── __tests__/
    ├── leave-duration.calculator.spec.ts
    └── submit-leave-request.use-case.spec.ts
```

## 3. Règles de dépendance (vérifiées en CI)

```mermaid
flowchart LR
  WEB["apps/web"] --> CONTRACTS["packages/contracts"]
  API["apps/api"] --> CONTRACTS
  API --> PE["payroll-engine"]
  API --> WE["workflow-engine"]
  API --> EE["expression-engine"]
  API --> DBP["packages/database"]
  WRK["apps/worker"] --> API_MODS["apps/api/modules (via index.ts)"]
  PE --> EE
  WE --> EE
  WEB -.->|"INTERDIT"| API
  PE -.->|"INTERDIT"| DBP
  WE -.->|"INTERDIT"| DBP
```

| Règle | Outil |
|---|---|
| `domain/` n'importe ni `@nestjs/*`, ni `@prisma/*` | dependency-cruiser |
| Un module n'importe un autre module que via son `index.ts` | eslint-plugin-boundaries |
| Pas de dépendance circulaire | dependency-cruiser (`no-circular`) |
| Les moteurs (`*-engine`) n'ont aucune dépendance I/O | dependency-cruiser |
| Le frontend n'importe jamais le code backend | boundaries |
| `$queryRawUnsafe`, `$executeRawUnsafe`, `eval`, `new Function` interdits | ESLint `no-restricted-syntax` |
| Taille de fichier | Avertissement > 300 lignes, erreur > 500 (hors fichiers générés) |

## 4. Standards de développement

| Domaine | Standard |
|---|---|
| Langage | TypeScript `strict`, `noUncheckedIndexedAccess`, pas de `any` (lint error) |
| Style | Prettier + ESLint, imports ordonnés |
| Nommage | Fichiers `kebab-case`, classes `PascalCase`, cas d'usage `verbe-nom.use-case.ts` |
| Commits | Conventional Commits (`feat(leave): …`), changelog généré |
| Branches | Trunk-based : `main` protégée, branches courtes, PR avec 1 revue minimum (2 pour `core/` sécurité et paie) |
| Définition de « terminé » | Code + tests (unitaires + intégration + permissions) + doc API (OpenAPI) + migration réversible ou documentée + i18n FR/EN/AR + audit des actions + revue |
| API | REST, ressources au pluriel, `kebab-case` dans les URL, `camelCase` dans le JSON, dates ISO 8601, montants en chaîne décimale (`"12500.0000"`) + `currency` |
| Erreurs | Codes stables (`LEAVE_INSUFFICIENT_BALANCE`) traduits côté web |
| Migrations | Une migration par changement logique, nommée, jamais modifiée après fusion ; stratégie *expand / contract* pour les changements cassants |
| ADR | Toute décision structurante → ADR (`docs/adr/NNN-titre.md`) |
| Fonctionnalités incomplètes | Masquées par *feature flag* ; jamais de bouton sans action ; tout simulateur explicitement étiqueté |

## 5. Conventions de l'API REST

| Élément | Convention | Exemple |
|---|---|---|
| Base | `/api/v1` | |
| Liste | `GET /resources?page[cursor]=…&limit=25&sort=-hireDate&filter[status]=active` | `GET /api/v1/employees` |
| Détail | `GET /resources/{id}` | |
| Création | `POST /resources` + en-tête `Idempotency-Key` pour les créations sensibles | |
| Modification | `PATCH /resources/{id}` + `If-Match: <version>` (verrouillage optimiste) | |
| Action métier | `POST /resources/{id}/<verbe>` | `POST /leave-requests/{id}/cancel` |
| Historique à date | `?asOf=2025-12-31` | `GET /org-units/tree?asOf=2024-01-01` |
| Réponse liste | `{ data: [...], page: { nextCursor, limit, total? } }` | |
| Erreur | `application/problem+json` | `{ type, title, status, code, detail, requestId, errors[] }` |
| Documentation | OpenAPI 3.1 générée depuis Zod, servie sur `/api/docs` (désactivable en prod) | |

### 5.1 Ressources principales (extrait de la spécification à produire en Phase 2)

| Domaine | Endpoints |
|---|---|
| Auth | `POST /auth/login`, `/auth/mfa/verify`, `/auth/refresh`, `/auth/logout`, `/auth/logout-all`, `GET /me`, `GET /me/capabilities`, `GET /me/sessions` |
| Plateforme | `/platform/clients`, `/platform/tenants`, `/platform/tenants/{id}/suspend`, `/platform/licenses`, `/platform/modules`, `/platform/audit-logs` |
| IAM | `/users`, `/users/{id}/roles`, `/roles`, `/permissions`, `/delegations`, `/security-policy` |
| Organisation | `/companies`, `/establishments`, `/org-units`, `/org-units/tree?asOf=`, `/positions`, `/jobs`, `/grades`, `/cost-centers`, `/org-chart?asOf=` |
| Collaborateurs | `/employees`, `/employees/{id}/personal-info`, `/employees/{id}/employments`, `/employments/{id}/assignments`, `/employments/{id}/compensations`, `/employees/{id}/documents`, `/employees/{id}/timeline` |
| Contrats & mouvements | `/contracts`, `/contracts/{id}/renew`, `/contracts/{id}/amendments`, `/movements`, `/terminations` |
| Congés | `/leave-types`, `/leave-requests`, `/leave-requests/preview`, `/leave-balances`, `/holiday-calendars` |
| Workflow | `/workflow-definitions`, `/workflow-definitions/{id}/versions`, `/tasks`, `/tasks/{id}/approve`, `/tasks/{id}/reject` |
| Recrutement | `/recruitment-requests`, `/job-offers`, `/candidates`, `/applications`, `/applications/{id}/move`, `/interviews`, `/applications/{id}/hire` |
| Formation | `/training-catalog`, `/training-sessions`, `/training-requests`, `/training-plans` |
| Performance & talents | `/evaluation-campaigns`, `/evaluations`, `/objectives`, `/skills`, `/talent-reviews`, `/succession-plans` |
| Paie | `/payroll/components`, `/payroll/rule-sets`, `/payroll/periods`, `/payroll/runs`, `/payroll/runs/{id}/validate`, `/payroll/runs/{id}/close`, `/payroll/results/{id}/explain`, `/payslips/{id}` |
| Builder | `/builder/custom-fields`, `/builder/forms`, `/builder/menus`, `/builder/entities`, `/builder/entities/{code}/records` |
| Reporting | `/reports/datasets`, `/reports`, `/reports/{id}/run`, `/reports/{id}/export`, `/dashboards` |
| Transverse | `/search?q=`, `/notifications`, `/files`, `/imports`, `/exports` |
