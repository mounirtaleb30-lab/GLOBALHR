# GLOBAL HR PLATFORM — Dossier de conception

> **Phase 1 (conception)** : validée le 2026-11-05.
> **Phase 2 (socle technique)** : validée — [rapport](11-rapport-phase-2.md).
> **Phase 3 (espace SuperAdmin)** : livrée — voir le [rapport de Phase 3](12-rapport-phase-3.md), en attente de validation.
>
> Guides : **[mode opératoire (utilisateurs, par profil)](guides/utilisateur/README.md)** · [installation locale](guides/installation-locale.md) · [développeur](guides/developpeur.md) · Spécification API : [api/openapi.json](api/openapi.json)

## 1. Sommaire des livrables

| # | Document | Contenu |
|---|---|---|
| 01 | [Vision produit & cahier des charges](01-vision-produit.md) | Vision, personas, principes, exigences fonctionnelles et non fonctionnelles, hors périmètre |
| 02 | [Cartographie fonctionnelle](02-cartographie-fonctionnelle.md) | Couches de modules, graphe de dépendances, matrice modules × fonctionnalités (MVP / V1.x / V2), processus de bout en bout |
| 03 | [Architecture technique](03-architecture-technique.md) | Monolithe modulaire, choix NestJS, vues C4, stack justifiée, Clean Architecture, pipeline de requête, Outbox, moteurs (expressions, workflow, paie, Builder, reporting), i18n, observabilité |
| 04 | [Architecture multi-tenant](04-architecture-multi-tenant.md) | 4 niveaux, défense en profondeur, RLS, FK composites, rôles PostgreSQL, base dédiée, cycle de vie, tests d'isolation |
| 05 | [Rôles & permissions](05-roles-permissions.md) | Modèle RBAC + ABAC, périmètres, classes de sensibilité, SoD, rôles par défaut, matrice rôles × modules |
| 06 | [Modèle de données](06-modele-donnees.md) | Conventions, historisation, MCD, modèle logique par domaine (diagrammes ER), DDL de référence, indexation |
| 07 | [Stratégie de sécurité](07-strategie-securite.md) | Zero Trust, STRIDE, authentification, chiffrement, fichiers, API, audit, conformité (RGPD / loi 09-08), OWASP |
| 08 | [Structure du projet & standards](08-structure-projet.md) | Monorepo, structure des modules, règles de dépendance, standards, conventions et ressources de l'API REST |
| 09 | [Roadmap & backlog](09-roadmap-backlog.md) | Dépendances, Gantt indicatif, jalons, backlog technique par epic, risques |
| 10 | [Stratégie de tests](10-strategie-tests.md) | Pyramide, couverture, tests paie / workflow / sécurité, critères d'acceptation par module |
| ADR | [Registre des décisions](adr/README.md) | 34 décisions d'architecture argumentées (8 issues de la Phase 2, 7 de la Phase 3) |
| 11 | [Rapport de Phase 2](11-rapport-phase-2.md) | Livrables, tests, écarts, éléments non encore intégrés |
| 12 | [Rapport de Phase 3](12-rapport-phase-3.md) | Espace SuperAdmin : livrables, sécurité, tests, incidents corrigés |
| Guides | [Installation locale](guides/installation-locale.md), [Développeur](guides/developpeur.md) | Installation, exploitation, règles de contribution |
| Mode opératoire | [Guides utilisateurs par profil](guides/utilisateur/README.md) | SuperAdmin, administrateur client, RH, paie, formation, recrutement, manager, collaborateur, auditeur, pages publiques, exploitation |

### Correspondance avec les 20 livrables attendus (§22 du cahier des charges)

| Livrable | Où | Statut |
|---|---|---|
| 1. Vision produit | 01 | ✅ |
| 2. Cahier des charges fonctionnel | 01 §3 + 02 | ✅ (synthèse ; détail par écran affiné module par module en Phase 6) |
| 3. Cartographie des modules | 02 | ✅ |
| 4. Matrice rôles / permissions | 05 | ✅ |
| 5. Architecture technique | 03 | ✅ |
| 6. Architecture multi-tenant | 04 | ✅ |
| 7. Diagramme d'architecture | 03 §3-4 | ✅ |
| 8. Diagrammes UML | 02, 03, 04, 07 (séquence, états, composants) ; 06 (ER) | ✅ |
| 9. Modèle conceptuel de données | 06 §2 | ✅ |
| 10. Modèle logique | 06 §3 | ✅ |
| 11. Schéma relationnel PostgreSQL | 06 §4 (DDL de référence) | ✅ partiel — DDL complet généré en Phase 2 (Prisma + migrations SQL) |
| 12. Structure des dossiers | 08 | ✅ |
| 13. Spécification des API | 08 §5 + [api/openapi.json](api/openapi.json) | ✅ conventions + OpenAPI généré depuis le code (enrichi à chaque module) |
| 14. Stratégie de sécurité | 07 | ✅ |
| 15. Stratégie de tests | 10 | ✅ |
| 16. Roadmap | 09 | ✅ |
| 17. Backlog technique | 09 §4 | ✅ |
| 18. Guide d'installation locale | [guides/installation-locale.md](guides/installation-locale.md) | ✅ Phase 2 |
| 19. Documentation utilisateur | — | ⏳ Rédigée module par module (Phases 3 à 7) |
| 20. Documentation développeur | [guides/developpeur.md](guides/developpeur.md) + 03 + 08 | ✅ Phase 2 (enrichie à chaque phase) |

## 2. Synthèse des choix structurants

1. **Monolithe modulaire NestJS + worker BullMQ + Next.js**, en monorepo pnpm/Turborepo, schémas Zod partagés.
2. **Multi-tenant en base partagée** avec défense en profondeur : `tenant_id` issu du JWT, guards, **FK composites `(tenant_id, id)`**, **RLS PostgreSQL forcée** ; base dédiée possible par client sans changer le code.
3. **Personne ≠ emploi ≠ affectation**, tout est **historisé à date d'effet** avec contraintes d'exclusion anti-chevauchement.
4. **RBAC + ABAC** : permissions en catalogue fermé, périmètres compilés en filtres SQL, classes de sensibilité C0–C3 par champ.
5. **Moteurs purs et testables** (expressions, workflow, paie) ; aucune règle de paie codée en dur ; packs pays en configuration versionnée, **non déclarés conformes sans validation d'un expert**.
6. **Builder par métadonnées** : jamais de SQL ni de DDL produit par l'utilisateur.
7. **100 % local** : PostgreSQL, Redis, MinIO, ClamAV, Mailpit, Caddy sous Docker Compose (PostgreSQL natif également supporté).

## 3. Points soumis à votre validation

Les décisions ci-dessous ont été prises par défaut, avec leur justification dans les documents. Merci de confirmer ou d'amender :

| # | Point | Proposition par défaut |
|---|---|---|
| V1 | Framework backend | NestJS (ADR-002) |
| V2 | Ajout de Redis (files, rate limiting, cache) et MinIO (stockage S3) à la stack imposée | Oui, conteneurs locaux (ADR-011, ADR-016) |
| V3 | Langues de la V1 | Français, anglais, arabe (RTL) |
| V4 | Premier pack pays de paie | Maroc uniquement en V1 ; un expert paie Maroc devra valider les règles |
| V5 | Ordre de livraison du Builder | Workflow + champs/formulaires avant les modules RH ; Table/Page/Query Builder ensuite (ADR-019) |
| V6 | Périmètre MVP (jalons J3–J4) | Organisation, collaborateurs, contrats, mouvements, départs, GED, congés, portails, workflow |
| V7 | Salaires non chiffrés au niveau applicatif (protégés par droits C3, RLS, audit, chiffrement disque) | Oui (ADR-009) |
| V8 | SuperAdmin sans accès par défaut aux données RH (accès support uniquement sur autorisation du client) | Oui |
| V9 | CI cible | GitHub Actions (GitLab CI possible) |
| V10 | Environnement de développement | Windows + Docker Desktop (scripts PowerShell **et** Bash fournis) |

## 4. Prochaine étape — Phase 2 (après validation)

Livrables de la Phase 2 : monorepo initialisé, applications `api` / `worker` / `web` démarrables, schéma Prisma initial (plateforme, IAM, organisation) avec migrations RLS, Docker Compose complet, gestion des erreurs, logs, Swagger, socle de tests (dont les méta-tests d'isolation ISO-01/02/03), CI, scripts d'installation et de sauvegarde, **guide d'installation locale**.
