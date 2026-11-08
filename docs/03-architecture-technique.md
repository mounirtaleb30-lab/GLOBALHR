# 03 — Architecture globale & architecture technique justifiée

> Statut : Proposition soumise à validation — v0.1

---

## 1. Style architectural retenu : **Monolithe modulaire**

| Option | Avantages | Inconvénients | Verdict |
|---|---|---|---|
| Microservices dès la V1 | Scalabilité indépendante, équipes autonomes | Complexité opérationnelle (réseau, transactions distribuées, observabilité), coût énorme pour une équipe de démarrage, contraire à « pas de complexité inutile » | ❌ |
| Monolithe classique | Simple | Couplage fort, dérive en « big ball of mud » | ❌ |
| **Monolithe modulaire (DDD)** + worker séparé | Un seul déploiement, transactions ACID locales, frontières de modules strictes (bounded contexts), extraction future d'un module en service possible | Discipline d'architecture requise (contrôlée par lint) | ✅ |

**Concrètement** :
- `apps/api` : API REST NestJS, un module Nest par bounded context.
- `apps/worker` : même code métier, processus séparé consommant les files (paie, imports, notifications, jobs planifiés). Scalable indépendamment.
- `apps/web` : Next.js (App Router).
- `packages/*` : moteurs purs (paie, expressions, workflow), schémas partagés.
- Les frontières entre modules sont **vérifiées automatiquement** (`eslint-plugin-boundaries` / `dependency-cruiser`) : un module n'importe jamais les fichiers internes d'un autre, uniquement son API publique (`index.ts`).

---

## 2. Choix du framework backend : **NestJS** (plutôt qu'Express seul)

| Critère | Express.js | NestJS | Poids |
|---|---|---|---|
| Structure modulaire imposée | À construire soi-même | Natif (`@Module`, DI) | Élevé |
| Injection de dépendances / testabilité | Manuelle | Native, mocks faciles | Élevé |
| Guards / Interceptors / Pipes (sécurité transverse) | Middlewares ad hoc | Pipeline standardisé : `Guard` (auth, RBAC/ABAC), `Interceptor` (audit, tenant context), `Pipe` (validation Zod), `ExceptionFilter` | Très élevé |
| OpenAPI / Swagger | Manuel | `@nestjs/swagger` (+ génération depuis Zod) | Élevé |
| Jobs / files / planification | Libs externes | `@nestjs/bullmq`, `@nestjs/schedule` | Moyen |
| Recrutement / homogénéité d'une grande équipe | Variable selon les choix | Conventions fortes, largement connues | Élevé |
| Performance brute | Légèrement supérieure | Adapter Fastify possible si besoin | Faible |

**Décision (ADR-002)** : NestJS, avec l'adaptateur HTTP Express par défaut (compatibilité maximale de l'écosystème middleware de sécurité : helmet, rate-limit, cookie-parser). Bascule possible vers Fastify sans toucher au code métier.

**Validation** : on utilise **Zod** (et non class-validator) côté backend, avec des schémas partagés avec le frontend dans `packages/contracts`. Les schémas Zod sont la source unique pour la validation, les types TypeScript et la documentation OpenAPI. Les **règles métier** (ex. contrôle de solde) restent exclusivement côté serveur ; le frontend ne partage que la validation de **forme** (types, formats, longueurs).

---

## 3. Vue globale (C4 — niveau Contexte)

```mermaid
flowchart LR
  subgraph Users["Utilisateurs"]
    SA["SuperAdmin éditeur"]
    ADM["Admin client"]
    RH["RH / Paie / Formation / Recrutement"]
    MGR["Managers"]
    EMP["Collaborateurs"]
    AUD["Auditeurs"]
  end

  CAND["Candidats<br/>(page carrière)"]

  GHR(["GLOBAL HR PLATFORM"])

  subgraph Ext["Systèmes tiers (optionnels, V2+)"]
    IDP["Entra ID / LDAP / SSO"]
    ERP["ERP / Comptabilité"]
    BANK["Banques"]
    TIMECLK["Pointeuses"]
    JOBB["Job boards"]
    ESIGN["Signature électronique"]
    MAIL["Serveur SMTP / M365"]
  end

  Users --> GHR
  CAND --> GHR
  GHR <--> IDP
  GHR --> ERP
  GHR --> BANK
  TIMECLK --> GHR
  GHR <--> JOBB
  GHR <--> ESIGN
  GHR --> MAIL
```

## 4. Vue conteneurs (C4 — niveau 2) — déploiement local Docker

```mermaid
flowchart TB
  BROWSER["Navigateur"]

  subgraph DC["Docker Compose — réseau privé"]
    PROXY["Caddy<br/>reverse proxy + TLS local<br/>:443"]
    WEB["web — Next.js<br/>(SSR + UI)"]
    API["api — NestJS<br/>REST /api/v1"]
    WRK["worker — NestJS standalone<br/>BullMQ consumers + cron"]
    PG[("PostgreSQL 17+<br/>RLS activé")]
    RDS[("Redis<br/>files, rate-limit, cache")]
    S3[("MinIO<br/>stockage objet S3")]
    AV["ClamAV<br/>antivirus"]
    MP["Mailpit<br/>SMTP de dev"]
  end

  subgraph OBS["Profil 'observability' (optionnel)"]
    PROM["Prometheus"]
    GRAF["Grafana"]
    LOKI["Loki"]
  end

  BROWSER -->|HTTPS| PROXY
  PROXY -->|/| WEB
  PROXY -->|/api| API
  WEB -->|SSR fetch interne| API
  API --> PG
  API --> RDS
  API --> S3
  API --> AV
  WRK --> PG
  WRK --> RDS
  WRK --> S3
  WRK --> MP
  API -.metrics.-> PROM
  WRK -.metrics.-> PROM
  PROM --> GRAF
  LOKI --> GRAF
```

**Points clés** :
- **Même origine** (`https://hr.localhost` → `/` pour le web, `/api` pour l'API) : cookies `SameSite=Strict`, pas de CORS à ouvrir pour l'application elle-même.
- PostgreSQL peut être **le conteneur** ou **une instance installée localement** sur le poste/serveur (variable `DATABASE_URL`). Les deux modes seront documentés.
- Aucun service cloud requis. MinIO expose l'API S3 → bascule vers AWS S3 / Azure Blob / stockage on-premise sans changement de code.

---

## 5. Stack technique détaillée et justifications

### 5.1 Frontend

| Composant | Choix | Justification |
|---|---|---|
| Framework | **Next.js (App Router)**, React, TypeScript strict | Imposé ; SSR pour le premier rendu, layouts imbriqués par espace |
| Styles | Tailwind CSS + **shadcn/ui** (Radix) | Composants accessibles, code possédé (pas de dépendance boîte noire) |
| Icônes | Lucide | Imposé |
| Formulaires | React Hook Form + Zod (`@hookform/resolvers`) | Schémas partagés avec l'API |
| Données serveur | TanStack Query | Cache, invalidation, pagination serveur |
| Tables | TanStack Table (mode *manual* : tri/filtre/pagination côté serveur) | Volumétrie |
| Graphiques | Recharts | Simple, compatible shadcn (charts) |
| Organigramme / Workflow Builder | **React Flow (@xyflow/react)** | Graphe interactif, édition de nœuds |
| Glisser-déposer (Form Builder) | dnd-kit | Accessible, maintenu |
| i18n | **next-intl** | FR / EN / AR, gestion RTL |
| Dates | date-fns + date-fns-tz | Fuseaux horaires |
| Tests | Vitest + Testing Library, Playwright (E2E) | |

**Rendu des permissions côté UI** : le frontend reçoit au login un *capability set* (`GET /api/v1/me/capabilities`) pour **masquer** menus et boutons non autorisés. C'est du confort UX ; **l'autorisation réelle est toujours vérifiée par l'API et la base** (règle 15/16 du cahier des charges).

### 5.2 Backend

| Composant | Choix | Justification |
|---|---|---|
| Runtime | Node.js **LTS** (24.x) | Support long terme |
| Framework | NestJS | Cf. §2 |
| ORM | **Prisma** (driver adapter `pg`) | Imposé ; migrations versionnées ; SQL brut pour RLS, contraintes d'exclusion, partitionnement |
| Validation | Zod (+ `nestjs-zod` pour Swagger) | Source unique |
| Auth | JWT (`jose`, EdDSA/ES256, rotation de clés `kid`), refresh tokens opaques | |
| Hash | **Argon2id** (`@node-rs/argon2`) | Imposé, OWASP |
| MFA | `otplib` (TOTP RFC 6238) | |
| Autorisation | Policy engine maison (RBAC + ABAC) compilant les périmètres en clauses `where` Prisma | Doit filtrer les **listes paginées**, pas seulement les accès unitaires |
| Files / jobs | **BullMQ** + Redis | Reprise, retries, priorités, tableau de bord |
| Planification | BullMQ repeatable jobs (pas de cron en mémoire → pas de doublon en multi-instance) | |
| Logs | **pino** (`nestjs-pino`), JSON, redaction des champs sensibles | |
| Métriques / traces | `prom-client`, OpenTelemetry (optionnel) | |
| Fichiers | SDK S3 (MinIO), ClamAV (`clamscan` via TCP) | |
| Documents | Modèles DOCX (`docxtemplater`) → PDF (Gotenberg, conteneur optionnel) ; bulletins PDF via `pdfmake` | Pas de dépendance cloud |
| Excel | `exceljs` (import/export en streaming) | |
| Calcul décimal | **decimal.js** | **Jamais de `number` flottant pour les montants** |
| Expressions | `jsep` (parseur → AST) + interpréteur maison à liste blanche | Aucun `eval`, aucun `new Function` |
| Tests | Vitest, Supertest, **Testcontainers** (PostgreSQL réel) | |

### 5.3 Données & infrastructure

| Composant | Choix | Justification |
|---|---|---|
| SGBD | PostgreSQL 17+ | RLS, `btree_gist` (contraintes d'exclusion sur périodes), partitionnement, `pg_trgm` (recherche) |
| Extensions | `pgcrypto`, `btree_gist`, `pg_trgm`, `citext`, `unaccent` | |
| Cache / files | Redis 7 | |
| Stockage objet | MinIO | S3-compatible, local |
| Reverse proxy | Caddy | TLS automatique local, configuration simple |
| Conteneurs | Docker + Docker Compose (profils `core`, `observability`, `tools`) | |
| CI | GitHub Actions / GitLab CI (fichiers fournis pour les deux en phase 2 si souhaité) | |
| Monorepo | **pnpm workspaces + Turborepo** | Builds incrémentaux, partage de types |

---

## 6. Architecture interne d'un module backend (Clean Architecture)

```mermaid
flowchart TB
  subgraph Module["Module métier ex. leave/"]
    direction TB
    subgraph Interface["interface (HTTP)"]
      CTRL["Controller<br/>routes REST, DTO Zod"]
    end
    subgraph Application["application"]
      UC["Use cases / services applicatifs<br/>orchestration, transactions"]
      POL["Policies<br/>(autorisation métier)"]
      EVT["Event handlers"]
    end
    subgraph Domain["domain (pur TypeScript)"]
      ENT["Entités, value objects"]
      RULES["Règles métier<br/>(ex. calcul de durée, chevauchement)"]
      PORTS["Ports (interfaces repository)"]
    end
    subgraph Infra["infrastructure"]
      REPO["Repositories Prisma<br/>(implémentent les ports)"]
      ADP["Adaptateurs externes"]
    end
  end

  CTRL --> UC
  UC --> POL
  UC --> RULES
  UC --> PORTS
  REPO -.implémente.-> PORTS
  EVT --> UC
```

**Règles** :
- `domain/` n'importe ni NestJS, ni Prisma → testable unitairement en millisecondes.
- Les controllers ne contiennent aucune logique : validation → appel use case → mapping réponse.
- Les transactions sont ouvertes au niveau use case via un `UnitOfWork` qui positionne aussi le contexte tenant (cf. doc 04).

### 6.1 Pipeline d'une requête API

```mermaid
sequenceDiagram
  autonumber
  participant C as Client
  participant P as Caddy
  participant MW as Middlewares<br/>(helmet, requestId, rate-limit, cookie)
  participant AG as AuthGuard
  participant TG as TenantGuard
  participant PG_ as PermissionGuard (RBAC)
  participant VP as ZodValidationPipe
  participant UC as Use case
  participant POL as Policy (ABAC)
  participant DB as PostgreSQL (RLS)
  participant AI as AuditInterceptor

  C->>P: HTTPS + cookie access_token
  P->>MW: X-Request-Id
  MW->>AG: vérifie JWT (signature, exp, aud, sid non révoquée)
  AG->>TG: tenantId issu du JWT uniquement (jamais du body/URL)
  TG->>TG: tenant actif ? module activé ? licence valide ?
  TG->>PG_: permission "leave.request:approve" présente ?
  PG_->>VP: validation stricte (strip des champs inconnus)
  VP->>UC: DTO typé
  UC->>DB: BEGIN; SET LOCAL app.tenant_id, app.user_id
  UC->>POL: périmètre ABAC → clause where
  UC->>DB: requêtes filtrées (where + RLS)
  DB-->>UC: résultat
  UC->>DB: COMMIT
  UC-->>AI: résultat
  AI->>DB: écriture audit (avant/après, résultat)
  AI-->>C: 200 / 4xx normalisé (RFC 9457 Problem Details)
```

---

## 7. Communication inter-modules : événements de domaine + Outbox

- **Synchrone** (même transaction) : appel de l'API publique d'un autre module (ex. `OrganizationQueries.getPositionAt(date)`).
- **Asynchrone** : événements de domaine (`EmployeeHired`, `LeaveApproved`, `ContractEnded`…) écrits dans la table **`outbox_events`** *dans la même transaction* que la modification métier, puis publiés vers BullMQ par le worker → garantie *at-least-once*, handlers idempotents.

```mermaid
flowchart LR
  UC["Use case<br/>ApproveLeave"] -->|même transaction| T1[("leave_requests")]
  UC -->|même transaction| OB[("outbox_events")]
  RELAY["Outbox relay<br/>(worker)"] -->|poll / LISTEN-NOTIFY| OB
  RELAY --> Q["BullMQ"]
  Q --> H1["Notifications<br/>→ e-mail demandeur"]
  Q --> H2["Paie<br/>→ variable d'absence"]
  Q --> H3["Webhooks clients"]
  Q --> H4["Index de recherche"]
```

Ce même mécanisme alimente plus tard les webhooks publics et une éventuelle extraction de module en microservice.

---

## 8. Moteurs transverses

### 8.1 Moteur d'expressions sécurisé (`packages/expression-engine`)

Utilisé par : formules de paie, conditions de workflow, champs calculés et conditions d'affichage du Form Builder, règles d'éligibilité.

| Propriété | Mise en œuvre |
|---|---|
| Sécurité | Parsing en AST (`jsep`), interprétation par un visiteur à **liste blanche** d'opérateurs et de fonctions ; pas d'accès aux prototypes, pas d'`eval` |
| Déterminisme | Pas d'accès au temps système, au réseau, au hasard ; toutes les entrées sont passées dans le contexte |
| Précision | Arithmétique `decimal.js` |
| Limites | Profondeur d'AST, nombre d'opérations, durée max → protection DoS |
| Explicabilité | Mode *trace* : chaque nœud évalué produit une entrée (valeur, opérandes) |
| Typage | Vérification statique des variables référencées à la publication de la règle |

Exemple de formule de paie : `min(BRUT_IMPOSABLE, PLAFOND_CNSS) * TAUX_CNSS_SAL`.

### 8.2 Moteur de workflow (`packages/workflow-engine` + module `workflow`)

```mermaid
flowchart LR
  DEF["Définition<br/>(brouillon, éditée dans le Builder)"] -->|publier| V1["Version 1<br/>immuable"]
  DEF -->|publier| V2["Version 2<br/>immuable"]
  V1 --> I1["Instance A<br/>(démarrée sous V1,<br/>reste sous V1)"]
  V2 --> I2["Instance B"]
  I2 --> T["Tâches<br/>(assignées, SLA, relances)"]
  T --> APR["Décisions<br/>(approuvé / refusé / délégué)"]
```

- Le moteur pur (machine à états) est **indépendant de la base** et testable unitairement.
- Types de nœuds : `start`, `approval` (validateur = rôle, manager N+1/N+2, utilisateur, responsable d'unité, expression), `condition`, `parallel`/`join`, `notification`, `wait/timer`, `action` (liste blanche d'actions système), `end`.
- Résolution des validateurs **à l'exécution**, à date, avec gestion des **délégations** et de l'absence de validateur (escalade configurable).

### 8.3 Moteur de paie (`packages/payroll-engine`)

```mermaid
flowchart LR
  subgraph Inputs["Entrées (snapshot figé)"]
    CTX["Contexte collaborateur<br/>contrat, catégorie, ancienneté,<br/>personnes à charge, régime"]
    VAR["Variables de période<br/>absences, HS, primes"]
    RS["Jeu de règles versionné<br/>(pays, société, convention,<br/>valide à la date de période)"]
    CUM["Cumuls antérieurs<br/>(annuels, plafonds)"]
  end

  ENG["Payroll Engine (pur)<br/>1. résolution des rubriques applicables<br/>2. tri topologique des dépendances<br/>3. évaluation (decimal.js)<br/>4. trace d'explication"]

  subgraph Outputs["Sorties"]
    LINES["Lignes de bulletin<br/>base, taux, plafond, montant sal./pat."]
    TRACE["Trace d'explication<br/>formule + valeurs intermédiaires"]
    NEWCUM["Nouveaux cumuls"]
    ANOM["Anomalies / contrôles"]
  end

  Inputs --> ENG --> Outputs
```

- **Aucune règle de paie dans le code** : le package ne connaît que des concepts génériques (rubrique, assiette, taux, plafond, barème, formule, condition).
- Les **packs pays** (ex. `MA` — CNSS, AMO, IR, CIMR, frais professionnels) sont des **données de configuration** versionnées avec date d'entrée en vigueur, chargées par seed/import, marquées `validation_status = 'TO_VALIDATE'` tant qu'un expert paie du pays ne les a pas validés.
- Le calcul s'exécute dans le worker, par lots (ex. 200 collaborateurs/lot), idempotent par `(run_id, employment_id)` → reprise sur incident.
- Rétroactivité : recalcul des périodes passées avec les règles corrigées, le **delta** est injecté en lignes de rappel dans la période courante ; les périodes clôturées ne sont jamais modifiées.

### 8.4 Builder no-code : couche de métadonnées

```mermaid
flowchart TB
  ADMIN["Admin client"] --> BUI["Builder UI"]
  BUI --> MAPI["API métadonnées<br/>(validation Zod des définitions)"]
  MAPI --> META[("Tables de métadonnées<br/>custom_fields, custom_forms,<br/>custom_entities, custom_menus,<br/>report_definitions")]
  META --> RT["Runtime<br/>• génère dynamiquement les schémas Zod<br/>• rend les formulaires<br/>• valide les données saisies"]
  RT --> DATA[("Données<br/>colonnes custom_attributes JSONB<br/>custom_records")]
  META -.->|"JAMAIS"| DDL["⛔ DDL / SQL libre"]
```

- Le Builder **ne produit jamais de SQL** : il produit des **définitions** validées et interprétées par le runtime.
- Les seules opérations de schéma dérivées (index d'expression sur un champ personnalisé déclaré « indexé » ou « unique ») sont générées par un job système à partir d'un gabarit fixe, avec des noms générés et un quota par tenant.

### 8.5 Reporting : couche sémantique

- Les rapports s'expriment sur des **datasets déclarés** (ex. `employees_current`, `leave_requests`, `payroll_lines`) avec liste blanche de champs, jointures autorisées, agrégations et **classification de sensibilité** par champ.
- Le compilateur produit du SQL **paramétré** (`Prisma.sql`), exécuté dans une transaction en lecture seule avec contexte tenant (RLS) **et** périmètre ABAC de l'utilisateur injecté.
- Les champs sensibles (salaire, santé) ne sont disponibles que si l'utilisateur possède la permission de lecture de la classe de sensibilité correspondante.

---

## 9. Internationalisation

| Sujet | Décision |
|---|---|
| Langues UI | Fichiers de messages `next-intl` ; FR, EN, AR (RTL via `dir="rtl"` et utilitaires Tailwind logiques `ms-*`/`me-*`) |
| Libellés paramétrables (types de congé, rubriques, étapes…) | Colonne `labels JSONB` `{ "fr": "...", "en": "...", "ar": "..." }` — usage légitime de JSONB (donnée de configuration) |
| Dates/heures | `timestamptz` en UTC pour les instants ; `date` pour les dates métier (date d'effet, congé) ; fuseau rattaché à l'établissement et à l'utilisateur |
| Devises | ISO 4217 ; montants `NUMERIC(18,4)` + `currency_code` ; table `exchange_rates` datée pour la consolidation |
| Pays | ISO 3166-1 alpha-2 ; référentiel global (non tenant) |
| Calendriers | `holiday_calendars` par pays et par établissement, avec jours fériés à date (y compris fêtes religieuses à dates variables saisies annuellement) |

---

## 10. Observabilité & exploitation

| Signal | Outil | Contenu |
|---|---|---|
| Logs | pino → stdout (→ Loki en option) | JSON, `requestId`, `tenantId`, `userId`, durée ; **redaction** automatique (mots de passe, tokens, CIN, IBAN, salaires) |
| Métriques | Prometheus | latence par route, erreurs, profondeur des files, durée des jobs de paie, pool DB |
| Santé | `@nestjs/terminus` | `/health/live`, `/health/ready` (DB, Redis, S3) |
| Jobs | Bull Board (protégé, SuperAdmin) | état des files, retries |
| Sauvegardes | `pg_dump` planifié + chiffrement + rotation ; mirroring MinIO | scripts `infra/scripts/backup.*` et `restore.*` (Phase 2/8) |

---

## 11. Évolutivité

| Besoin futur | Préparation dès la V1 |
|---|---|
| Base dédiée par client | `TenantConnectionResolver` (cf. doc 04) |
| Scalabilité horizontale API | API sans état (sessions en base, rate-limit en Redis) |
| Extraction d'un module en service | Frontières de modules + événements Outbox |
| Read replica pour reporting | Connexion « reporting » distincte dans le resolver |
| Recherche plein texte avancée | `pg_trgm` en V1 ; interface `SearchIndex` pour OpenSearch plus tard |
| Cloud | S3, SMTP, secrets, Postgres managé : uniquement de la configuration |
