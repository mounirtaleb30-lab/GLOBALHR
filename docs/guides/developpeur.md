# Guide développeur

> Public : développeurs qui contribuent au code de GLOBAL HR PLATFORM.
> Prérequis : installation locale effectuée ([installation-locale.md](installation-locale.md)).
> Référence d'architecture : [docs/03](../03-architecture-technique.md), [docs/04](../04-architecture-multi-tenant.md), [docs/08](../08-structure-projet.md).

---

## 1. Organisation du monorepo

| Chemin | Rôle |
|---|---|
| `apps/api` | API NestJS 12 (ESM). `src/core/` = transverse technique (garde d'accès, capacités RBAC/ABAC, sécurité, audit), `src/modules/` = modules métier : `platform` (SuperAdmin), `iam` (authentification et administration des utilisateurs clients), `organization`, `invitations` |
| `apps/worker` | Processus NestJS séparé : relais Outbox (puis files de traitements lourds) |
| `apps/web` | Next.js 16 (App Router), Tailwind 4, composants style shadcn, next-intl. `features/platform` (console éditeur, `/platform`), `features/tenant` (application client, `/login`, `/activation`, `/app`), `features/auth` (étapes MFA partagées), `features/shared` |
| `packages/contracts` | Schémas Zod partagés front/back (forme des données), codes d'erreur — **aucune dépendance serveur** |
| `packages/database` | Schéma Prisma multi-fichiers, migrations SQL, seeds, `runInTenantContext`, utilitaires de test |
| `packages/server-kit` | Utilitaires Node partagés (chargement de `.env`, configuration validée, logs masqués) |
| `infra/` | Scripts d'exploitation, Docker, PostgreSQL, Caddy |

## 2. Règles non négociables

### 2.1 Accès aux données tenant

```ts
// ✅ Dans un service de l'API : toujours via TenantDatabase (contexte issu du jeton)
const companies = await this.db.run((tx) => tx.company.findMany({ take: 25 }));

// ❌ Jamais : client Prisma brut sur une table tenant → 0 ligne (RLS), et refus en revue
this.prisma.client.company.findMany();
```

- Le `tenantId` provient **uniquement** du `RequestContext`, alimenté par le garde d'authentification (Phase 4). Ne jamais le lire dans le corps, l'URL ou un en-tête.
- Sans contexte tenant, `TenantDatabase.run()` lève `MissingTenantContextError` et la RLS renvoie zéro ligne : l'échec est fermé.
- Dans le worker, un abonné à un événement ouvre son propre `runInTenantContext(prisma, { tenantId: event.tenantId }, …)`.

### 2.2 Nouvelle table tenant : checklist

1. Modèle Prisma avec `tenantId`, `@@unique([tenantId, id])`, colonnes `created_at/updated_at/created_by/updated_by`.
2. **Relations composites** vers les autres tables tenant : `@relation(fields: [tenantId, xId], references: [tenantId, id], onDelete: Restrict, map: "fk_…")`.
3. `pnpm db:migrate:dev --create-only --name <nom>` puis, dans le `migration.sql` généré :
   - ajouter les contraintes non exprimables en Prisma (`CHECK`, `EXCLUDE` anti-chevauchement des périodes, triggers) ;
   - **terminer par `SELECT public.ghr_apply_security();`**, qui active et force la RLS, crée la politique `tenant_isolation` et applique les privilèges.
4. `pnpm db:migrate`, puis `pnpm test:integration` : les méta-tests **ISO-01** (RLS forcée partout) et **ISO-02** (FK composites) échouent si une étape manque.
5. Ne jamais modifier une migration déjà fusionnée : en créer une nouvelle.

### 2.3 Règle d'accès obligatoire sur chaque route

Le garde global `AccessGuard` **refuse toute route qui ne déclare pas sa règle d'accès** :

```ts
@Get('health/live') @Public()                        // sans authentification
@Get('platform/clients') @PlatformAccess()            // tout compte éditeur (SUPERADMIN, SUPPORT)
@Post('platform/clients') @PlatformAccess('SUPERADMIN') // écriture réservée
```

Les méthodes non sûres exigent aussi l'en-tête `X-CSRF-Token` (lié à la session). Côté web, `api()` (`apps/web/src/lib/api-client.ts`) l'ajoute et renouvelle la session une seule fois pour toutes les requêtes concurrentes.

Le module `platform` n'accède à la base que via `PlatformPrismaService` (rôle `ghr_platform`). Sur `public.users`, toujours utiliser `select` : la colonne `password_hash` n'est pas lisible par ce rôle.

### 2.3 bis Routes des utilisateurs clients : permission (RBAC) + périmètre (ABAC)

```ts
@Get() @TenantAccess('organization.company:read')   // la permission est contrôlée par le garde
list() {
  // … le PÉRIMÈTRE est appliqué par le service, sur les données :
  const scopes = currentTenantActor().capabilities.scopesFor('organization.company:read');
  const filter = companyFilter(scopes);              // all | some (pays, sociétés) | none
}
@Get('me') @TenantAccess()                           // tout utilisateur authentifié du tenant
```

- Le garde vérifie la session **et le statut du tenant** à chaque requête, puis renseigne `RequestContext` (`tenantId`, `userId`, `sessionId`, capacités). Les données passent par `TenantDatabase.run()` : la RLS du tenant s'applique toujours.
- **Nouvelle permission** : l'ajouter au catalogue `packages/contracts/src/iam/permissions.ts` (avec `scoped: true` seulement si un filtre de périmètre est réellement appliqué), l'attribuer aux rôles système concernés (`SYSTEM_ROLE_PERMISSIONS`), contrôler la route, puis `pnpm db:seed` (synchronisation du catalogue et des rôles système de tous les tenants). Une permission n'existe que si une route la contrôle.
- Toute action d'administration sur un compte passe par les gardes métier de `modules/iam/shared/actor.ts` : `assertNotSelf` (séparation des tâches), `assertCanDelegate` / `assertOutranks` (anti-escalade), `assertAdminsRemain` (dernier administrateur).
- Après une modification de rôle ou d'attribution : `CapabilityService.invalidateTenant(tenantId)`.
- Écrire dans le journal du tenant avec `recordUserAudit(tx, tenantId, …)` dans la transaction de l'opération.

### 2.4 Validation des entrées (anti mass-assignment)

```ts
const createCompanySchema = z.strictObject({ code: z.string().min(2).max(30), legalName: z.string().max(200) });

@Post()
create(@Body({ schema: createCompanySchema }) body: z.infer<typeof createCompanySchema>) { … }
```

- Le pipe global `StandardSchemaValidationPipe` (natif NestJS 12) valide chaque paramètre déclaré avec `{ schema }`.
- Les DTO d'entrée utilisent **`z.strictObject`** : un champ inconnu (`tenantId`, `createdBy`, `status`…) est **refusé**.
- Les schémas partagés avec le web vont dans `packages/contracts`. Les **règles métier** (soldes, éligibilités…) restent côté serveur.

### 2.5 Erreurs

- Les erreurs attendues héritent de `DomainError` (`apps/api/src/core/errors/domain-error.ts`) avec un code stable de `ErrorCode` (`packages/contracts`).
- Toute erreur est convertie par `ProblemDetailsFilter` au format `application/problem+json` (RFC 9457), avec un `requestId`. Les erreurs inattendues donnent un 500 générique ; la cause n'apparaît que dans les logs.
- Une ressource hors périmètre renvoie `ResourceNotFoundError` (404) et non 403, pour ne pas révéler son existence.

### 2.6 Interdits (contrôlés par ESLint / dependency-cruiser)

| Interdit | Alternative |
|---|---|
| `$queryRawUnsafe`, `$executeRawUnsafe` | `$queryRaw\`…${param}\`` / `Prisma.sql` |
| `eval`, `new Function` | Moteur d'expressions sécurisé (Phase 5) |
| `any` | Types explicites, `unknown` + validation |
| `dangerouslySetInnerHTML` | Rendu React standard |
| Import du code serveur depuis `apps/web` | `@ghr/contracts` |
| Import entre applications | Package partagé dans `packages/` |
| Import interne d'un autre module métier | Son `index.ts` (API publique du module) |

## 3. Tests

| Type | Emplacement | Commande | Base |
|---|---|---|---|
| Unitaires | `src/**/*.test.ts(x)` | `pnpm test` | Aucune |
| Intégration / API | `test/**/*.integration.test.ts` | `pnpm test:integration` | `ghr_test` (migrations appliquées automatiquement) |

- `packages/database` réinitialise entièrement `ghr_test` (schémas supprimés, migrations, seeds) avant ses tests.
- Les tests de l'API construisent l'application avec `createApp(config, { extraModules })`, donc exactement la même chaîne de middlewares qu'en production.
- Les décorateurs NestJS sont compilés par SWC dans Vitest (`unplugin-swc`).
- Une fonctionnalité n'est terminée qu'avec ses tests unitaires, d'intégration et de permissions (doc [10](../10-strategie-tests.md)).
- Aides de test côté API (`apps/api/test/tenant-helpers.ts`) : `tenantWithAdmin()` provisionne un tenant par l'API SuperAdmin et connecte son administrateur (MFA comprise), `inviteAndActivate()`, `createRole()`, `assign()`. Toute nouvelle route tenant doit être ajoutée au balayage d'isolation de `tenant-iam.integration.test.ts` (ISO-05).
- E2E (`pnpm test:e2e`, Chromium, ports 4400/3400, base `ghr_test`) : `next dev` utilise le dossier `.next-e2e` et `tsconfig.dist.json`, sans toucher à votre `pnpm dev`.

## 4. Journalisation

- Logs JSON (pino) avec `requestId`, puis `tenantId` et `userId` dès la Phase 4.
- Les secrets et données sensibles sont **masqués automatiquement** (`packages/server-kit/src/logger.ts`, liste `REDACTED_PATHS`). Toute nouvelle donnée sensible (C3) doit y être ajoutée.
- Les logs techniques ne remplacent pas le **journal d'audit** (`audit_logs`, append-only), qui arrive avec les premières actions métier.

## 5. Conventions de version

| Composant | Version | Remarque |
|---|---|---|
| Node.js | 24 LTS (cible) | Développement validé aussi sous Node 26 |
| TypeScript | 6.0 | TypeScript 7 (natif) pas encore supporté par typescript-eslint et @nestjs/swagger |
| NestJS | 12 (ESM) | Imports avec extension `.js` |
| Prisma | 7.10 | Prisma 8 en RC non retenu ; client ESM généré dans `packages/database/src/generated` |
| Next.js | 16 | Middleware renommé `proxy.ts` |
| Zod | 4 | Standard Schema natif ; JSON Schema/OpenAPI via `z.toJSONSchema` |
