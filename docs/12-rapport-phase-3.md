# 12 — Rapport de fin de Phase 3 : espace SuperAdmin

> Date : 2026-11-06 — Statut : **livré, en attente de validation** avant la Phase 4 (authentification et sécurité des utilisateurs clients).

---

## 1. Synthèse

L'éditeur dispose d'un espace SuperAdmin complet et sécurisé : connexion avec double authentification obligatoire, gestion des clients, provisioning atomique des tenants, licences, modules, invitation des administrateurs clients, paramètres globaux, journal d'administration infalsifiable et tableau de bord. Toutes les données affichées sont réelles. **205 tests automatisés** sont verts, dont 9 tests E2E dans un navigateur réel.

## 2. Livrables (cahier des charges §23 — Phase 3)

| Exigence | Réalisation | Vérification |
|---|---|---|
| Connexion SuperAdmin | Identifiants → MFA TOTP **obligatoire** (enrôlement par QR code, 10 codes de secours) → remplacement du mot de passe initial → session | Intégration (16 tests) + E2E |
| Dashboard | Clients, tenants par statut, licences arrivant à échéance (30 j), activité récente, échecs de connexion 24 h | Intégration + E2E |
| Gestion des clients | Création, modification, recherche, pagination, désactivation (refusée s'il reste des tenants actifs) | Intégration + E2E |
| Gestion des licences | Ajout, modification, révocation, licence « en cours », quota d'utilisateurs appliqué aux invitations | Intégration |
| Gestion des modules | Catalogue, activation par tenant avec contrôle des dépendances (dans les deux sens), modules socle protégés | Unitaires (règles pures) + intégration + E2E |
| Gestion des administrateurs clients | Invitation (lien affiché une fois), nouveau lien, révocation, état des invitations | Intégration + E2E |
| Paramètres globaux | Registre fermé de 7 paramètres validés (contrat partagé web/API), effet réel sur les nouveaux tenants | Intégration |
| Audit | Journal d'administration append-only (trigger, privilèges, empreinte SHA-256 par ligne), filtres, détail avant/après ; les opérations de l'éditeur sont aussi tracées dans le journal **du tenant** | Base + intégration + E2E |
| Cycle de vie des tenants | Provisioning en une transaction, suspension (motif obligatoire), réactivation, archivage définitif | Intégration + E2E |

## 3. Sécurité mise en œuvre

| Mesure | Détail |
|---|---|
| Mots de passe | Argon2id (m = 19 MiB, t = 2, p = 1) ; politique NIST (≥ 14 caractères pour l'éditeur, liste noire, pas de nom du compte) ; temps de réponse constant pour un compte inconnu |
| Brute force | Verrouillage après 5 échecs (15 min) ; limite de débit dédiée aux routes d'authentification (10/min/IP) ; messages identiques quel que soit l'état du compte |
| MFA | TOTP RFC 6238 (validé par les vecteurs officiels), secret chiffré AES-256-GCM lié au compte, anti-rejeu par pas de temps, défi invalidé après 5 codes erronés |
| Sessions | JWT EdDSA 10 min ; jeton de rafraîchissement opaque **rotatif** (réutilisation ⇒ révocation de la session) ; inactivité 30 min ; session vérifiée en base à chaque requête ; cookies `HttpOnly`, `Secure`, `SameSite=Strict`, chemins restreints |
| CSRF | Jeton lié à la session par HMAC, exigé sur toute écriture |
| Autorisation | Garde global « deny by default » ; rôle `SUPPORT` en lecture seule (contrôle serveur) |
| Cloisonnement en base | `ghr_platform` sans aucun accès RH ni aux empreintes de mots de passe ; `ghr_app` sans accès aux comptes ni au journal de l'éditeur (ADR-030, tests en base) |
| Invitations | Jeton dans le fragment d'URL, seul son hash est stocké, absent des événements et des journaux |

## 4. Tests automatisés

| Package | Unitaires | Intégration | E2E |
|---|---|---|---|
| `@ghr/database` | 9 | 49 (RLS, FK composites, privilèges des 5 rôles, audit, fuseau horaire) | — |
| `@ghr/api` | 58 (TOTP, chiffrement, JWT, mots de passe, règles tenants…) | 46 (authentification, administration, socle) | — |
| `@ghr/worker` | 2 | 4 | — |
| `@ghr/web` | 18 (client API, traductions, statut) | — | — |
| `@ghr/contracts`, `@ghr/server-kit` | 10 | — | — |
| `@ghr/e2e` (Chromium) | — | — | 9 (parcours SuperAdmin complet, FR et AR/RTL) |
| **Total** | **97** | **99** | **9** |

Les tests ont détecté et fait corriger 4 défauts réels (§5).

## 5. Incidents et corrections (transparence)

| Sujet | Constat | Correction |
|---|---|---|
| **Horodatages décalés d'1 h** | Sur un serveur PostgreSQL en Europe/Paris, l'adaptateur Prisma écrivait les dates sans fuseau : décalage d'une heure avec `now()` | Sessions forcées en UTC + test de régression (qui échoue bien sans le correctif). ⚠️ Les horodatages écrits **avant** le correctif dans `ghr_dev` restent décalés (données de démonstration uniquement) |
| Migration 0003 | Non rejouable sur une base vierge (fonction SQL validée à la création) | Fonction passée en PL/pgSQL ; empreinte de la migration réalignée dans `ghr_dev` et `ghr_test` (**aucune donnée supprimée** : Prisma refuse à juste titre un `migrate reset` lancé par un agent) |
| Privilèges `ghr_platform` | Prisma insère les colonnes à valeur par défaut : provisioning refusé (42501) | Migration 0005 (sans toucher à la 0004 déjà appliquée) |
| **Code Google Authenticator refusé** (signalé par l'utilisateur) | L'étape d'enrôlement régénérait le secret à chaque appel ; la double exécution des effets React en développement ou une nouvelle tentative de connexion désynchronisait le QR code affiché et le secret enregistré | Secret « en attente » créé une seule fois (écriture conditionnelle) puis toujours renvoyé ; effet web stabilisé ; 2 tests de régression (échouaient avant le correctif) |
| Tests web / build bloqués | Smart App Control (Windows 11) bloque le binaire natif récent de Tailwind 4.3.4 ; le repli WebAssembly boucle indéfiniment | Tailwind figé en 4.2.4, dont le binaire est accepté (ADR-035) ; tests unitaires sans PostCSS |
| Traductions | Clés contenant des points et collision `login.password` (détectées par l'E2E) ; code `TENANT_SUSPENDED` non traduit (détecté par le test de parité) | Clés renommées ; tests de parité renforcés |

## 6. Non encore intégré

| Élément | Prévu |
|---|---|
| Page d'activation du compte invité, connexion des utilisateurs clients, envoi des invitations par e-mail | Phase 4 |
| Catalogue de permissions rattaché aux rôles système (les 10 rôles sont créés, sans permissions) | Phase 4 |
| Blocage effectif des utilisateurs d'un tenant suspendu (le statut est géré ; le contrôle s'appliquera à la connexion tenant) | Phase 4 |
| Accès support « break-glass », gestion des comptes éditeur depuis l'interface (CLI uniquement) | Ultérieur (S) |
| Docker et CI | Mis à jour, **toujours non exécutés** (Docker et git absents du poste) |

## 7. À faire de votre côté

1. Créer votre compte SuperAdmin (mot de passe temporaire affiché une seule fois) :
   ```powershell
   pnpm --filter @ghr/api build
   pnpm --filter @ghr/api platform:user -- create --email vous@exemple.ma --name "Votre nom"
   ```
   puis ouvrir http://localhost:3000/fr/platform et suivre l'enrôlement MFA.
2. Votre `pnpm dev` était en cours d'exécution pendant mon travail : je ne l'ai pas arrêté. Redémarrez-le pour charger proprement les nouvelles variables de `.env` (clés générées automatiquement) et le nouveau code.
3. Optionnel : `pnpm db:reset` puis `pnpm db:seed` pour repartir d'une base de développement aux horodatages exacts (supprime les données de `ghr_dev`).
