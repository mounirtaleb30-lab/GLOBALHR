# 06 — Modèle de données PostgreSQL (conceptuel, logique, relationnel)

> Statut : Proposition soumise à validation — v0.1
> Le schéma Prisma et les migrations versionnées seront produits en Phase 2 à partir de ce document.

---

## 1. Conventions

| Sujet | Règle |
|---|---|
| Nommage | `snake_case`, tables au pluriel, FK `<entité>_id`, index `ix_<table>_<cols>`, unique `uq_…`, FK `fk_…`, check `ck_…`, exclusion `ex_…` |
| Identifiants | **UUID v7** (ordonnés dans le temps → index B-tree efficaces), générés par l'application |
| Colonnes techniques | `created_at timestamptz NOT NULL DEFAULT now()`, `updated_at timestamptz NOT NULL`, `created_by uuid NULL`, `updated_by uuid NULL` (NULL = système), `version int NOT NULL DEFAULT 1` (verrouillage optimiste) |
| Tenant | `tenant_id uuid NOT NULL` sur **toute** donnée client + RLS + `UNIQUE (tenant_id, id)` |
| Codes métier | `code` unique par tenant (`UNIQUE (tenant_id, code)`), `citext` si insensible à la casse |
| Libellés traduits | `labels jsonb NOT NULL` validé : `{"fr": "...", "en": "...", "ar": "..."}` |
| Montants | `numeric(18,4)` + `currency_code char(3)` ; jamais `float` |
| Taux | `numeric(9,6)` |
| Instants | `timestamptz` (UTC) |
| Dates métier | `date` (dates d'effet, congés, naissance) |
| Énumérations | Types `enum` PostgreSQL pour les états **techniques stables** (statuts de workflow, de paie) ; tables de référence paramétrables pour les listes **métier** (types de contrat, motifs de départ, types de congé) |
| JSONB | Réservé à : libellés traduits, définitions de configuration (workflows, formulaires, rapports), attributs personnalisés, traces d'explication de paie, payloads d'audit/événements. **Jamais** pour des données métier structurées et requêtées |
| Suppression | Pas de soft delete généralisé (cf. §1.2) |

### 1.1 Trois mécanismes d'historisation, sans redondance

| Mécanisme | Usage | Exemple | Requête « à date » |
|---|---|---|---|
| **Date d'effet** (`valid_from date NOT NULL`, `valid_to date NULL`, borne haute exclusive, NULL = en cours) | Données métier qui changent dans le temps et dont on doit connaître la valeur à une date passée ou future | Affectation, rémunération, version d'unité organisationnelle, informations personnelles | `valid_from <= :d AND (valid_to IS NULL OR valid_to > :d)` |
| **Événement métier** (table `employee_movements`) | *Pourquoi* et *par quelle décision* une donnée a changé | Promotion du 01/03, motif, workflow, auteur | Chronologie du collaborateur |
| **Journal d'audit** (`audit_logs`) | *Qui* a modifié *quoi*, *quand*, valeurs avant/après — y compris corrections | Correction d'une faute de frappe dans l'adresse | Investigation / conformité |

Le chevauchement de périodes est **interdit par la base** :

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE employee_assignments ADD CONSTRAINT ex_assignment_no_overlap
  EXCLUDE USING gist (
    tenant_id WITH =,
    employment_id WITH =,
    daterange(valid_from, valid_to, '[)') WITH &&
  );
```

### 1.2 Politique de suppression

| Cas | Traitement |
|---|---|
| Données RH historisées (collaborateur, contrat, affectation) | **Jamais supprimées** : clôture par `valid_to` / statut ; anonymisation à l'échéance de conservation |
| Référentiels paramétrables (types de congé, rubriques…) | `is_active = false` (désactivation) car référencés par l'historique |
| Brouillons, pièces jointes rejetées, sessions expirées | Suppression physique |
| Candidats sans suite | Suppression / anonymisation à l'échéance du consentement |
| Tenant | Cycle de vie (doc 04 §7) puis purge |
| Audit | Jamais modifié ; purge par partition entière après la durée légale de conservation |

---

## 2. Modèle conceptuel de données (MCD) — vue d'ensemble

```mermaid
flowchart TB
  TEN["TENANT"] --- CLI["CLIENT (commercial)"]
  TEN --- LIC["LICENCE"]
  TEN --- CO["SOCIÉTÉ (entité légale)"]
  CTRY["PAYS (global)"] --- CO
  CO --- EST["ÉTABLISSEMENT"]
  CO --- OU["UNITÉ ORGANISATIONNELLE<br/>(direction, dpt, service, équipe)"]
  OU --- POS["POSTE"]
  JOB["EMPLOI / FONCTION"] --- POS
  CC["CENTRE DE COÛTS"] --- POS

  PER["COLLABORATEUR (personne)"] --- EMPL["EMPLOI (relation de travail<br/>avec une société)"]
  EMPL --- CON["CONTRAT / AVENANT"]
  EMPL --- ASG["AFFECTATION (à date)"]
  ASG --- POS
  ASG --- OU
  ASG --- MGR["MANAGER (= un autre EMPLOI)"]
  EMPL --- MOV["MOUVEMENT"]
  EMPL --- TERM["DÉPART"]
  PER --- DOC["DOCUMENT"]
  PER --- USR["UTILISATEUR"]

  EMPL --- LEAVE["DEMANDE D'ABSENCE"]
  EMPL --- BAL["SOLDE"]
  EMPL --- ATT["POINTAGE"]
  EMPL --- PAYR["RÉSULTAT DE PAIE"]
  PER --- SK["COMPÉTENCE ACQUISE"]
  PER --- EVAL["ÉVALUATION"]
  PER --- TRP["PARTICIPATION FORMATION"]

  CAND["CANDIDAT"] --- APP["CANDIDATURE"]
  APP --- OFFER["OFFRE D'EMPLOI"]
  OFFER --- REQ["DEMANDE DE RECRUTEMENT"]
  REQ --- POS
  APP -.conversion.-> PER

  WF["WORKFLOW (version)"] --- WFI["INSTANCE"]
  WFI -.porte sur.-> LEAVE
  WFI -.porte sur.-> REQ
  WFI -.porte sur.-> MOV
```

### 2.1 Décision structurante : **Collaborateur ≠ Emploi**

Pour un groupe multinational, une même personne peut :
- être réembauchée après un départ (nouvel emploi, même dossier personne) ;
- être **expatriée / détachée** (emploi dans la société d'accueil, emploi d'origine suspendu) ;
- avoir des **emplois simultanés** dans deux sociétés du groupe (temps partagé).

| Entité | Porte | Cardinalité |
|---|---|---|
| `employees` | L'identité de la personne dans le tenant : identifiant global groupe, état civil, coordonnées, documents, compétences | 1 par personne |
| `employments` | La relation de travail avec **une société** : matricule (unique par société), date d'entrée, date d'ancienneté, statut, date de sortie | 1..n par collaborateur |
| `employee_assignments` | L'affectation organisationnelle **à date** d'un emploi : poste, unité, établissement, manager, centre de coûts, temps de travail | n par emploi, sans chevauchement |
| `employee_contracts` | Le contrat (et ses avenants) d'un emploi | n par emploi |

Contrats, affectations, congés, paie se rattachent à l'**emploi** ; compétences, formations, évaluations, documents d'identité se rattachent à la **personne**.

### 2.2 Décision : **unités organisationnelles génériques**

`departments` n'est pas une table séparée : direction, département, service, équipe, filiale opérationnelle… sont des `organizational_units` typées (`org_unit_types` paramétrables par tenant, avec règles de parenté autorisées). Cela permet à chaque client d'avoir sa propre profondeur hiérarchique. Une **vue** `v_departments` est fournie pour la lisibilité du reporting.

### 2.3 Décision : **tenant ≠ client**

`platform.clients` = entité commerciale (facturation, contrat éditeur). `platform.tenants` = espace de données isolé. Un client peut posséder **plusieurs tenants** : production, *sandbox* de paramétrage, recette.

---

## 3. Modèle logique par domaine

### 3.1 Plateforme (schéma `platform`)

```mermaid
erDiagram
  CLIENTS ||--o{ TENANTS : possede
  TENANTS ||--o{ LICENSES : dispose
  LICENSES ||--o{ LICENSE_MODULES : inclut
  MODULES ||--o{ LICENSE_MODULES : "est licencié"
  TENANTS ||--o{ TENANT_MODULES : active
  MODULES ||--o{ TENANT_MODULES : "activé pour"
  TENANTS ||--o| TENANT_DATABASES : "route vers (option)"
  PLATFORM_USERS ||--o{ PLATFORM_AUDIT_LOGS : produit
  TENANTS ||--o{ SUPPORT_ACCESS_GRANTS : autorise

  CLIENTS {
    uuid id PK
    text name
    text legal_name
    char country_code
    text billing_email
    text status
  }
  TENANTS {
    uuid id PK
    uuid client_id FK
    citext slug UK
    text name
    text environment "PRODUCTION|SANDBOX|UAT"
    text status "PROVISIONING|ACTIVE|SUSPENDED|ARCHIVED"
    text db_strategy "SHARED|DEDICATED"
    text default_locale
    text default_timezone
    char default_currency
    text data_region
  }
  LICENSES {
    uuid id PK
    uuid tenant_id FK
    text plan
    date starts_on
    date ends_on
    int max_employees
    int max_users
    text status
  }
  MODULES {
    text code PK "core, org, employee, leave, payroll..."
    jsonb labels
    text_array depends_on
    bool is_core
  }
  TENANT_MODULES {
    uuid tenant_id PK, FK
    text module_code PK, FK
    bool enabled
    timestamptz enabled_at
  }
  TENANT_DATABASES {
    uuid tenant_id PK, FK
    bytea dsn_enc
    text status
  }
  SUPPORT_ACCESS_GRANTS {
    uuid id PK
    uuid tenant_id FK
    uuid platform_user_id FK
    text reason
    uuid approved_by
    timestamptz expires_at
  }
```

Autres tables plateforme : `platform_users`, `platform_sessions`, `platform_settings`, `app_versions`, `platform_audit_logs`, référentiels globaux `countries`, `currencies`, `languages`, `timezones`, `exchange_rates`.

### 3.2 Identité & accès

```mermaid
erDiagram
  USERS ||--o{ USER_SESSIONS : ouvre
  USER_SESSIONS ||--o{ REFRESH_TOKENS : "fait tourner"
  USERS ||--o{ LOGIN_ATTEMPTS : trace
  USERS ||--o| USER_MFA : configure
  USERS ||--o{ MFA_RECOVERY_CODES : possede
  USERS ||--o{ PASSWORD_HISTORY : historise
  USERS ||--o{ USER_ROLE_ASSIGNMENTS : recoit
  USERS |o--o| EMPLOYEES : "correspond à"
  TENANTS ||--o| SECURITY_POLICIES : definit

  USERS {
    uuid id PK
    uuid tenant_id FK
    citext email
    text password_hash "argon2id"
    text status "INVITED|ACTIVE|LOCKED|DISABLED"
    timestamptz locked_until
    int failed_attempts
    text locale
    text timezone
    timestamptz last_login_at
    timestamptz password_changed_at
  }
  USER_SESSIONS {
    uuid id PK
    uuid tenant_id FK
    uuid user_id FK
    inet ip
    text user_agent
    timestamptz created_at
    timestamptz last_seen_at
    timestamptz revoked_at
    text revoke_reason
  }
  REFRESH_TOKENS {
    uuid id PK
    uuid tenant_id FK
    uuid session_id FK
    bytea token_hash UK "SHA-256"
    uuid family_id
    uuid replaced_by
    timestamptz expires_at
    timestamptz used_at
  }
  USER_MFA {
    uuid user_id PK, FK
    uuid tenant_id FK
    bytea totp_secret_enc
    timestamptz enabled_at
  }
  SECURITY_POLICIES {
    uuid tenant_id PK, FK
    int password_min_length
    bool require_mfa_privileged
    bool require_mfa_all
    int lockout_threshold
    int lockout_minutes
    int session_idle_minutes
    int password_history_count
  }
```

Tables : `users`, `user_sessions`, `refresh_tokens`, `user_mfa`, `mfa_recovery_codes`, `password_history`, `login_attempts` (partitionnée par mois), `security_policies`, `roles`, `permissions` (globale, catalogue), `role_permissions`, `user_role_assignments`, `assignment_scopes`, `populations`, `delegations`, `api_clients` (V1.x).
Unicité : `UNIQUE (tenant_id, email)` — un même e-mail peut exister dans deux tenants (deux clients distincts). La connexion se fait sur `tenant_slug + email` (sous-domaine ou champ « organisation »).

### 3.3 Organisation

```mermaid
erDiagram
  COUNTRIES ||--o{ COMPANIES : "pays de"
  COMPANIES ||--o{ ESTABLISHMENTS : comprend
  COMPANIES ||--o{ ORGANIZATIONAL_UNITS : structure
  ORGANIZATIONAL_UNITS ||--|{ ORG_UNIT_VERSIONS : "versionnée par"
  ORG_UNIT_TYPES ||--o{ ORG_UNIT_VERSIONS : type
  ORGANIZATIONAL_UNITS ||--o{ ORG_UNIT_VERSIONS : "parent de (parent_id)"
  ORGANIZATIONAL_UNITS ||--o{ ORG_UNIT_CLOSURE : "ancêtre/descendant"
  COMPANIES ||--o{ COST_CENTERS : possede
  JOB_FAMILIES ||--o{ JOBS : regroupe
  JOBS ||--o{ POSITIONS : "instancié en"
  ORGANIZATIONAL_UNITS ||--o{ POSITION_VERSIONS : rattache
  POSITIONS ||--|{ POSITION_VERSIONS : versionne
  GRADES ||--o{ POSITION_VERSIONS : "grade cible"
  CLASSIFICATIONS ||--o{ GRADES : classe

  COMPANIES {
    uuid id PK
    uuid tenant_id FK
    text code
    text legal_name
    char country_code FK
    char currency_code
    text registration_number "RC / SIREN…"
    text tax_id "ICE / IF / TVA…"
    text social_security_number "n° affiliation CNSS…"
    text timezone
    date valid_from
    date valid_to
  }
  ESTABLISHMENTS {
    uuid id PK
    uuid tenant_id FK
    uuid company_id FK
    text code
    text name
    text city
    uuid holiday_calendar_id FK
    uuid work_calendar_id FK
  }
  ORGANIZATIONAL_UNITS {
    uuid id PK
    uuid tenant_id FK
    uuid company_id FK
    text code
  }
  ORG_UNIT_VERSIONS {
    uuid id PK
    uuid tenant_id FK
    uuid org_unit_id FK
    uuid parent_id FK
    uuid unit_type_id FK
    jsonb labels
    uuid head_position_id FK
    uuid cost_center_id FK
    date valid_from
    date valid_to
  }
  ORG_UNIT_CLOSURE {
    uuid tenant_id
    uuid ancestor_id
    uuid descendant_id
    int depth
  }
  POSITIONS {
    uuid id PK
    uuid tenant_id FK
    text code
    uuid job_id FK
    bool is_critical
  }
  POSITION_VERSIONS {
    uuid id PK
    uuid tenant_id FK
    uuid position_id FK
    uuid org_unit_id FK
    uuid establishment_id FK
    uuid grade_id FK
    uuid cost_center_id FK
    numeric fte_budgeted
    text status "OPEN|FILLED|FROZEN|CLOSED"
    date valid_from
    date valid_to
  }
```

- **Organisation à date** : CTE récursive sur `org_unit_versions` filtrées à la date demandée (index `(tenant_id, parent_id, valid_from)`).
- **`org_unit_closure`** : table de fermeture **de la structure courante**, recalculée transactionnellement à chaque changement de structure ; sert aux contrôles ABAC `ORG_UNIT_TREE` (requête en O(1) jointure au lieu d'une récursion à chaque appel).
- **Organigramme** : généré à partir de `org_unit_versions` + `position_versions` + `employee_assignments` courantes → mis à jour automatiquement par les affectations.

### 3.4 Collaborateur, emploi, affectations, contrats, mouvements, départs

```mermaid
erDiagram
  EMPLOYEES ||--|{ EMPLOYEE_PERSONAL_INFORMATION : "historisée"
  EMPLOYEES ||--o{ EMPLOYEE_ADDRESSES : habite
  EMPLOYEES ||--o{ EMPLOYEE_EMERGENCY_CONTACTS : contacte
  EMPLOYEES ||--o{ EMPLOYEE_DEPENDENTS : "a à charge"
  EMPLOYEES ||--o{ EMPLOYEE_IDENTITY_DOCUMENTS : identifie
  EMPLOYEES ||--o{ EMPLOYEE_BANK_ACCOUNTS : "est payé sur"
  EMPLOYEES ||--|{ EMPLOYMENTS : "travaille via"
  COMPANIES ||--o{ EMPLOYMENTS : emploie
  EMPLOYMENTS ||--|{ EMPLOYEE_ASSIGNMENTS : "affecté (à date)"
  EMPLOYMENTS ||--o{ EMPLOYEE_ASSIGNMENTS : "manage (manager_employment_id)"
  POSITIONS ||--o{ EMPLOYEE_ASSIGNMENTS : occupe
  EMPLOYMENTS ||--|{ EMPLOYEE_CONTRACTS : "lié par"
  CONTRACT_TYPES ||--o{ EMPLOYEE_CONTRACTS : type
  EMPLOYEE_CONTRACTS ||--o{ CONTRACT_AMENDMENTS : "modifié par"
  EMPLOYMENTS ||--o{ EMPLOYEE_COMPENSATIONS : "rémunéré (à date)"
  EMPLOYMENTS ||--o{ EMPLOYEE_MOVEMENTS : subit
  MOVEMENT_TYPES ||--o{ EMPLOYEE_MOVEMENTS : type
  EMPLOYMENTS ||--o| EMPLOYEE_TERMINATIONS : "se termine par"
  TERMINATION_REASONS ||--o{ EMPLOYEE_TERMINATIONS : motif
  EMPLOYEE_TERMINATIONS ||--o{ OFFBOARDING_TASKS : checklist
  EMPLOYEES ||--o{ EMPLOYEE_DOCUMENTS : possede

  EMPLOYEES {
    uuid id PK
    uuid tenant_id FK
    text global_employee_number UK "par tenant"
    uuid user_id FK
    uuid photo_file_id FK
    jsonb custom_attributes
    text status "ACTIVE|INACTIVE|ANONYMIZED"
  }
  EMPLOYEE_PERSONAL_INFORMATION {
    uuid id PK
    uuid tenant_id FK
    uuid employee_id FK
    text first_name
    text last_name
    text birth_last_name
    text preferred_name
    date birth_date "C2"
    text gender "C2, si requis légalement"
    char nationality_code
    text marital_status "C2"
    citext personal_email "C2"
    text personal_phone "C2"
    date valid_from
    date valid_to
  }
  EMPLOYEE_IDENTITY_DOCUMENTS {
    uuid id PK
    uuid tenant_id FK
    uuid employee_id FK
    text doc_type "CIN|PASSPORT|RESIDENCE_PERMIT|SSN"
    bytea number_enc "C3 chiffré"
    bytea number_bidx "index aveugle HMAC"
    char issuing_country
    date expires_on
  }
  EMPLOYMENTS {
    uuid id PK
    uuid tenant_id FK
    uuid employee_id FK
    uuid company_id FK
    text employee_number "matricule, unique par société"
    date hire_date
    date seniority_date
    date termination_date
    text status "PRE_HIRE|ACTIVE|SUSPENDED|TERMINATED"
    bool is_primary
  }
  EMPLOYEE_ASSIGNMENTS {
    uuid id PK
    uuid tenant_id FK
    uuid employment_id FK
    uuid position_id FK
    uuid org_unit_id FK
    uuid establishment_id FK
    uuid manager_employment_id FK
    uuid cost_center_id FK
    uuid job_id FK
    uuid grade_id FK
    uuid category_id FK
    numeric fte
    uuid work_schedule_id FK
    uuid movement_id FK
    date valid_from
    date valid_to
  }
  EMPLOYEE_CONTRACTS {
    uuid id PK
    uuid tenant_id FK
    uuid employment_id FK
    uuid contract_type_id FK
    text reference
    date start_date
    date end_date
    date probation_end_date
    text status "DRAFT|PENDING|ACTIVE|ENDED|CANCELLED"
    uuid renewed_from_id FK
    uuid document_id FK
    uuid workflow_instance_id FK
  }
  EMPLOYEE_COMPENSATIONS {
    uuid id PK
    uuid tenant_id FK
    uuid employment_id FK
    numeric base_amount "C3"
    char currency_code
    text frequency "MONTHLY|HOURLY|ANNUAL"
    uuid movement_id FK
    date valid_from
    date valid_to
  }
  EMPLOYEE_MOVEMENTS {
    uuid id PK
    uuid tenant_id FK
    uuid employment_id FK
    uuid movement_type_id FK
    date effective_date
    text reason
    text status "DRAFT|PENDING|APPROVED|APPLIED|REJECTED"
    jsonb change_set "avant/après proposé"
    uuid workflow_instance_id FK
  }
  EMPLOYEE_TERMINATIONS {
    uuid id PK
    uuid tenant_id FK
    uuid employment_id FK
    uuid reason_id FK
    date notice_date
    date last_working_day
    date termination_date
    bool rehire_eligible
    text status
  }
```

- `employee_movements.change_set` (JSONB) : proposition de changement en attente de validation (forme variable selon le type de mouvement). À l'application (`APPLIED`), le service crée les nouvelles lignes historisées (affectation, rémunération…) **en transaction** et les relie par `movement_id`.
- Désactivation des accès au départ : job quotidien `termination.apply` → `users.status = DISABLED` + révocation des sessions à `termination_date + 1`.

### 3.5 Congés, absences, temps

```mermaid
erDiagram
  LEAVE_TYPES ||--o{ LEAVE_POLICIES : "règles par population"
  LEAVE_POLICIES ||--o{ LEAVE_ACCRUAL_RULES : acquiert
  EMPLOYMENTS ||--o{ LEAVE_BALANCES : dispose
  LEAVE_TYPES ||--o{ LEAVE_BALANCES : "pour"
  LEAVE_BALANCES ||--o{ LEAVE_LEDGER_ENTRIES : "mouvementé par"
  EMPLOYMENTS ||--o{ LEAVE_REQUESTS : demande
  LEAVE_TYPES ||--o{ LEAVE_REQUESTS : type
  LEAVE_REQUESTS ||--o{ LEAVE_REQUEST_DAYS : detaille
  LEAVE_REQUESTS ||--o{ LEAVE_LEDGER_ENTRIES : "débite"
  HOLIDAY_CALENDARS ||--o{ HOLIDAYS : contient
  WORK_SCHEDULES ||--o{ WORK_SCHEDULE_DAYS : definit
  EMPLOYMENTS ||--o{ ATTENDANCE_RECORDS : pointe
  EMPLOYMENTS ||--o{ TIME_EXCEPTIONS : "retards, HS, absences injustifiées"

  LEAVE_TYPES {
    uuid id PK
    uuid tenant_id FK
    text code
    jsonb labels
    char country_code
    text unit "DAY|HALF_DAY|HOUR"
    bool requires_attachment
    bool is_paid
    text category "ANNUAL|SICK|EXCEPTIONAL|UNPAID|RECOVERY|AUTHORIZATION"
    uuid workflow_definition_id FK
    text payroll_component_code
  }
  LEAVE_BALANCES {
    uuid id PK
    uuid tenant_id FK
    uuid employment_id FK
    uuid leave_type_id FK
    date period_start
    date period_end
    numeric balance "dénormalisé, recalculable depuis le ledger"
  }
  LEAVE_LEDGER_ENTRIES {
    uuid id PK
    uuid tenant_id FK
    uuid balance_id FK
    text entry_type "ACCRUAL|CARRY_OVER|TAKEN|CANCELLED|ADJUSTMENT|EXPIRY"
    numeric quantity "signé"
    date effective_date
    uuid leave_request_id FK
    text comment
  }
  LEAVE_REQUESTS {
    uuid id PK
    uuid tenant_id FK
    uuid employment_id FK
    uuid leave_type_id FK
    date start_date
    text start_half "AM|PM"
    date end_date
    text end_half
    numeric quantity "calculée serveur"
    text status
    text reason
    uuid attachment_file_id FK
    uuid workflow_instance_id FK
  }
  ATTENDANCE_RECORDS {
    uuid id PK
    uuid tenant_id FK
    uuid employment_id FK
    timestamptz punched_at
    text direction "IN|OUT"
    text source "WEB|DEVICE|IMPORT"
    text device_ref
  }
```

- **Soldes en grand livre (ledger)** : un solde n'est jamais « écrasé » ; chaque acquisition, prise, report, ajustement est une écriture signée → traçabilité totale et recalcul possible. `leave_balances.balance` est une valeur dénormalisée mise à jour dans la même transaction.
- Durée de congé **calculée par le serveur** (calendrier de travail + jours fériés de l'établissement) ; le frontend affiche une prévisualisation via `POST /leave-requests/preview`, sans dupliquer la règle.
- `attendance_records` partitionnée par mois (volumétrie pointeuses).

### 3.6 Moteur de workflow

```mermaid
erDiagram
  WORKFLOW_DEFINITIONS ||--|{ WORKFLOW_VERSIONS : versionne
  WORKFLOW_VERSIONS ||--|{ WORKFLOW_STEPS : "matérialise"
  WORKFLOW_VERSIONS ||--o{ WORKFLOW_INSTANCES : "exécutée par"
  WORKFLOW_INSTANCES ||--o{ WORKFLOW_TASKS : genere
  WORKFLOW_STEPS ||--o{ WORKFLOW_TASKS : "pour l'étape"
  WORKFLOW_TASKS ||--o{ WORKFLOW_APPROVALS : "décidée par"
  WORKFLOW_INSTANCES ||--o{ WORKFLOW_EVENTS : historise

  WORKFLOW_DEFINITIONS {
    uuid id PK
    uuid tenant_id FK
    text code
    jsonb labels
    text subject_type "LEAVE_REQUEST|CONTRACT|MOVEMENT|..."
    uuid current_version_id FK
  }
  WORKFLOW_VERSIONS {
    uuid id PK
    uuid tenant_id FK
    uuid definition_id FK
    int version_number
    text status "DRAFT|PUBLISHED|RETIRED"
    jsonb graph "nœuds + transitions, schéma validé"
    timestamptz published_at
  }
  WORKFLOW_STEPS {
    uuid id PK
    uuid tenant_id FK
    uuid version_id FK
    text node_key
    text node_type
    jsonb labels
    int sla_hours
  }
  WORKFLOW_INSTANCES {
    uuid id PK
    uuid tenant_id FK
    uuid version_id FK
    text subject_type
    uuid subject_id
    uuid initiator_user_id FK
    text status "RUNNING|APPROVED|REJECTED|CANCELLED|ERROR"
    jsonb context_snapshot
  }
  WORKFLOW_TASKS {
    uuid id PK
    uuid tenant_id FK
    uuid instance_id FK
    uuid step_id FK
    uuid assignee_user_id FK
    uuid delegated_from_user_id FK
    text status "OPEN|DONE|CANCELLED|ESCALATED"
    timestamptz due_at
    int reminder_count
  }
  WORKFLOW_APPROVALS {
    uuid id PK
    uuid tenant_id FK
    uuid task_id FK
    uuid decided_by FK
    text decision "APPROVE|REJECT|RETURN"
    text comment
    timestamptz decided_at
  }
```

- `graph` en JSONB : configuration légitimement dynamique, **immuable une fois publiée** (trigger `ck_published_immutable`). `workflow_steps` est matérialisé à la publication pour indexer/rechercher les tâches et produire les statistiques de délais.
- Le **centre de tâches** = `workflow_tasks` ouvertes de l'utilisateur (+ délégations actives) — index `(tenant_id, assignee_user_id, status, due_at)`.

### 3.7 Recrutement (ATS)

```mermaid
erDiagram
  RECRUITMENT_PLANS ||--o{ RECRUITMENT_REQUESTS : planifie
  POSITIONS ||--o{ RECRUITMENT_REQUESTS : "à pourvoir"
  RECRUITMENT_REQUESTS ||--o{ JOB_OFFERS : publie
  PIPELINE_TEMPLATES ||--|{ PIPELINE_STAGES : "étapes"
  JOB_OFFERS }o--|| PIPELINE_TEMPLATES : utilise
  CANDIDATES ||--o{ APPLICATIONS : postule
  JOB_OFFERS ||--o{ APPLICATIONS : recoit
  APPLICATIONS }o--|| PIPELINE_STAGES : "étape courante"
  APPLICATIONS ||--o{ APPLICATION_STAGE_HISTORY : historise
  APPLICATIONS ||--o{ INTERVIEWS : planifie
  INTERVIEWS ||--o{ INTERVIEW_FEEDBACKS : evalue
  APPLICATIONS ||--o{ CANDIDATE_ASSESSMENTS : teste
  APPLICATIONS ||--o| JOB_PROPOSALS : propose
  CANDIDATES ||--o{ CANDIDATE_DOCUMENTS : joint
  CANDIDATES ||--o{ CANDIDATE_CONSENTS : consent
  APPLICATIONS |o--o| EMPLOYMENTS : "converti en"

  RECRUITMENT_REQUESTS {
    uuid id PK
    uuid tenant_id FK
    uuid position_id FK
    uuid requester_user_id FK
    text justification
    numeric budget_amount
    char currency_code
    date desired_start_date
    text status
    uuid workflow_instance_id FK
  }
  CANDIDATES {
    uuid id PK
    uuid tenant_id FK
    text first_name
    text last_name
    citext email
    text phone
    text source
    uuid employee_id FK "si candidat interne"
    date retention_until
  }
  APPLICATIONS {
    uuid id PK
    uuid tenant_id FK
    uuid candidate_id FK
    uuid job_offer_id FK
    uuid current_stage_id FK
    text status "ACTIVE|HIRED|REJECTED|WITHDRAWN"
    text rejection_reason
    numeric score
  }
  JOB_PROPOSALS {
    uuid id PK
    uuid tenant_id FK
    uuid application_id FK
    numeric salary_amount "C3"
    char currency_code
    date start_date
    text status
    uuid document_id FK
  }
```

### 3.8 Formation & compétences

```mermaid
erDiagram
  TRAINING_DOMAINS ||--o{ TRAINING_CATALOG : classe
  TRAINING_PROVIDERS ||--o{ TRAINING_CATALOG : dispense
  TRAINING_CATALOG ||--o{ TRAINING_SESSIONS : "planifiée en"
  TRAINERS ||--o{ TRAINING_SESSIONS : anime
  TRAINING_SESSIONS ||--o{ TRAINING_PARTICIPANTS : inscrit
  TRAINING_REQUESTS }o--o| TRAINING_CATALOG : "porte sur"
  TRAINING_REQUESTS }o--|| TRAINING_REASONS : motif
  TRAINING_REQUESTS ||--o| TRAINING_PARTICIPANTS : "aboutit à"
  TRAINING_PLANS ||--o{ TRAINING_PLAN_ITEMS : contient
  TRAINING_CATALOG ||--o{ TRAINING_SKILLS : developpe
  SKILLS ||--o{ TRAINING_SKILLS : "développée par"
  SKILL_CATEGORIES ||--o{ SKILLS : regroupe
  SKILLS ||--o{ EMPLOYEE_SKILLS : "acquise"
  EMPLOYEES ||--o{ EMPLOYEE_SKILLS : maitrise
  JOBS ||--o{ JOB_REQUIRED_SKILLS : requiert
  SKILLS ||--o{ JOB_REQUIRED_SKILLS : "requise"

  TRAINING_REQUESTS {
    uuid id PK
    uuid tenant_id FK
    uuid employee_id FK
    uuid requested_by_user_id FK
    text origin "EMPLOYEE|MANAGER|HR|DEV_PLAN|REGULATORY"
    uuid reason_id FK "motif paramétrable"
    text reason_details
    uuid catalog_id FK
    uuid objective_id FK
    uuid skill_id FK
    uuid org_need_id FK
    text status
    uuid workflow_instance_id FK
  }
  TRAINING_PARTICIPANTS {
    uuid id PK
    uuid tenant_id FK
    uuid session_id FK
    uuid employee_id FK
    text status "REGISTERED|ATTENDED|ABSENT|CANCELLED"
    numeric hours_attended
    numeric cost_amount
    uuid certificate_document_id FK
    uuid hot_eval_response_id FK
    uuid cold_eval_response_id FK
  }
  EMPLOYEE_SKILLS {
    uuid id PK
    uuid tenant_id FK
    uuid employee_id FK
    uuid skill_id FK
    int level
    text source "SELF|MANAGER|EVALUATION|TRAINING|CERTIFICATION"
    date assessed_on
    date valid_until
  }
```

### 3.9 Performance, carrière & talents

```mermaid
erDiagram
  EVALUATION_CAMPAIGNS ||--o{ CAMPAIGN_POPULATIONS : cible
  EVALUATION_CAMPAIGNS }o--|| CUSTOM_FORMS : "formulaire (version)"
  EVALUATION_CAMPAIGNS ||--o{ EVALUATIONS : genere
  EMPLOYEES ||--o{ EVALUATIONS : "évalué"
  EVALUATIONS ||--o{ EVALUATION_SECTIONS_RESPONSES : "réponses (auto/manager/RH)"
  EMPLOYEES ||--o{ OBJECTIVES : "porte"
  OBJECTIVES ||--o{ OBJECTIVES : "sous-objectifs (parent_id)"
  OBJECTIVES ||--o{ OBJECTIVE_KPIS : mesure
  EVALUATIONS ||--o{ DEVELOPMENT_PLANS : produit
  DEVELOPMENT_PLANS ||--o{ DEVELOPMENT_ACTIONS : contient
  DEVELOPMENT_ACTIONS |o--o| TRAINING_REQUESTS : "déclenche"
  EMPLOYEES ||--o{ TALENT_REVIEWS : "positionné (9-box)"
  POSITIONS ||--o{ SUCCESSION_PLANS : "succession de"
  SUCCESSION_PLANS ||--o{ SUCCESSION_CANDIDATES : liste
  EMPLOYEES ||--o{ CAREER_PLANS : projette

  OBJECTIVES {
    uuid id PK
    uuid tenant_id FK
    uuid employee_id FK
    uuid campaign_id FK
    uuid parent_id FK
    text title
    numeric weight "somme = 100 contrôlée"
    numeric achievement_rate
    text status
  }
  EVALUATIONS {
    uuid id PK
    uuid tenant_id FK
    uuid campaign_id FK
    uuid employee_id FK
    uuid evaluator_employment_id FK
    text status "NOT_STARTED|SELF|MANAGER|HR|SIGNED|CLOSED"
    numeric performance_score
    text potential_rating
    uuid workflow_instance_id FK
  }
  TALENT_REVIEWS {
    uuid id PK
    uuid tenant_id FK
    uuid employee_id FK
    date review_date
    int performance_axis "1..3"
    int potential_axis "1..3"
    bool high_potential
    text flight_risk
  }
  SUCCESSION_CANDIDATES {
    uuid id PK
    uuid tenant_id FK
    uuid succession_plan_id FK
    uuid employee_id FK
    text readiness "NOW|1_2Y|3_5Y"
    int rank
  }
```

### 3.10 Paie

```mermaid
erDiagram
  PAYROLL_RULE_SETS ||--|{ PAYROLL_RULE_SET_VERSIONS : versionne
  PAYROLL_RULE_SET_VERSIONS ||--|{ PAYROLL_RULES : contient
  PAYROLL_COMPONENTS ||--o{ PAYROLL_RULES : "calculée par"
  PAYROLL_RULE_SET_VERSIONS ||--o{ PAYROLL_CONSTANTS : "plafonds, taux"
  PAYROLL_RULE_SET_VERSIONS ||--o{ PAYROLL_SCALES : "barèmes"
  PAYROLL_SCALES ||--|{ PAYROLL_SCALE_BRACKETS : tranches
  COMPANIES ||--o{ PAYROLL_PERIODS : "périodes"
  PAYROLL_PERIODS ||--o{ PAYROLL_RUNS : "exécutions"
  PAYROLL_PERIODS ||--o{ PAYROLL_VARIABLES : "variables"
  PAYROLL_RUNS ||--o{ PAYROLL_RESULTS : produit
  EMPLOYMENTS ||--o{ PAYROLL_RESULTS : "bulletin de"
  PAYROLL_RESULTS ||--|{ PAYROLL_RESULT_LINES : lignes
  PAYROLL_COMPONENTS ||--o{ PAYROLL_RESULT_LINES : rubrique
  EMPLOYMENTS ||--o{ PAYROLL_CUMULATIVES : cumuls
  PAYROLL_RESULTS ||--o| PAYSLIPS : "document PDF"
  PAYROLL_RUNS ||--o{ PAYROLL_EXPORTS : "exports compta/banque/déclarations"

  PAYROLL_RULE_SETS {
    uuid id PK
    uuid tenant_id FK "NULL = modèle pays fourni"
    text code "MA_STANDARD, FR_SYNTEC…"
    char country_code
    uuid company_id FK "option"
    text regime
    text collective_agreement
  }
  PAYROLL_RULE_SET_VERSIONS {
    uuid id PK
    uuid tenant_id FK
    uuid rule_set_id FK
    date effective_from
    date effective_to
    text status "DRAFT|PUBLISHED|RETIRED"
    text validation_status "TO_VALIDATE|VALIDATED"
    uuid validated_by
    text legal_reference
  }
  PAYROLL_COMPONENTS {
    uuid id PK
    uuid tenant_id FK
    text code "SALBASE, PRIME_ANC, CNSS_SAL…"
    jsonb labels
    text kind "EARNING|DEDUCTION|CONTRIBUTION|TAX|BENEFIT|INFO"
    bool taxable
    bool subject_to_social
    int display_order
    text accounting_account
  }
  PAYROLL_RULES {
    uuid id PK
    uuid tenant_id FK
    uuid rule_set_version_id FK
    uuid component_id FK
    text applicability_expr "expression : catégorie, contrat…"
    text base_expr
    text rate_employee_expr
    text rate_employer_expr
    text ceiling_expr
    text amount_expr
    text_array depends_on
  }
  PAYROLL_PERIODS {
    uuid id PK
    uuid tenant_id FK
    uuid company_id FK
    date period_start
    date period_end
    date payment_date
    text status "OPEN|CALCULATED|VALIDATED|CLOSED"
  }
  PAYROLL_RUNS {
    uuid id PK
    uuid tenant_id FK
    uuid period_id FK
    text run_type "SIMULATION|REGULAR|RETRO|CORRECTION|CANCELLATION"
    text status "QUEUED|RUNNING|DONE|FAILED|VALIDATED|CLOSED"
    uuid launched_by FK
    uuid validated_by FK
    int processed_count
    int error_count
  }
  PAYROLL_RESULTS {
    uuid id PK
    uuid tenant_id FK
    uuid run_id FK
    uuid employment_id FK
    numeric gross_amount
    numeric net_amount
    numeric employer_cost
    char currency_code
    text status "OK|WARNING|ERROR"
    bytea input_snapshot_hash
  }
  PAYROLL_RESULT_LINES {
    uuid id PK
    uuid tenant_id FK
    uuid result_id FK
    uuid component_id FK
    uuid rule_id FK
    numeric base
    numeric rate_employee
    numeric rate_employer
    numeric ceiling
    numeric amount_employee
    numeric amount_employer
    jsonb explanation "trace formule + valeurs"
  }
```

- Les **modèles pays** (packs) sont livrés comme jeux de règles versionnés (seed), dupliqués dans le tenant à l'activation pour personnalisation, toujours avec `validation_status = 'TO_VALIDATE'` jusqu'à validation par un expert.
- Pack Maroc prévu (paramétrage uniquement, propre au pays `MA`) : CNSS (prestations sociales, allocations familiales, taxe formation professionnelle), AMO, IR (barème progressif annuel/mensuel, déductions pour charges de famille, frais professionnels), CIMR / régimes complémentaires, prime d'ancienneté selon tranches. **Les taux, plafonds et barèmes seront saisis avec leur référence légale et leur date d'effet, puis validés avant toute utilisation en production.**
- Une exécution `CLOSED` est immuable (trigger) ; toute correction passe par un run `CORRECTION` / `RETRO`.
- `payroll_result_lines` partitionnée par période (volumétrie : 50 000 × ~40 lignes × 12 mois ≈ 24 M lignes/an).

### 3.11 Builder no-code, reporting, transverse

```mermaid
erDiagram
  CUSTOM_FIELDS }o--|| ENTITY_REGISTRY : "étend"
  CUSTOM_FORMS ||--|{ CUSTOM_FORM_VERSIONS : versionne
  CUSTOM_FORM_VERSIONS ||--o{ FORM_RESPONSES : "réponses"
  CUSTOM_ENTITIES ||--|{ CUSTOM_ENTITY_FIELDS : champs
  CUSTOM_ENTITIES ||--o{ CUSTOM_RECORDS : enregistrements
  CUSTOM_RECORDS ||--o{ CUSTOM_RECORD_LINKS : "relations"
  CUSTOM_MENUS ||--o{ CUSTOM_MENUS : "sous-menus (parent_id)"
  CUSTOM_PAGES ||--o{ CUSTOM_MENUS : "cible"
  REPORT_DATASETS ||--o{ REPORTS : "source"
  REPORTS ||--o{ REPORT_SCHEDULES : programme
  REPORTS ||--o{ REPORT_EXECUTIONS : execute

  CUSTOM_FIELDS {
    uuid id PK
    uuid tenant_id FK
    text entity_code "employee, employment, leave_request…"
    text key
    jsonb labels
    text field_type "TEXT|NUMBER|DATE|SELECT|MULTI|BOOL|FILE|USER|EMPLOYEE|ORG_UNIT|COMPUTED"
    jsonb options "liste de valeurs, min/max, regex, expression"
    text sensitivity "C0..C3"
    bool is_required
    bool is_indexed
    bool is_unique
  }
  CUSTOM_FORM_VERSIONS {
    uuid id PK
    uuid tenant_id FK
    uuid form_id FK
    int version_number
    text status
    jsonb layout "sections, onglets, champs, conditions"
  }
  CUSTOM_RECORDS {
    uuid id PK
    uuid tenant_id FK
    uuid entity_id FK
    jsonb data "validé contre CUSTOM_ENTITY_FIELDS"
  }
  CUSTOM_MENUS {
    uuid id PK
    uuid tenant_id FK
    uuid parent_id FK
    jsonb labels
    text target_type "SYSTEM_PAGE|CUSTOM_PAGE|REPORT|EXTERNAL_LINK"
    text target_ref
    text required_permission
    int position
  }
  REPORTS {
    uuid id PK
    uuid tenant_id FK
    text dataset_code
    jsonb query_definition "AST : champs, filtres, groupes, agrégats"
    jsonb visualization
    uuid owner_user_id FK
    text sharing "PRIVATE|ROLE|TENANT"
  }
```

Tables transverses :

| Table | Rôle | Particularités |
|---|---|---|
| `files` | Métadonnées des objets stockés (MinIO) | `storage_key`, `sha256`, `mime_type` détecté, `size`, `scan_status` (PENDING/CLEAN/INFECTED), `sensitivity` |
| `employee_documents` | GED collaborateur | `document_type_id`, `file_id`, `confidentiality`, `expires_on`, `retention_until` |
| `document_types`, `document_templates` | Paramétrage GED et modèles de génération | Par pays / société |
| `notifications` | In-app | `user_id`, `type`, `payload`, `read_at` ; index `(tenant_id, user_id, read_at)` |
| `notification_templates` | Modèles multilingues e-mail / in-app | |
| `outbox_events` | Événements de domaine à publier | `aggregate_type`, `aggregate_id`, `event_type`, `payload`, `published_at` |
| `audit_logs` | Journal d'audit | Partitionnée par mois, append-only, sceau par blocs |
| `audit_seals` | Chaîne de hachage par blocs | `tenant_id`, `from_id`, `to_id`, `block_hash`, `prev_block_hash` |
| `system_settings` | Paramètres tenant clé/valeur typés | Valeurs validées par schéma Zod côté code |
| `holiday_calendars`, `holidays`, `work_schedules` | Calendriers | Par pays / établissement |
| `regulatory_obligations` | Obligations réglementaires par pays avec date d'entrée en vigueur | Conformité (doc 07) |
| `data_subject_requests` | Demandes d'accès / rectification / suppression | Workflow + délais légaux |
| `consents` | Consentements (candidats, usages optionnels) | |
| `import_jobs`, `import_job_errors` | Imports de masse | Mode simulation |
| `integration_connections`, `sync_runs`, `webhook_subscriptions`, `webhook_deliveries` | Intégrations | V1.x |
| `saved_views`, `favorites`, `recent_items` | UX | Par utilisateur |

---

## 4. Schéma relationnel — DDL de référence (extrait représentatif)

> Le DDL complet sera généré par Prisma en Phase 2 ; les éléments non exprimables en Prisma (RLS, exclusions, triggers, partitions, index partiels) seront ajoutés en migrations SQL. Les extraits ci-dessous fixent les **règles** que le schéma final devra respecter.

```sql
-- =========================================================
-- Extensions
-- =========================================================
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS unaccent;

CREATE SCHEMA IF NOT EXISTS platform;

-- =========================================================
-- Plateforme
-- =========================================================
CREATE TABLE platform.tenants (
  id               uuid PRIMARY KEY,
  client_id        uuid NOT NULL REFERENCES platform.clients(id),
  slug             citext NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  name             text NOT NULL,
  environment      text NOT NULL DEFAULT 'PRODUCTION'
                   CHECK (environment IN ('PRODUCTION','SANDBOX','UAT')),
  status           text NOT NULL DEFAULT 'PROVISIONING'
                   CHECK (status IN ('PROVISIONING','ACTIVE','SUSPENDED','ARCHIVED')),
  db_strategy      text NOT NULL DEFAULT 'SHARED' CHECK (db_strategy IN ('SHARED','DEDICATED')),
  default_locale   text NOT NULL DEFAULT 'fr',
  default_timezone text NOT NULL DEFAULT 'Africa/Casablanca',
  default_currency char(3) NOT NULL DEFAULT 'MAD',
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  created_by       uuid,
  updated_by       uuid
);

-- =========================================================
-- Organisation
-- =========================================================
CREATE TABLE companies (
  id              uuid PRIMARY KEY,
  tenant_id       uuid NOT NULL REFERENCES platform.tenants(id),
  code            citext NOT NULL,
  legal_name      text NOT NULL,
  country_code    char(2) NOT NULL REFERENCES platform.countries(code),
  currency_code   char(3) NOT NULL REFERENCES platform.currencies(code),
  timezone        text NOT NULL,
  valid_from      date NOT NULL,
  valid_to        date,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid,
  updated_by      uuid,
  version         int NOT NULL DEFAULT 1,
  CONSTRAINT uq_companies_tenant_id   UNIQUE (tenant_id, id),
  CONSTRAINT uq_companies_tenant_code UNIQUE (tenant_id, code),
  CONSTRAINT ck_companies_period CHECK (valid_to IS NULL OR valid_to > valid_from)
);

CREATE TABLE organizational_units (
  id          uuid PRIMARY KEY,
  tenant_id   uuid NOT NULL,
  company_id  uuid NOT NULL,
  code        citext NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  created_by  uuid,
  updated_by  uuid,
  CONSTRAINT uq_org_units_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_org_units_code UNIQUE (tenant_id, company_id, code),
  CONSTRAINT fk_org_units_company FOREIGN KEY (tenant_id, company_id)
    REFERENCES companies (tenant_id, id)
);

CREATE TABLE org_unit_versions (
  id               uuid PRIMARY KEY,
  tenant_id        uuid NOT NULL,
  org_unit_id      uuid NOT NULL,
  parent_id        uuid,
  unit_type_id     uuid NOT NULL,
  labels           jsonb NOT NULL,
  cost_center_id   uuid,
  valid_from       date NOT NULL,
  valid_to         date,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  created_by       uuid,
  updated_by       uuid,
  CONSTRAINT fk_ouv_unit   FOREIGN KEY (tenant_id, org_unit_id) REFERENCES organizational_units (tenant_id, id),
  CONSTRAINT fk_ouv_parent FOREIGN KEY (tenant_id, parent_id)   REFERENCES organizational_units (tenant_id, id),
  CONSTRAINT ck_ouv_not_self CHECK (parent_id IS DISTINCT FROM org_unit_id),
  CONSTRAINT ck_ouv_period CHECK (valid_to IS NULL OR valid_to > valid_from),
  CONSTRAINT ex_ouv_no_overlap EXCLUDE USING gist (
    tenant_id WITH =, org_unit_id WITH =, daterange(valid_from, valid_to, '[)') WITH &&)
);
CREATE INDEX ix_ouv_parent_date ON org_unit_versions (tenant_id, parent_id, valid_from);
-- La détection de cycles hiérarchiques est faite par le service (CTE) + trigger de garde.

-- =========================================================
-- Collaborateur / emploi / affectation
-- =========================================================
CREATE TABLE employees (
  id                      uuid PRIMARY KEY,
  tenant_id               uuid NOT NULL REFERENCES platform.tenants(id),
  global_employee_number  text NOT NULL,
  user_id                 uuid,
  status                  text NOT NULL DEFAULT 'ACTIVE'
                          CHECK (status IN ('ACTIVE','INACTIVE','ANONYMIZED')),
  custom_attributes       jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now(),
  created_by              uuid,
  updated_by              uuid,
  version                 int NOT NULL DEFAULT 1,
  CONSTRAINT uq_employees_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_employees_number    UNIQUE (tenant_id, global_employee_number),
  CONSTRAINT uq_employees_user      UNIQUE (tenant_id, user_id)
);
CREATE INDEX ix_employees_custom ON employees USING gin (custom_attributes jsonb_path_ops);

CREATE TABLE employments (
  id               uuid PRIMARY KEY,
  tenant_id        uuid NOT NULL,
  employee_id      uuid NOT NULL,
  company_id       uuid NOT NULL,
  employee_number  text NOT NULL,
  hire_date        date NOT NULL,
  seniority_date   date NOT NULL,
  termination_date date,
  status           text NOT NULL CHECK (status IN ('PRE_HIRE','ACTIVE','SUSPENDED','TERMINATED')),
  is_primary       boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  created_by       uuid,
  updated_by       uuid,
  version          int NOT NULL DEFAULT 1,
  CONSTRAINT uq_employments_tenant_id UNIQUE (tenant_id, id),
  CONSTRAINT uq_employments_matricule UNIQUE (tenant_id, company_id, employee_number),
  CONSTRAINT fk_employments_employee FOREIGN KEY (tenant_id, employee_id) REFERENCES employees (tenant_id, id),
  CONSTRAINT fk_employments_company  FOREIGN KEY (tenant_id, company_id)  REFERENCES companies (tenant_id, id),
  CONSTRAINT ck_employments_dates CHECK (termination_date IS NULL OR termination_date >= hire_date)
);
-- Un seul emploi principal actif par collaborateur
CREATE UNIQUE INDEX uq_employments_primary ON employments (tenant_id, employee_id)
  WHERE is_primary AND status <> 'TERMINATED';

CREATE TABLE employee_assignments (
  id                    uuid PRIMARY KEY,
  tenant_id             uuid NOT NULL,
  employment_id         uuid NOT NULL,
  position_id           uuid,
  org_unit_id           uuid NOT NULL,
  establishment_id      uuid NOT NULL,
  manager_employment_id uuid,
  cost_center_id        uuid,
  fte                   numeric(5,4) NOT NULL DEFAULT 1 CHECK (fte > 0 AND fte <= 1),
  movement_id           uuid,
  valid_from            date NOT NULL,
  valid_to              date,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  created_by            uuid,
  updated_by            uuid,
  CONSTRAINT fk_asg_employment FOREIGN KEY (tenant_id, employment_id)         REFERENCES employments (tenant_id, id),
  CONSTRAINT fk_asg_manager    FOREIGN KEY (tenant_id, manager_employment_id) REFERENCES employments (tenant_id, id),
  CONSTRAINT fk_asg_org_unit   FOREIGN KEY (tenant_id, org_unit_id)           REFERENCES organizational_units (tenant_id, id),
  CONSTRAINT ck_asg_not_self_manager CHECK (manager_employment_id IS DISTINCT FROM employment_id),
  CONSTRAINT ck_asg_period CHECK (valid_to IS NULL OR valid_to > valid_from),
  CONSTRAINT ex_asg_no_overlap EXCLUDE USING gist (
    tenant_id WITH =, employment_id WITH =, daterange(valid_from, valid_to, '[)') WITH &&)
);
-- Affectation courante (requête la plus fréquente) : index partiel
CREATE INDEX ix_asg_current   ON employee_assignments (tenant_id, employment_id) WHERE valid_to IS NULL;
CREATE INDEX ix_asg_manager   ON employee_assignments (tenant_id, manager_employment_id) WHERE valid_to IS NULL;
CREATE INDEX ix_asg_org_date  ON employee_assignments (tenant_id, org_unit_id, valid_from);

-- =========================================================
-- Audit (append-only, partitionné)
-- =========================================================
CREATE TABLE audit_logs (
  id            uuid NOT NULL,
  tenant_id     uuid,                       -- NULL = événement plateforme
  occurred_at   timestamptz NOT NULL DEFAULT now(),
  actor_user_id uuid,
  actor_type    text NOT NULL CHECK (actor_type IN ('USER','SYSTEM','API_CLIENT','SUPPORT')),
  session_id    uuid,
  request_id    text,
  ip            inet,
  module        text NOT NULL,
  action        text NOT NULL,              -- ex. employee.record.update, auth.login.failed
  entity_type   text,
  entity_id     uuid,
  outcome       text NOT NULL CHECK (outcome IN ('SUCCESS','DENIED','FAILURE')),
  before_data   jsonb,                      -- champs C3 : valeurs masquées/hachées
  after_data    jsonb,
  row_hash      bytea NOT NULL,             -- SHA-256 du contenu canonique
  PRIMARY KEY (id, occurred_at)
) PARTITION BY RANGE (occurred_at);

CREATE INDEX ix_audit_entity ON audit_logs (tenant_id, entity_type, entity_id, occurred_at DESC);
CREATE INDEX ix_audit_actor  ON audit_logs (tenant_id, actor_user_id, occurred_at DESC);

-- Interdiction de toute modification, y compris par erreur applicative
CREATE OR REPLACE FUNCTION audit_logs_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'audit_logs is append-only'; END $$;
CREATE TRIGGER trg_audit_immutable BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_immutable();
```

---

## 5. Stratégie d'indexation

| Type d'accès | Index |
|---|---|
| Toute table tenant | Les index commencent par `tenant_id` (RLS + filtrage) |
| Clé métier | `UNIQUE (tenant_id, code)` |
| Lignes « courantes » historisées | Index **partiels** `WHERE valid_to IS NULL` |
| Requêtes « à date » | `(tenant_id, <fk>, valid_from)` + exclusion GiST |
| Recherche globale (noms, matricules) | GIN `pg_trgm` sur colonne générée `search_text` normalisée (`unaccent(lower(...))`) |
| Centre de tâches | `(tenant_id, assignee_user_id, status, due_at)` |
| Champs personnalisés | GIN `jsonb_path_ops` ; index d'expression générés pour les champs déclarés « indexés » |
| Tables volumineuses | Partitionnement par mois : `audit_logs`, `login_attempts`, `attendance_records` ; par période : `payroll_result_lines` |
| Pagination | Pagination *keyset* (curseur sur `(tri, id)`) pour les très grandes listes, offset limité à 10 000 sinon |

## 6. Données de démonstration (prévues en Phase 2)

Un jeu de données **réaliste et cohérent** sera fourni par script de seed (et non codé dans les écrans) :
- 2 tenants (« Groupe Atlas » — Maroc/France/Sénégal ; « Beta Industries » — pour les tests d'isolation) ;
- 4 sociétés, 6 établissements, ~40 unités organisationnelles, ~150 postes ;
- ~500 collaborateurs générés (noms réalistes multi-pays), historiques d'affectation sur 3 ans ;
- rôles par défaut et 1 utilisateur de démonstration par rôle ;
- calendriers fériés 2026–2027 Maroc et France (marqués « à vérifier » pour les fêtes à date variable).
