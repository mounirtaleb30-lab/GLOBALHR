# 04 — Architecture multi-tenant

> Statut : Proposition soumise à validation — v0.1
> Exigence absolue : **aucun utilisateur d'un client ne peut lire ou modifier les données d'un autre client, même en forgeant une requête API.**

---

## 1. Les 4 niveaux

```mermaid
flowchart TB
  subgraph N1["Niveau 1 — PLATEFORME (éditeur)"]
    SA["SuperAdmin global"]
    LIC["Licences, abonnements, modules, versions"]
  end

  subgraph N2["Niveau 2 — TENANT = Client / Groupe"]
    T1["Tenant « Groupe Alpha »"]
    T2["Tenant « Groupe Beta »"]
  end

  subgraph N3["Niveau 3 — ORGANISATION (dans un tenant)"]
    C1["Pays : Maroc"] --> S1["Société : Alpha Maroc SA"]
    C2["Pays : France"] --> S2["Société : Alpha France SAS"]
    S1 --> E1["Établissement Casablanca"]
    S1 --> D1["Direction Financière"]
    D1 --> DP1["Département Comptabilité"]
    DP1 --> SV1["Service Fournisseurs"]
    SV1 --> EQ1["Équipe AP"]
    S1 --> CC1["Centres de coûts"]
  end

  subgraph N4["Niveau 4 — UTILISATEURS (dans un tenant)"]
    U1["Admin client"]
    U2["DRH / RH / Paie / Formation / Recruteur"]
    U3["Manager"]
    U4["Collaborateur"]
    U5["Auditeur / rôles personnalisés"]
  end

  SA --> T1
  SA --> T2
  T1 --> N3
  T1 --> N4
```

| Niveau | Portée des données | Stockage | Accès |
|---|---|---|---|
| Plateforme | Tenants, licences, catalogue de modules, versions, paramètres globaux, référentiels mondiaux (pays, devises, langues) | Schéma `platform` | SuperAdmin uniquement (+ lecture des référentiels par tous) |
| Tenant | Toutes les données RH et de paramétrage du client | Schéma `public` (tables métier), colonne `tenant_id` + RLS | Utilisateurs du tenant selon RBAC/ABAC |
| Organisation | Sous-ensembles d'un tenant | Mêmes tables, filtrées par **périmètre ABAC** | Selon périmètre de rôle |
| Utilisateur | Données personnelles, préférences | Mêmes tables | Soi-même + rôles habilités |

---

## 2. Stratégie d'isolation retenue

| Modèle | Isolation | Coût d'exploitation | Migrations | Reporting plateforme | Verdict V1 |
|---|---|---|---|---|---|
| Base dédiée par tenant | Maximale | Élevé (N bases) | N migrations | Complexe | Option premium (V2) |
| Schéma dédié par tenant | Forte | Moyen (N schémas, limite pratique ~centaines) | N migrations | Moyen | ❌ |
| **Base & schéma partagés + `tenant_id` + RLS** | Forte si défense en profondeur | Faible | 1 migration | Simple | ✅ **par défaut** |

**Décision (ADR-003)** : modèle partagé avec **défense en profondeur sur 4 couches**, et un `TenantConnectionResolver` qui permet de router un tenant vers **une base dédiée** sans modifier le code métier.

### 2.1 Défense en profondeur

```mermaid
flowchart LR
  R["Requête API"] --> L1
  L1["① Identité<br/>tenantId lu UNIQUEMENT<br/>dans le JWT signé"] --> L2
  L2["② Garde applicative<br/>TenantGuard + Policies ABAC<br/>where tenant_id + périmètre"] --> L3
  L3["③ Contraintes relationnelles<br/>FK composites (tenant_id, id)<br/>⇒ impossible de lier deux tenants"] --> L4
  L4["④ PostgreSQL RLS<br/>FORCE ROW LEVEL SECURITY<br/>rôle applicatif sans BYPASSRLS"] --> D[("Données")]
```

| Couche | Ce qu'elle bloque | Si elle échoue seule… |
|---|---|---|
| ① JWT | Usurpation de tenant via paramètre URL/body/en-tête | ② et ④ bloquent encore |
| ② Applicatif | Accès hors périmètre (pays, société, équipe) et hors tenant | ④ bloque l'accès inter-tenant |
| ③ FK composites | Rattacher un objet du tenant A à un parent du tenant B (ex. affecter un employé à un poste d'un autre client) | ④ bloque la lecture |
| ④ RLS | Toute requête oubliant le filtre `tenant_id`, y compris SQL brut et reporting | — dernier rempart |

---

## 3. Propagation du contexte tenant

```mermaid
sequenceDiagram
  autonumber
  participant G as TenantGuard
  participant CLS as AsyncLocalStorage<br/>(RequestContext)
  participant UOW as UnitOfWork / Prisma extension
  participant PG as PostgreSQL

  G->>CLS: { tenantId, userId, sessionId, roles, scopes, requestId }
  Note over CLS: contexte disponible partout<br/>sans passage explicite
  UOW->>CLS: lit tenantId
  UOW->>PG: BEGIN
  UOW->>PG: SELECT set_config('app.tenant_id', $1, true),<br/>set_config('app.user_id', $2, true)
  UOW->>PG: requêtes métier
  PG->>PG: RLS : tenant_id = current_setting('app.tenant_id')::uuid
  UOW->>PG: COMMIT (le contexte disparaît avec la transaction)
```

- `set_config(..., true)` = **local à la transaction** → compatible avec un pooler (PgBouncer en mode *transaction*), aucun risque de fuite de contexte entre requêtes.
- Toute requête tenant **doit** passer par le client Prisma « tenant-scoped » (extension `$extends` qui encapsule chaque opération dans une transaction initialisant le contexte). Un client Prisma brut n'est pas injectable dans les modules métier (règle lint).
- Si `app.tenant_id` n'est pas défini, la politique RLS compare à `NULL` → **zéro ligne** (échec fermé, *fail closed*).
- **Jobs asynchrones** : chaque job BullMQ transporte `tenantId` + `actorId` ; le worker reconstitue le même contexte avant tout accès base.
- **Cache Redis** : clés préfixées `t:{tenantId}:...` ; aucun cache partagé de données métier.
- **Stockage objet** : clés préfixées `tenants/{tenantId}/...` ; URL de téléchargement présignées à courte durée (60 s) générées uniquement après contrôle d'accès.

---

## 4. Rôles PostgreSQL

| Rôle | Usage | Droits | `BYPASSRLS` |
|---|---|---|---|
| `ghr_owner` | Propriétaire des objets, exécute les migrations | DDL | Non (mais propriétaire → `FORCE RLS` appliqué) |
| `ghr_app` | API (requêtes tenant) | DML sur tables métier ; `INSERT` + `SELECT` seuls sur `audit_logs` ; lecture seule sur `platform.*` | **Non** |
| `ghr_worker` | Worker | Comme `ghr_app` + politiques `outbox_relay_*` : lecture et mise à jour des colonnes de suivi de `outbox_events` pour tous les tenants (ADR-021) | **Non** |
| `ghr_platform` | Module SuperAdmin (API, espace plateforme) | DML sur `platform.*` (journal en ajout seul) ; dans `public`, uniquement `users` (colonnes sans `password_hash`), `roles`, `role_permissions`, `user_role_assignments`, `assignment_scopes`, `security_policies`, `user_invitations`, et INSERT sur `audit_logs` / `outbox_events` ; **aucun** droit sur les tables RH (ADR-030) | Non |
| `ghr_readonly` | Reporting / read replica — *Phase 7* | `SELECT` | Non |
| `ghr_backup` | Sauvegardes | `pg_read_all_data` | Oui (justifié, hors application, identifiants séparés — ADR-022) |

> **Implémenté** : `ghr_owner`, `ghr_app`, `ghr_worker`, `ghr_backup` (Phase 2), `ghr_platform` (Phase 3) (`infra/postgres/setup-roles.sql`), RLS via `ghr_apply_security()` (migration `security_baseline`).

> Le SuperAdmin **n'a pas accès par défaut aux données RH** des clients (principe Zero Trust / moindre privilège). Un accès support exceptionnel (*break-glass*) nécessite : demande motivée → approbation par l'admin client → jeton limité dans le temps (ex. 4 h) et en lecture seule → audit renforcé visible par le client.

---

## 5. Implémentation RLS (extrait de migration SQL)

```sql
-- Fonction utilitaire : tenant courant (NULL si non défini → aucune ligne visible)
CREATE OR REPLACE FUNCTION app_current_tenant() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.tenant_id', true), '')::uuid
$$;

-- Modèle appliqué à CHAQUE table portant tenant_id (généré par un script de migration)
ALTER TABLE employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE employees FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON employees
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());

-- Audit : insertion seule pour l'application
CREATE POLICY audit_insert ON audit_logs FOR INSERT
  WITH CHECK (tenant_id IS NOT DISTINCT FROM app_current_tenant());
CREATE POLICY audit_select ON audit_logs FOR SELECT
  USING (tenant_id = app_current_tenant());
REVOKE UPDATE, DELETE, TRUNCATE ON audit_logs FROM ghr_app;
```

### 5.1 Clés étrangères composites (anti-mélange inter-tenant)

```sql
-- Chaque table tenant expose une clé unique (tenant_id, id)
ALTER TABLE positions ADD CONSTRAINT uq_positions_tenant_id UNIQUE (tenant_id, id);

-- Les références incluent le tenant : un employé du tenant A
-- ne peut PAS référencer un poste du tenant B, même par erreur de code.
ALTER TABLE employee_assignments
  ADD CONSTRAINT fk_assignment_position
  FOREIGN KEY (tenant_id, position_id)
  REFERENCES positions (tenant_id, id);
```

Prisma supporte ce modèle (`@@unique([tenantId, id])` + `@relation(fields: [tenantId, positionId], references: [tenantId, id])`). Les politiques RLS, contraintes d'exclusion et triggers sont ajoutés dans des migrations SQL personnalisées (`prisma migrate dev --create-only`), versionnées avec le reste.

---

## 6. Routage par tenant : base partagée ou dédiée

```mermaid
flowchart LR
  REQ["Requête (tenantId)"] --> RES["TenantConnectionResolver"]
  RES -->|"tenant.db_strategy = SHARED"| POOL1["Pool partagé<br/>DATABASE_URL"]
  RES -->|"tenant.db_strategy = DEDICATED"| POOL2["Pool dédié<br/>DSN chiffré dans<br/>platform.tenant_databases"]
  POOL1 --> PGS[("PostgreSQL partagé<br/>RLS")]
  POOL2 --> PGD[("PostgreSQL dédié<br/>même schéma + RLS conservée")]
```

- Le **même schéma et les mêmes migrations** s'appliquent aux deux modes ; la RLS reste active en base dédiée (défense en profondeur).
- L'outil `migrate-all` (Phase 8) applique les migrations sur la base partagée puis sur chaque base dédiée, avec rapport.
- Migration d'un tenant partagé → dédié : export filtré par `tenant_id` (COPY), import, bascule du flag, vérification par comptage + checksums.
- Les clés primaires UUID (v7, ordonnées dans le temps) rendent ce déplacement possible sans collision.

---

## 7. Cycle de vie d'un tenant

```mermaid
stateDiagram-v2
  [*] --> Provisioning: SuperAdmin crée le client
  Provisioning --> Active: tenant + licence + admin initial + rôles par défaut + paramètres (transaction unique)
  Active --> Suspended: impayé / demande / incident
  Suspended --> Active: réactivation
  Active --> Archived: fin de contrat
  Suspended --> Archived
  Archived --> Purged: après délai légal + export remis au client
  Purged --> [*]
```

| État | Connexion utilisateurs | Jobs | Données |
|---|---|---|---|
| Provisioning | Non | Non | En création |
| Active | Oui | Oui | — |
| Suspended | Non (message dédié) | Suspendus | Conservées |
| Archived | Non | Non | Lecture seule, export possible |
| Purged | — | — | Supprimées (journal de purge conservé au niveau plateforme) |

---

## 8. Tests automatiques d'isolation (obligatoires en CI)

| ID | Test | Niveau | Critère d'acceptation |
|---|---|---|---|
| ISO-01 | **Méta-test catalogue** : toute table possédant une colonne `tenant_id` a `relrowsecurity = true` **et** `relforcerowsecurity = true` et au moins une politique | Base | 0 table non conforme ; échec CI sinon |
| ISO-02 | Toute FK vers une table tenant est composite `(tenant_id, …)` | Base | 0 exception non justifiée |
| ISO-03 | Sans `app.tenant_id`, `SELECT count(*)` sur chaque table tenant = 0 | Base | Échec fermé vérifié |
| ISO-04 | Avec contexte tenant B, aucune ligne du tenant A n'est visible ni modifiable (UPDATE/DELETE affectent 0 ligne, INSERT avec `tenant_id` A rejeté) | Base | Pour toutes les tables |
| ISO-05 | **Balayage des routes** : pour chaque route `GET/PATCH/DELETE /…/:id` du registre Swagger, une ressource créée dans A est demandée avec un jeton B | API | Toujours **404** (pas 403 → pas d'énumération) |
| ISO-06 | Listes paginées et recherche globale en B ne renvoient aucun élément de A | API | 0 fuite |
| ISO-07 | Injection de `tenantId` dans body, query, en-têtes (`X-Tenant-Id`) ignorée | API | Contexte toujours issu du JWT |
| ISO-08 | Rapport du Query Builder exécuté en B sur un dataset contenant des données A | API | 0 ligne de A |
| ISO-09 | Job de worker avec `tenantId` B ne lit pas A | Worker | 0 fuite |
| ISO-10 | URL présignée d'un document A inutilisable après expiration et non générable par B | API | 404 / 403 |
| ISO-11 | Cache : clé construite sans préfixe tenant → lint/test rouge | Code | Règle statique |
| ISO-12 | Jeton d'un tenant **suspendu** refusé immédiatement | API | 401 avec code `TENANT_SUSPENDED` |
