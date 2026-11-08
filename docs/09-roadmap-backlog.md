# 09 — Roadmap détaillée, dépendances & backlog technique

> Statut : Proposition soumise à validation — v0.1
> **Hypothèses d'estimation** : équipe de 6 à 8 personnes (2 back, 2 front, 1 full-stack, 1 QA, 0,5 DevOps, 0,5 PO/expert RH), sprints de 2 semaines. Les durées sont des ordres de grandeur à recalibrer après la Phase 2 (vélocité réelle).

---

## 1. Graphe de dépendances des phases et modules

```mermaid
flowchart TB
  P1["Phase 1<br/>Architecture & conception"] --> P2["Phase 2<br/>Socle technique"]
  P2 --> P3["Phase 3<br/>SuperAdmin"]
  P2 --> P4["Phase 4<br/>Auth & sécurité"]
  P3 --> P4
  P4 --> WF["Phase 5a<br/>Moteur workflow"]
  P4 --> BLD["Phase 5b<br/>Builder (champs, formulaires, menus)"]
  P4 --> ORG["6.1 Organisation"]
  ORG --> EMP["6.2 Administration du personnel"]
  BLD --> EMP
  EMP --> CTR["6.3 Contrats"]
  WF --> CTR
  EMP --> LV["6.4 Congés & absences"]
  WF --> LV
  ORG --> REC["6.5 Recrutement"]
  WF --> REC
  REC -.conversion.-> EMP
  EMP --> SKL["Compétences"]
  SKL --> TRN["6.6 Formation"]
  WF --> TRN
  SKL --> PRF["6.7 Performance"]
  BLD --> PRF
  PRF --> TAL["6.8 Carrière & talents"]
  TRN --> TAL
  CTR --> PAY["6.9 Paie"]
  LV --> PAY
  EE["Moteur d'expressions"] --> PAY
  EE --> WF
  EE --> BLD
  P2 --> EE
  EMP --> RPT["Phase 5c / 7<br/>Reporting & dashboards"]
  PAY --> RPT
  RPT --> P8["Phase 8<br/>Industrialisation"]
  TAL --> P8
```

**Chemin critique** : Socle → Auth/tenancy → Organisation → Collaborateur → Contrats/Congés → Paie → Industrialisation.
**Parallélisable** : Builder et Workflow (après Auth) ; Recrutement/Formation en parallèle de Congés ; moteur de paie (package pur) dès la Phase 2, indépendamment de l'UI.

> Remarque sur l'ordre : le cahier des charges place le Builder (Phase 5) avant les modules RH (Phase 6). Nous conservons cet ordre pour le **moteur de workflow** et les **champs/formulaires personnalisés** (dont dépendent les modules RH), mais nous proposons de livrer le **Table Builder**, le **Page Builder** et le **Query Builder** après les premiers modules RH : ils seront conçus sur des besoins réels plutôt que théoriques.

## 2. Planning indicatif

```mermaid
gantt
  title Roadmap GLOBAL HR PLATFORM (indicative, sprints de 2 semaines)
  dateFormat YYYY-MM-DD
  axisFormat %b %Y

  section Fondations
  Phase 1 Conception (validation)        :done,    p1, 2026-11-05, 2w
  Phase 2 Socle technique                :active,  p2, after p1, 4w
  Phase 3 SuperAdmin                     :         p3, after p2, 3w
  Phase 4 Auth, IAM, sécurité            :         p4, after p2, 6w

  section Moteurs
  Moteur d'expressions (package)         :         ee, after p2, 3w
  Moteur de paie (package pur)           :         pe, after ee, 6w
  Workflow engine + builder visuel       :         wf, after p4, 6w
  Champs & formulaires personnalisés     :         fb, after p4, 5w

  section Modules RH (MVP)
  Organisation                           :         org, after p4, 4w
  Administration du personnel            :         emp, after org, 6w
  Contrats & mouvements & départs        :         ctr, after emp, 5w
  Congés & absences                      :         lv, after wf, 6w
  Portails collaborateur & manager (v1)  :         port, after lv, 3w

  section Modules RH (V1.x)
  Recrutement ATS                        :         rec, after ctr, 6w
  Formation & compétences                :         trn, after ctr, 6w
  Performance                            :         prf, after trn, 5w
  Paie (module applicatif + pack MA)     :         pay, after lv, 8w
  Temps & présences                      :         tim, after pay, 4w
  Carrière & talents                     :         tal, after prf, 4w

  section Restitution & industrialisation
  Dashboards & reporting standard        :         rpt, after emp, 4w
  Query / Table / Page Builder           :         qb, after pay, 6w
  Phase 8 Industrialisation              :         p8, after qb, 6w
```

## 3. Jalons de livraison

| Jalon | Contenu | Critère de sortie |
|---|---|---|
| **J0 — Conception validée** | Livrables Phase 1 | Validation écrite du sponsor |
| **J1 — Socle démarrable** | `docker compose up` → web + API + DB + worker ; health checks ; Swagger ; CI verte | Démarrage local < 10 min sur poste vierge en suivant le guide |
| **J2 — Plateforme sécurisée** | SuperAdmin, tenants, licences, auth MFA, rôles, périmètres, audit | Tests ISO-* et PERM-* 100 % verts ; revue sécurité interne |
| **J3 — MVP Core HR** | Organisation (à date, organigramme), dossier collaborateur, contrats, mouvements, départs, GED, workflow, champs personnalisés, imports | Pilote avec données réelles anonymisées d'un client |
| **J4 — MVP Gestion des temps** | Congés/absences complets, portails collaborateur/manager, centre de tâches, notifications | Recette métier signée |
| **J5 — V1.0 Paie** | Moteur + module paie, pack Maroc **validé par un expert paie**, bulletins, exports | Paie parallèle sur 2 mois réels sans écart non expliqué |
| **J6 — V1.x Talent** | Recrutement, formation, performance, compétences, talents | Recette métier |
| **J7 — V1.x Plateforme no-code complète** | Query/Table/Page Builder, rapports programmés, API publique, webhooks | Recette + tests de charge |
| **J8 — Prêt production** | Phase 8 : pentest, charge, PRA testé, documentation complète | Rapport de pentest sans vulnérabilité haute ouverte ; restauration testée |

## 4. Backlog technique (epics et principales stories)

Légende : **P0** = bloquant pour le jalon, **P1** = attendu, **P2** = souhaitable.

### EPIC T1 — Socle (Phase 2)

| ID | Story technique | Prio |
|---|---|---|
| T1-01 | Monorepo pnpm + Turborepo, configs TS/ESLint/Prettier partagées | P0 |
| T1-02 | App NestJS : config validée par Zod, logs pino + redaction, `requestId`, filtre d'erreurs RFC 9457 | P0 |
| T1-03 | App Next.js : App Router, Tailwind, shadcn/ui, next-intl (FR/EN/AR + RTL), AppShell | P0 |
| T1-04 | Prisma + PostgreSQL : rôles DB, extensions, première migration, script de génération des politiques RLS | P0 |
| T1-05 | Extension Prisma *tenant-scoped* + UnitOfWork + RequestContext | P0 |
| T1-06 | Docker Compose : postgres, redis, minio, clamav, mailpit, caddy, api, worker, web ; profils | P0 |
| T1-07 | Worker BullMQ + Outbox relay + Bull Board protégé | P0 |
| T1-08 | OpenAPI 3.1 depuis Zod, `/api/docs` | P0 |
| T1-09 | Socle de tests : Vitest, Testcontainers, Supertest, Playwright ; méta-tests ISO-01/02/03 | P0 |
| T1-10 | CI : lint, typecheck, tests, dependency-cruiser, gitleaks, audit dépendances, build images | P0 |
| T1-11 | Scripts `install`, `backup`, `restore` (PowerShell + Bash) | P1 |
| T1-12 | Health checks, métriques Prometheus | P1 |
| T1-13 | Guide d'installation locale (Docker et PostgreSQL natif) | P0 |

### EPIC T2 — Plateforme SuperAdmin (Phase 3)

| ID | Story | Prio |
|---|---|---|
| T2-01 | Authentification SuperAdmin séparée (MFA obligatoire) | P0 |
| T2-02 | CRUD clients ; provisioning transactionnel d'un tenant (rôles système, politique sécurité, admin initial invité) | P0 |
| T2-03 | Licences (quotas, dates) + contrôle de quota à la création d'utilisateurs/collaborateurs | P0 |
| T2-04 | Catalogue de modules, dépendances, activation par tenant, *feature flags* | P0 |
| T2-05 | Suspension / réactivation / archivage tenant (révocation des sessions) | P0 |
| T2-06 | Paramètres globaux, journal plateforme | P1 |
| T2-07 | Dashboard SuperAdmin (tenants, utilisateurs actifs, santé des jobs) | P1 |
| T2-08 | Accès *break-glass* avec approbation client | P2 |

### EPIC T3 — IAM & sécurité (Phase 4)

| ID | Story | Prio |
|---|---|---|
| T3-01 | Login, Argon2id, verrouillage, messages génériques, historique de connexions | P0 |
| T3-02 | JWT EdDSA + rotation de clés ; refresh tokens rotatifs avec détection de rejeu | P0 |
| T3-03 | Sessions : liste, révocation, déconnexion globale | P0 |
| T3-04 | MFA TOTP + codes de secours ; MFA imposé par rôle | P0 |
| T3-05 | Politique de mot de passe par tenant ; réinitialisation sécurisée | P0 |
| T3-06 | Registre des permissions, rôles système/personnalisés, attributions datées | P0 |
| T3-07 | ScopeCompiler (périmètres ABAC → `where`), FieldFilter (classes C0–C3) | P0 |
| T3-08 | Capability set pour le frontend ; masquage des menus | P0 |
| T3-09 | Chiffrement d'enveloppe + index aveugles | P0 |
| T3-10 | Audit complet + scellement par blocs + vérificateur | P0 |
| T3-11 | Délégations | P1 |
| T3-12 | Ré-authentification pour actions critiques | P1 |
| T3-13 | Suite de tests ISO-* et PERM-* exhaustive | P0 |

### EPIC T4 — Moteurs & Builder (Phase 5)

| ID | Story | Prio |
|---|---|---|
| T4-01 | `expression-engine` : grammaire, liste blanche, decimal.js, limites, trace, vérification de types | P0 |
| T4-02 | `workflow-engine` : nœuds, transitions, conditions, parallélisme, résolution des validateurs | P0 |
| T4-03 | Module workflow : versions, publication immuable, instances, tâches, SLA, relances, escalade | P0 |
| T4-04 | Workflow Builder visuel (React Flow) + simulation d'un parcours | P0 |
| T4-05 | Champs personnalisés sur entités standard (validation, sensibilité, index) | P0 |
| T4-06 | Form Builder (dnd-kit) : sections, onglets, conditions, validations, prévisualisation, publication versionnée | P0 |
| T4-07 | Menu Builder (cibles autorisées uniquement) | P1 |
| T4-08 | Table Builder contrôlé (entités personnalisées, relations, permissions) | P1 |
| T4-09 | Couche sémantique + Query Builder + exports + programmation | P1 |
| T4-10 | Page/Interface Builder (cartes, listes, onglets) | P2 |

### EPIC T5 — Modules RH (Phase 6) — stories structurantes

| ID | Story | Prio |
|---|---|---|
| T5-01 | Organisation à date : versions, CTE « as of », table de fermeture, détection de cycles | P0 |
| T5-02 | Organigramme interactif (structures / personnes) | P0 |
| T5-03 | Dossier collaborateur : personne/emploi/affectation, historisation, timeline | P0 |
| T5-04 | Matricule paramétrable par société (séquence transactionnelle) | P0 |
| T5-05 | Import de masse collaborateurs/organisation (simulation, rapport d'erreurs, reprise) | P0 |
| T5-06 | Contrats : types, renouvellement, avenants, alertes d'échéance, génération DOCX/PDF | P0 |
| T5-07 | Mouvements avec `change_set`, workflow, application datée transactionnelle | P0 |
| T5-08 | Départs : motifs par pays, checklist, désactivation des accès | P0 |
| T5-09 | GED : upload sécurisé, antivirus, types, confidentialité, expiration | P0 |
| T5-10 | Congés : calcul de durée serveur, ledger, acquisitions/reports (jobs), calendrier d'équipe | P0 |
| T5-11 | ATS : pipeline paramétrable (Kanban), entretiens, proposition, conversion candidat → collaborateur | P1 |
| T5-12 | Formation : catalogue, sessions, demandes avec motif, plan, budget, évaluations à chaud/froid | P1 |
| T5-13 | Performance : campagnes, objectifs pondérés, formulaires par population, PDI | P1 |
| T5-14 | Talents : 9-box, successions, postes critiques, vue 360° | P1 |
| T5-15 | Paie : périodes, variables, runs par lots, contrôle, validation SoD, clôture immuable, bulletins, explication | P0 (J5) |
| T5-16 | Paie : rétroactivité, rappels, annulation contrôlée, exports comptable/bancaire | P1 |
| T5-17 | Pack paie Maroc paramétré + jeu de cas de test validés par un expert | P0 (J5) |
| T5-18 | Temps : horaires, pointage, anomalies, heures sup → variables de paie | P1 |

### EPIC T6 — Reporting & UX transverse (Phases 5c/7)

| ID | Story | Prio |
|---|---|---|
| T6-01 | Recherche globale (pg_trgm) respectant périmètres | P0 |
| T6-02 | Centre de tâches unifié | P0 |
| T6-03 | Notifications in-app + e-mail (modèles multilingues) | P0 |
| T6-04 | DataTable générique : pagination serveur, tri, filtres avancés, vues sauvegardées, export | P0 |
| T6-05 | Dashboards par espace (indicateurs standard) | P1 |
| T6-06 | Favoris, historique de navigation, aide contextuelle | P2 |

### EPIC T7 — Industrialisation (Phase 8)

| ID | Story | Prio |
|---|---|---|
| T7-01 | Tests de charge k6 (50 000 collaborateurs, 500 utilisateurs) + optimisation | P0 |
| T7-02 | Paie volumineuse (10 000 bulletins) : parallélisme, reprise | P0 |
| T7-03 | Pentest + correction ; ZAP en CI | P0 |
| T7-04 | Sauvegarde WAL / PITR ; restauration automatisée testée | P0 |
| T7-05 | `migrate-all` (bases dédiées) ; bascule partagé → dédié | P1 |
| T7-06 | Monitoring : dashboards Grafana, alertes | P1 |
| T7-07 | Documentation utilisateur par espace + documentation développeur | P0 |

## 5. Risques projet

| Risque | Probabilité | Impact | Mitigation |
|---|---|---|---|
| Sous-estimation de la paie multi-pays | Élevée | Élevé | Moteur générique dès la Phase 2 ; un seul pack pays (MA) en V1 ; expert paie mobilisé ; paie parallèle avant bascule |
| Builder trop ambitieux → dette | Moyenne | Élevé | Métadonnées strictement typées ; périmètre progressif ; Table/Page Builder après les modules RH |
| Fuite inter-tenant | Faible | Critique | 4 couches de défense + tests automatisés bloquants en CI |
| Performance des requêtes « à date » et ABAC | Moyenne | Moyen | Index partiels, table de fermeture, tests de charge dès J3 |
| Interprétation réglementaire erronée | Moyenne | Élevé | Statut `TO_VALIDATE` obligatoire, références légales, validation par expert local |
| Dérive du périmètre | Élevée | Moyen | Jalons avec critères de sortie, backlog priorisé P0/P1/P2 |
