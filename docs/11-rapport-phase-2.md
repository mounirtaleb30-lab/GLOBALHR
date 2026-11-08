# 11 — Rapport de fin de Phase 2 : socle technique

> Date : 2026-11-05 — Statut : **livré, en attente de validation** avant la Phase 3 (SuperAdmin).

---

## 1. Synthèse

Le socle démarre localement d'une seule commande (`pnpm dev`) sur PostgreSQL 18 installé localement. L'isolation multi-tenant est **effective en base** : RLS forcée, clés étrangères composites, rôles PostgreSQL à moindre privilège. Elle est vérifiée par des tests automatiques. Aucun écran ne présente de donnée fictive : la seule page web affiche l'état réel de la plateforme.

## 2. Livrables de la Phase 2

| Exigence (cahier des charges §23) | État | Où |
|---|---|---|
| Structure Next.js | ✅ Vérifié (build de production, rendu FR/EN/AR, RTL) | `apps/web` |
| Structure Node.js (NestJS) | ✅ Vérifié | `apps/api`, `apps/worker` |
| PostgreSQL | ✅ Vérifié sur PostgreSQL 18.6 local | `infra/postgres/setup-roles.sql`, `infra/scripts/db-setup.*` |
| Prisma | ✅ Vérifié — 3 migrations versionnées, aucune dérive schéma/migrations | `packages/database/prisma` |
| Docker | ⚠️ **Écrit, non testé** (Docker absent du poste) | `infra/docker/Dockerfile`, `infra/compose/docker-compose.yml` |
| Variables d'environnement | ✅ Vérifié — validation Zod au démarrage, `.env` généré avec secrets aléatoires | `.env.example`, `*/config/*` |
| Gestion des erreurs | ✅ Vérifié — RFC 9457, aucune fuite technique | `apps/api/src/core/errors` |
| Logs | ✅ Vérifié — JSON, corrélation `X-Request-Id`, masquage des secrets | `packages/server-kit/src/logger.ts` |
| Documentation Swagger | ✅ Vérifié — `/api/docs`, export versionné | `docs/api/openapi.json` |
| Tests | ✅ 95 tests automatisés verts | cf. §3 |
| Démarrage local | ✅ Vérifié — `pnpm dev`, web + API + worker | `docs/guides/installation-locale.md` |
| Scripts d'installation / sauvegarde / restauration | ✅ PowerShell vérifiés (sauvegarde → restauration → comparaison des données) ; ⚠️ versions Bash non exécutées | `infra/scripts` |
| CI | ⚠️ **Écrite, non exécutée** (pas de dépôt git ni GitHub sur le poste) | `.github/workflows/ci.yml` |

## 3. Tests automatisés

| Package | Unitaires | Intégration (base `ghr_test` réelle) | Couverture principale |
|---|---|---|---|
| `@ghr/database` | 9 | 28 | **ISO-01** (RLS forcée sur toute table tenant), **ISO-02** (FK composites), **ISO-03** (sans contexte : 0 ligne), **ISO-04** (B ne lit, ne modifie, ne supprime ni n'insère rien chez A), privilèges des rôles, audit append-only (y compris pour le propriétaire), anti-chevauchement des périodes, contraintes de configuration |
| `@ghr/api` | 21 | 15 | Sondes, RFC 9457 (404, 413, JSON malformé, 500 opaque), validation stricte (champ `tenantId` injecté refusé), en-têtes de sécurité, corrélation, OpenAPI, limitation de débit (429) |
| `@ghr/worker` | 2 | 4 | Relais Outbox : livraison, absence d'abonné, nouvelle tentative avec délai croissant, abandon après N tentatives |
| `@ghr/contracts` | 7 | — | Pagination bornée, Problem Details, libellés i18n |
| `@ghr/server-kit` | 3 | — | Configuration sans fuite de secret, masquage des logs |
| `@ghr/web` | 6 | — | État de la plateforme (réponse 200/503, API injoignable, contrat invalide) |
| **Total** | **48** | **47** | **95** |

Vérifications complémentaires effectuées manuellement :
- démarrage simultané de l'API, du worker et du web ; appel de l'API via le proxy Next ;
- paquet autonome de l'API (`pnpm deploy`, étape clé du Dockerfile) exécuté hors monorepo ;
- cycle **sauvegarde → restauration → comparaison** : données identiques par tenant, RLS conservée ;
- test de mutation du méta-test ISO-01 : la désactivation de la RLS forcée sur une table est bien détectée.

## 4. Écarts par rapport à la conception (tous documentés)

| Sujet | Conception | Réalisé | Référence |
|---|---|---|---|
| TypeScript | « dernière version » | 6.0 au lieu de 7.0 (incompatibilités d'outillage) | ADR-020 |
| Prisma | « dernière version majeure » | 7.10 stable (8 encore en RC) | ADR-020 |
| Rôles PostgreSQL | `ghr_app` pour API et worker | `ghr_worker` dédié (relais Outbox) | ADR-021 |
| Files d'attente | BullMQ + Redis | Relais Outbox sur PostgreSQL ; BullMQ avec le premier traitement lourd | ADR-025 |
| Limitation de débit | Redis | En mémoire (instance unique) | ADR-025 |
| `audit_logs` | Partitionnée par mois | Non partitionnée (Phase 8) | ADR-026 |
| Compose | Redis, MinIO, ClamAV, Mailpit | Ajoutés avec leurs fonctionnalités | ADR-027 |
| Tests E2E Playwright | Socle de tests | Reportés à la Phase 3 (aucun parcours utilisateur avant la connexion) | — |

## 5. Non encore intégré (aucune simulation présentée comme fonctionnelle)

| Élément | Prévu en |
|---|---|
| Authentification, sessions, MFA, rôles et périmètres effectifs (le `RequestContext` est prêt, mais aucun tenant n'y est encore injecté) | Phase 4 (connexion SuperAdmin en Phase 3) |
| Rôle `ghr_platform` et écrans SuperAdmin | Phase 3 |
| Écriture du journal d'audit par l'application (la table et ses protections existent) | Phase 3 / 4 |
| CSP stricte à nonce côté web (CSP de base en place) | Phase 4 |
| Contrôle des cycles hiérarchiques indirects dans l'organisation (auto-parenté déjà interdite) | Phase 6 |
| Chiffrement intégré des sauvegardes, partitionnement de l'audit, monitoring Prometheus/Grafana | Phase 8 |

## 6. Points d'attention

- **Mot de passe PostgreSQL** : le mot de passe du superutilisateur transmis pour les tests n'est enregistré **nulle part** dans le dépôt ni dans `.env`. Les scripts le lisent dans `PGPASSWORD`. Changez-le s'il est utilisé ailleurs.
- **`.env`** contient les mots de passe générés des rôles applicatifs. Il est exclu du versionnement (`.gitignore`).
- **Git** n'est pas installé sur le poste : le projet n'est pas encore versionné. Recommandation : `git init` puis un premier commit avant la Phase 3.
- **Node.js 26** est installé ; Prisma affiche un avertissement non bloquant à l'installation. La cible de production reste **Node 24 LTS** (images Docker, CI).
- **pnpm** applique une politique de chaîne d'approvisionnement : `minimumReleaseAgeExclude` a été ajouté automatiquement pour `@swc/core` 1.16.22, publié trop récemment.

## 7. Prochaine étape proposée : Phase 3 (SuperAdmin)

Connexion SuperAdmin (Argon2id, MFA obligatoire), rôle `ghr_platform`, gestion des clients, tenants (provisioning transactionnel), licences et modules, administrateurs clients (invitation), paramètres globaux, journal d'administration, premiers tests E2E Playwright.
