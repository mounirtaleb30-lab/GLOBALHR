# 05 — Matrice des rôles et permissions (RBAC + ABAC)

> Statut : Proposition soumise à validation — v0.1

---

## 1. Modèle d'autorisation

Une décision d'accès combine **trois questions**, évaluées côté serveur :

```mermaid
flowchart LR
  Q1{"① RBAC<br/>L'utilisateur a-t-il<br/>la permission<br/>module.ressource:action ?"}
  Q2{"② ABAC — Périmètre<br/>L'enregistrement est-il<br/>dans un des périmètres<br/>associés à ce rôle ?"}
  Q3{"③ ABAC — Sensibilité<br/>Les champs demandés<br/>sont-ils d'une classe<br/>autorisée ?"}
  OK["Accès accordé<br/>(champs non autorisés<br/>masqués)"]
  KO["Refus<br/>403 (ou 404 si<br/>hors périmètre)"]

  Q1 -->|oui| Q2
  Q1 -->|non| KO
  Q2 -->|oui| Q3
  Q2 -->|non| KO
  Q3 --> OK
```

### 1.1 Permissions (RBAC)

Format : **`<module>.<ressource>:<action>`** — ex. `employee.record:read`, `leave.request:approve`, `payroll.run:close`.

| Action | Sens |
|---|---|
| `read` | Consulter |
| `create` / `update` / `delete` | Écrire |
| `approve` | Agir comme validateur dans un workflow (en plus de la désignation par le workflow) |
| `export` | Exporter (CSV/Excel/PDF) — distinct de `read` pour contrôler les extractions massives |
| `configure` | Paramétrer le module (types, règles, workflows) |
| `read_sensitive` / `read_restricted` | Lire les champs de classe C2 / C3 |
| `impersonate` | Agir pour le compte d'un autre (délégation explicite, auditée) |

Les permissions sont **déclarées dans le code** (registre statique par module, synchronisé en base au démarrage) : un administrateur client compose des rôles à partir de ce catalogue, mais ne peut pas inventer une permission qui ne serait contrôlée nulle part.

### 1.2 Périmètres (ABAC — portée des données)

Chaque **attribution de rôle** (`user_role_assignments`) porte un ou plusieurs périmètres et une période de validité.

| Code périmètre | Signification | Résolution |
|---|---|---|
| `PLATFORM` | Toute la plateforme | SuperAdmin uniquement |
| `TENANT` | Tout le client / groupe | `tenant_id` |
| `COUNTRY` | Un ou plusieurs pays | `employment.company.country_code IN (...)` |
| `COMPANY` | Une ou plusieurs sociétés | `employment.company_id IN (...)` |
| `ESTABLISHMENT` | Un ou plusieurs établissements | `assignment.establishment_id IN (...)` |
| `ORG_UNIT_TREE` | Une unité et toute sa descendance | table de fermeture `org_unit_closure` |
| `MANAGED_DIRECT` | Les collaborateurs dont je suis le manager direct | `assignment.manager_employment_id = moi` |
| `MANAGED_ALL` | Ma ligne hiérarchique complète (N-1, N-2…) | CTE récursive sur les affectations courantes (matérialisée) |
| `POPULATION` | Population dynamique (ex. « cadres Maroc ») | expression de filtre enregistrée (`populations`) |
| `SELF` | Mes propres données | `employee.user_id = moi` |

Les périmètres sont **compilés en clauses `where` Prisma** par le `ScopeCompiler` : ils filtrent donc aussi les **listes paginées, la recherche globale, les exports et les rapports**, pas seulement les accès unitaires.

### 1.3 Classes de sensibilité (ABAC — champs)

| Classe | Exemples | Permission requise | Traitement |
|---|---|---|---|
| **C0** Public interne | Nom, poste, unité, e-mail pro, photo | `read` | — |
| **C1** Interne RH | Date d'entrée, type de contrat, grade, centre de coûts | `read` | — |
| **C2** Confidentiel | Date de naissance, adresse personnelle, téléphone perso, situation familiale, évaluations, contacts d'urgence | `read_sensitive` | Masqué par défaut dans les listes |
| **C3** Restreint | Salaire, éléments de paie, RIB/IBAN, n° CIN/passeport, n° CNSS, données de santé (arrêts maladie), motifs disciplinaires | `read_restricted` | **Chiffré au repos**, lecture journalisée (audit d'accès), masquage partiel (`•••• 4521`) |

La classe de chaque champ (standard et personnalisé) est définie dans les métadonnées ; le **sérialiseur de réponse** supprime les champs non autorisés avant l'envoi (jamais de masquage côté frontend seulement).

### 1.4 Règles de séparation des tâches (SoD)

| Règle | Mise en œuvre |
|---|---|
| Personne ne valide sa propre demande | Contrôle moteur workflow : `approver ≠ requester` (et ≠ délégant) |
| Le préparateur de paie ne clôture pas seul | `payroll.run:close` exige un utilisateur différent de celui qui a lancé le calcul (paramétrable : obligatoire par défaut) |
| Un administrateur ne s'auto-attribue pas un rôle privilégié | Attribution de rôles marqués `privileged` → validation par un second administrateur (S) |
| L'auditeur ne modifie rien | Rôle système non modifiable, permissions `read` + `audit.log:read` uniquement |
| Le SuperAdmin ne lit pas les données RH | Aucune permission métier tenant ; accès *break-glass* uniquement |

---

## 2. Rôles par défaut

Les rôles **système** sont créés automatiquement pour chaque tenant. Ils peuvent être **dupliqués et ajustés** (rôles personnalisés), mais les rôles système eux-mêmes ne sont pas modifiables (garantie de base saine).

| Rôle | Code | Niveau | Périmètre type | MFA |
|---|---|---|---|---|
| SuperAdmin plateforme | `PLATFORM_SUPERADMIN` | Plateforme | `PLATFORM` | Obligatoire |
| Opérateur support plateforme | `PLATFORM_SUPPORT` | Plateforme | `PLATFORM` (sans écriture licences) | Obligatoire |
| Administrateur client | `TENANT_ADMIN` | Tenant | `TENANT` | Obligatoire |
| Direction RH | `HR_DIRECTOR` | Tenant | `TENANT` / `COUNTRY` / `COMPANY` | Obligatoire |
| Gestionnaire RH | `HR_OFFICER` | Tenant | `COMPANY` / `ESTABLISHMENT` / `ORG_UNIT_TREE` | Obligatoire |
| Responsable paie | `PAYROLL_MANAGER` | Tenant | `COMPANY` | Obligatoire |
| Gestionnaire paie | `PAYROLL_OFFICER` | Tenant | `COMPANY` / `POPULATION` | Obligatoire |
| Responsable formation | `TRAINING_MANAGER` | Tenant | `COMPANY` / `TENANT` | Recommandé |
| Recruteur | `RECRUITER` | Tenant | `COMPANY` / `ORG_UNIT_TREE` | Recommandé |
| Manager | `MANAGER` | Tenant | `MANAGED_DIRECT` (+ `MANAGED_ALL` en option) | Optionnel (politique tenant) |
| Collaborateur | `EMPLOYEE` | Tenant | `SELF` | Optionnel (politique tenant) |
| Auditeur | `AUDITOR` | Tenant | `TENANT` (lecture) | Obligatoire |

> Un utilisateur cumule plusieurs rôles (ex. un gestionnaire RH est aussi collaborateur et parfois manager). Les droits effectifs sont l'**union** des couples (permission, périmètre).

---

## 3. Matrice rôles × modules

Légende : **C** = créer · **R** = lire · **U** = modifier · **D** = supprimer/annuler · **A** = valider (approve) · **X** = exporter · **P** = paramétrer · **S** = champs sensibles C2 · **$** = champs restreints C3 · « — » = aucun accès · *(soi)* = sur ses propres données · *(équipe)* = périmètre manager.

### 3.1 Plateforme & administration

| Module / ressource | SuperAdmin | Admin client | DRH | Gest. RH | Resp. paie | Resp. formation | Recruteur | Manager | Collaborateur | Auditeur |
|---|---|---|---|---|---|---|---|---|---|---|
| Tenants, licences, modules | CRUDP | R (sa licence) | — | — | — | — | — | — | — | R (sa licence) |
| Paramètres globaux plateforme | RUP | — | — | — | — | — | — | — | — | — |
| Journaux plateforme | R X | — | — | — | — | — | — | — | — | — |
| Utilisateurs du tenant | C (admin initial) | CRUD | R | R | — | — | — | — | — | R |
| Rôles & attributions | — | CRUD P | R | — | — | — | — | — | — | R |
| Politique sécurité tenant (MFA, mdp) | Défauts | RUP | — | — | — | — | — | — | — | R |
| Builder (formulaires, menus, tables) | — | CRUD P | R | — | — | — | — | — | — | R |
| Workflows (définitions) | — | CRUD P | R U (RH) | R | R U (paie) | R U (formation) | R U (recrutement) | — | — | R |
| Journal d'audit tenant | — (sauf break-glass) | R X | R (RH) | — | — | — | — | — | — | R X |
| Imports / exports de masse | — | C R X | C R X | C R X | C R X (paie) | C R X (formation) | — | — | — | — |

### 3.2 Référentiels RH

| Module / ressource | Admin client | DRH | Gest. RH | Resp. paie | Resp. formation | Recruteur | Manager | Collaborateur | Auditeur |
|---|---|---|---|---|---|---|---|---|---|
| Organisation (structures, postes, CC) | CRUD P | CRUD A | R U | R | R | R | R *(équipe)* | R (organigramme) | R |
| Organigramme | R | R | R | R | R | R | R | R | R |
| Dossier collaborateur — C0/C1 | R | CRUD X | CRUD X | R | R | — | R *(équipe)* | R *(soi)* | R |
| Dossier collaborateur — C2 | — | R U S | R U S | R S | — | — | R S partiel *(équipe)* | R U *(soi, via demande)* | R S |
| Dossier collaborateur — C3 | — | R $ | R $ | R U $ | — | — | — | R *(soi)* | R $ |
| Contrats & avenants | — | CRUD A X | CRUD X | R | — | — | R *(équipe)* | R *(soi)* | R |
| Mouvements (mutation, promotion…) | — | CRUD A | C R U | R | — | — | C (proposition) R *(équipe)* | R *(soi)* | R |
| Départs | — | CRUD A | C R U | R U (STC) | — | — | C (signalement) *(équipe)* | C (démission) *(soi)* | R |
| Documents RH | — | CRUD X | CRUD X | R (paie) | R (formation) | R (candidats) | R *(équipe, types autorisés)* | R C *(soi)* | R |

### 3.3 Processus RH

| Module / ressource | Admin client | DRH | Gest. RH | Resp. paie | Resp. formation | Recruteur | Manager | Collaborateur | Auditeur |
|---|---|---|---|---|---|---|---|---|---|
| Types de congés, règles d'acquisition | P | R P | R | R | — | — | — | — | R |
| Demandes de congé | — | R X A | C R U A X | R | — | — | R A *(équipe)* | C R D *(soi)* | R |
| Soldes de congés | — | R U X | R U X | R | — | — | R *(équipe)* | R *(soi)* | R |
| Temps & pointage | P | R X | C R U X | R | — | — | R A *(équipe)* | C R *(soi)* | R |
| Recrutement — besoins / postes ouverts | P | R A | R | — | — | C R U | C R *(équipe)* | — | R |
| Recrutement — candidats / candidatures | — | R | R | — | — | CRUD X | R (candidats de ses postes) | Postuler (mobilité) | R |
| Recrutement — offre salariale | — | R A | R | R | — | C R U $ | R (sans salaire si non autorisé) | — | R |
| Formation — catalogue / sessions | P | R | R | — | CRUD X P | — | R | R | R |
| Formation — demandes | — | R A | R A | — | R U A X | — | C R A *(équipe)* | C R *(soi)* | R |
| Compétences — référentiel | P | R U | R | — | R U | R | R | R | R |
| Compétences — collaborateurs | — | R U | R U | — | R U | — | R U *(équipe)* | R U (auto-déclaration) *(soi)* | R |
| Évaluations — campagnes | P | CRUD P | R U | — | — | — | — | — | R |
| Évaluations — formulaires individuels | — | R S | R S | — | — | — | C R U A *(équipe)* | R U (auto-éval) *(soi)* | R |
| Talents / succession / 9-box | — | CRUD X | R | — | — | — | R *(équipe, si activé)* | — | R |

### 3.4 Paie & reporting

| Module / ressource | Admin client | DRH | Gest. RH | Resp. paie | Gest. paie | Manager | Collaborateur | Auditeur |
|---|---|---|---|---|---|---|---|---|
| Rubriques & règles de paie | — | R | — | CRUD P | R | — | — | R |
| Variables de paie | — | R | C R (absences) | CRUD | CRUD | — | — | R |
| Calcul / simulation | — | R | — | C R | C R | — | — | R |
| Validation / clôture de période | — | A (option) | — | A (≠ préparateur) | — | — | — | R |
| Bulletins | — | R $ X | — | R $ X | R $ X | — | R *(soi)* | R $ |
| Export comptable / bancaire / déclarations | — | R | — | C R X | C R X | — | — | R |
| Tableaux de bord | R (usage, adoption) | R X (groupe / pays) | R X (périmètre) | R X (paie) | R (paie) | R *(équipe)* | R *(soi)* | R |
| Rapports personnalisés (Query Builder) | CRUD P | C R X | C R X | C R X (paie) | R X | R (partagés) | — | R X |

---

## 4. Exemple d'évaluation (manager)

```
Utilisateur : Samira (MANAGER, périmètre MANAGED_DIRECT) + (EMPLOYEE, SELF)
Requête    : GET /api/v1/employees?status=active

① RBAC  : employee.record:read  ✔ (via MANAGER et EMPLOYEE)
② ABAC  : where = OR(
             { currentAssignment.managerEmploymentId: <emploi de Samira> },   // MANAGED_DIRECT
             { userId: <Samira> }                                              // SELF
           )
③ Champs: C0/C1 renvoyés ; C2 limités à la liste blanche manager (téléphone pro…) ;
          C3 supprimés de la réponse
Résultat : liste paginée de ses N-1 + elle-même, rien d'autre.
```

## 5. Modèle de données des autorisations

```mermaid
erDiagram
  USERS ||--o{ USER_ROLE_ASSIGNMENTS : "reçoit"
  ROLES ||--o{ USER_ROLE_ASSIGNMENTS : "attribué via"
  ROLES ||--o{ ROLE_PERMISSIONS : "contient"
  PERMISSIONS ||--o{ ROLE_PERMISSIONS : "incluse dans"
  USER_ROLE_ASSIGNMENTS ||--o{ ASSIGNMENT_SCOPES : "limité par"
  POPULATIONS ||--o{ ASSIGNMENT_SCOPES : "peut référencer"
  USERS ||--o{ DELEGATIONS : "délègue"

  PERMISSIONS {
    uuid id PK
    text code UK "employee.record:read"
    text module_code
    text sensitivity "C0..C3 si applicable"
  }
  ROLES {
    uuid id PK
    uuid tenant_id FK
    text code
    jsonb labels
    bool is_system
    bool is_privileged
  }
  USER_ROLE_ASSIGNMENTS {
    uuid id PK
    uuid tenant_id FK
    uuid user_id FK
    uuid role_id FK
    date valid_from
    date valid_to
  }
  ASSIGNMENT_SCOPES {
    uuid id PK
    uuid tenant_id FK
    uuid assignment_id FK
    text scope_type "COUNTRY|COMPANY|ORG_UNIT_TREE|..."
    uuid ref_id "société, unité, population..."
    text ref_code "code pays"
  }
  DELEGATIONS {
    uuid id PK
    uuid tenant_id FK
    uuid from_user_id FK
    uuid to_user_id FK
    text domain "leave|training|all"
    timestamptz starts_at
    timestamptz ends_at
  }
```

## 6. Critères d'acceptation (tests de permissions)

| ID | Scénario | Résultat attendu |
|---|---|---|
| PERM-01 | Un collaborateur appelle `GET /employees/{id}` d'un collègue | 404 |
| PERM-02 | Un manager lit le salaire d'un N-1 sans `read_restricted` | Champ absent de la réponse |
| PERM-03 | Un gestionnaire RH périmètre « Société Maroc » liste les employés | Uniquement Maroc, pagination cohérente (`total` filtré) |
| PERM-04 | Un manager tente de valider sa propre demande de congé | 403 `SOD_VIOLATION` |
| PERM-05 | Le préparateur de paie tente de clôturer sa propre exécution | 403 `SOD_VIOLATION` |
| PERM-06 | Attribution de rôle expirée (`valid_to` passé) | Permission non accordée dès l'expiration (cache ≤ 60 s) |
| PERM-07 | Un délégataire valide pendant la délégation, puis après | Accepté, puis refusé |
| PERM-08 | Export sans permission `export` | 403 |
| PERM-09 | Tout endpoint sans décorateur `@RequirePermission` | Échec du test de couverture (aucune route non protégée hors liste blanche publique) |
| PERM-10 | Lecture d'un champ C3 | Ligne `SENSITIVE_READ` dans l'audit |
