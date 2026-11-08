# 13 — Rapport de fin de Phase 4 : authentification et sécurité des utilisateurs clients

> Date : 2026-11-06 — Statut : **validée**, complétée par la réinitialisation du mot de passe par l'administrateur (§9).

---

## 1. Synthèse

Les utilisateurs des clients disposent désormais de leur propre espace : activation du compte depuis le lien d'invitation, connexion par espace (identifiant du tenant) avec double authentification selon la politique du client, session sécurisée, « Mon compte ». L'administrateur client gère ses utilisateurs, ses rôles (matrice de permissions), les attributions datées et limitées par périmètre, la politique de sécurité, et consulte le journal d'audit. L'autorisation combine **RBAC** (permission contrôlée sur chaque route) et **ABAC** (périmètres TENANT / pays / société appliqués aux données), avec séparation des tâches et anti-escalade. **265 tests automatisés** sont verts, dont 19 tests E2E dans un navigateur réel.

## 2. Livrables

| Exigence | Réalisation | Vérification |
|---|---|---|
| Activation du compte invité | Page `/{langue}/activation` : lien vérifié sans être consommé, mot de passe conforme à la politique du tenant, lien à usage unique (même en cas de requêtes simultanées), fragment effacé de la barre d'adresse | Intégration + E2E |
| Connexion des utilisateurs clients | `/{langue}/login` : espace + e-mail + mot de passe → MFA (enrôlement par QR code ou vérification, codes de secours) → application ; dernier espace mémorisé sur le navigateur | Intégration (12 tests) + E2E |
| Politique de sécurité par tenant | Longueur minimale, historique des mots de passe, seuil et durée de verrouillage, inactivité, durée de session, MFA pour les rôles privilégiés ou pour tous — **appliqués réellement** à la connexion, à l'activation et au changement de mot de passe | Intégration + E2E |
| Tenant suspendu / archivé | Connexion refusée (après identifiants valides uniquement), **chaque requête** refusée, renouvellement de session refusé ; réactivation immédiate | Intégration |
| RBAC | 16 permissions, contrôlées route par route par le garde global ; matrice des 10 rôles système ; rôles personnalisés (création, matrice, duplication, suppression s'ils n'ont jamais été attribués) | Unitaires + intégration + E2E |
| ABAC | Attributions datées avec périmètres ; TENANT, pays et société **appliqués** (démonstration : liste des sociétés) ; les autres types sont enregistrables mais n'accordent rien (échec fermé, ADR-041) ; administration et audit réservés au périmètre TENANT (ADR-039) | Unitaires + intégration |
| Séparation des tâches / anti-escalade | Aucune action sur ses propres droits ou sa propre sécurité ; on ne délègue que ce que l'on détient ; on n'agit pas sur un compte plus puissant que soi ; dernier administrateur protégé (ADR-040) | Intégration + E2E |
| Espace administrateur client | Utilisateurs (invitation avec quota de licence, nouveau lien, révocation, modification, désactivation, réactivation, déverrouillage, réinitialisation MFA, fermeture des sessions), rôles, attributions, politique, journal d'audit, sociétés | Intégration + E2E |
| Mon compte | Changement de mot de passe (historique, autres sessions fermées), enrôlement MFA volontaire, sessions actives (fermeture unitaire ou de toutes les autres) | Intégration |
| Navigation selon les droits | Menu, accueil et actions affichés selon les permissions effectives ; accès direct à une page non autorisée : message explicite (et refus de l'API) | E2E |
| Isolation inter-tenant (ISO-05) | Balayage des routes avec une session du tenant B sur les identifiants du tenant A : lectures 404, écritures jamais réussies, listes sans données de A, données de A **inchangées** ; jeton d'accès falsifié rejeté | Intégration |

## 3. Sécurité mise en œuvre

| Mesure | Détail |
|---|---|
| Jetons opaques | Rafraîchissement, défis MFA : `<tenantId>.<aléa 256 bits>`, seul le SHA-256 est stocké ; le contexte RLS est positionné **avant** la recherche (ADR-037) |
| Sessions | JWT EdDSA d'audience `ghr-tenant`, 10 min ; rafraîchissement rotatif (réutilisation ⇒ révocation de la session) ; inactivité et durée maximale issues de la politique du tenant ; vérification en base à chaque requête |
| Cloisonnement des espaces | Cookies, audiences et CSRF distincts entre éditeur et clients (ADR-038), vérifiés par test |
| Énumération | Réponse identique pour un espace inconnu, un compte inconnu, un mauvais mot de passe ou un compte verrouillé ; temps de réponse constant |
| Secrets MFA | Chiffrés AES-256-GCM avec un contexte propre au compte ; secret « en attente » stable (correctif Phase 3 appliqué d'emblée) ; anti-rejeu |
| Capacités | Droits effectifs recalculés (cache 60 s, invalidé immédiatement à chaque modification de rôle ou d'attribution sur l'instance) |
| Base de données | 5 nouvelles tables tenant, toutes sous RLS forcée ; `ghr_platform` n'a accès ni aux sessions, ni aux jetons, ni aux secrets MFA (6 tests en base) |
| Navigateur | **CSP stricte à nonce** : plus aucun script inline arbitraire autorisé (ADR-043), vérifiée par l'E2E |
| Audit | Connexions, échecs, verrouillages, rejeux de jeton, changements de mot de passe, MFA, invitations, rôles, attributions, politique : journal append-only du tenant |

## 4. Tests automatisés

| Package | Unitaires | Intégration | E2E |
|---|---|---|---|
| `@ghr/database` | 9 | 55 (RLS des nouvelles tables, privilèges sur les secrets) | — |
| `@ghr/api` | 64 (capacités RBAC/ABAC…) | 78 (+30 : authentification client, IAM, séparation des tâches, ISO-05) | — |
| `@ghr/worker` | 2 | 4 | — |
| `@ghr/web` | 24 (client API par espace, CSP, traductions) | — | — |
| `@ghr/contracts`, `@ghr/server-kit` | 10 | — | — |
| `@ghr/e2e` (Chromium) | — | — | 19 (+10 : parcours client complet, FR et AR/RTL) |
| **Total** | **109** | **137** | **19** |

Vérifications complètes : build, lint, typecheck, tests, dépendances (`depcruise`), formatage ; OpenAPI régénéré (63 chemins, `docs/api/openapi.json`).

## 5. Incidents et corrections (transparence)

| Sujet | Constat | Correction |
|---|---|---|
| Activation en mode développement | Détecté en relecture avant exécution : l'effet React rejoué (StrictMode) aurait lu un fragment déjà effacé et affiché « lien invalide » | Lien lu une seule fois (référence) |
| Message d'erreur trompeur | Supprimer un rôle encore attribué renvoyait `CONFLICT`, traduit « Cet élément existe déjà » | Code `INVALID_STATE_TRANSITION` + détail |
| Encodage | Une substitution faite avec PowerShell 5.1 avait mal réencodé les accents d'un fichier (commentaires) ; détecté par le lint | Fichier réparé, contrôle de l'ensemble du code (aucun autre cas) |
| Outillage | `next dev` (E2E) réécrivait `tsconfig.json` ; dependency-cruiser analysait le dossier de build E2E | `tsconfig.dist.json` dédié aux builds séparés ; exclusion corrigée |
| Avertissement `pg` | « client.query() when the client is already executing a query » : émis par le moteur interne de Prisma 7.10 (requêtes de relations en parallèle dans une transaction) ; les requêtes restent sérialisées et correctes | **Non corrigé** (code tiers) : à suivre lors des mises à jour de Prisma, bloquant avant `pg@9` |

## 6. Non encore intégré

| Élément | Prévu |
|---|---|
| **Envoi des invitations par e-mail** : le lien d'activation est affiché une fois et doit être transmis manuellement (l'événement `User.Invited` est déjà émis) | Module Notifications |
| Libre-service « mot de passe oublié » (le lien émis par l'administrateur est livré, §9) | Module Notifications (envoi d'e-mails) |
| Périmètres établissement, unité, managers, soi-même : enregistrables, sans effet | Phase 6 (données RH) |
| Choix des sociétés dans l'attribution : 100 premières sociétés proposées | Recherche à ajouter avec le module Organisation |
| SSO (SAML / OIDC), clés d'API, double validation des attributions privilégiées | Ultérieur |
| Backlog EPIC T3 (docs/09) : filtrage des champs par sensibilité C0–C3 (T3-07), chiffrement d'enveloppe et index aveugles (T3-09), délégations (T3-11) — utiles avec les données RH. Les autres (T3-02, T3-10, T3-12) sont livrés (§10) | Phase 6 (décision du 2026-11-06) |
| Scellement du journal d'administration de l'éditeur (`platform_audit_logs`) : en ajout seul, empreinte par ligne, mais non scellé par blocs | Phase 8 |
| Docker et CI | Mis à jour, **toujours non exécutés** (Docker et git absents du poste) |

## 7. À faire de votre côté

1. Redémarrer votre `pnpm dev` (je ne l'ai pas arrêté) pour charger le nouveau code.
2. La base `ghr_dev` est à jour : migration appliquée et `pnpm db:seed` exécuté (opération idempotente) pour attribuer leurs permissions aux rôles système des tenants existants.
3. Essai : dans la console SuperAdmin, ouvrez le tenant de démonstration « atlas » → onglet Administrateurs → Inviter ; ouvrez le lien d'activation, choisissez un mot de passe, puis connectez-vous sur http://localhost:3000/fr/login avec l'identifiant d'espace `atlas` (la MFA sera demandée : rôle privilégié).

## 8. Décision

Proposition acceptée : lien de réinitialisation émis par l'administrateur, livré en complément (§9). Le libre-service « mot de passe oublié » suivra avec l'envoi d'e-mails.

## 9. Complément : réinitialisation du mot de passe par l'administrateur (ADR-044)

| Élément | Réalisation |
|---|---|
| Émission | Fiche utilisateur → « Lien de réinitialisation du mot de passe » (permission `iam.user:reset_password`, comptes actifs ou verrouillés) ; lien affiché une seule fois, valable 24 h ; un nouveau lien annule le précédent |
| Règles | Interdit sur son propre compte (« Mon compte » sert à cela) et sur un compte plus puissant que soi ; le mot de passe actuel reste valable jusqu'à l'usage du lien |
| Usage | Page `/{langue}/reset-password` : politique et historique du tenant appliqués, **toutes les sessions fermées**, verrouillage levé ; la double authentification **reste exigée** à la connexion |
| Données | Migration `20261106144208_password_reset` : colonne `purpose` (`ACTIVATION` / `PASSWORD_RESET`) sur `user_invitations` ; un lien d'un type ne vaut jamais pour l'autre ; l'état d'invitation affiché ne tient compte que des activations |
| Défaut corrigé | Révélé par l'E2E : la fiche utilisateur pouvait afficher un état périmé (cache de 10 s) et donc proposer des actions inadaptées ; elle est désormais relue à chaque ouverture |

**Tests après complément : 268** — 109 unitaires, 139 d'intégration (+2 : parcours complet, refus et révocation du lien précédent ; route ajoutée au balayage ISO-05 et aux contrôles anti-escalade), 20 E2E (+1 : émission du lien, nouveau mot de passe, reconnexion). OpenAPI : 66 chemins.

## 10. Compléments de sécurité (backlog T3, décision du 2026-11-06)

| Élément | Réalisation | Vérification |
|---|---|---|
| **Rotation des clés de signature** (T3-02, ADR-045) | Clé courante + clés précédentes acceptées en vérification, choix par `kid` ; script `infra/scripts/rotate-jwt-key.mjs` puis `--prune` ; aucune session fermée | 3 tests unitaires ; script éprouvé sur un fichier temporaire |
| **Scellement du journal d'audit** (T3-10, ADR-046) | Empreinte canonique unique pour tous les écrivains (correction : les deux écrivains existants hachaient des champs différents, rendant toute vérification impossible) ; sceaux chaînés posés par le worker toutes les 5 min ; vérificateur dans l'API et bouton « Vérifier l'intégrité » sur la page du journal | 5 tests unitaires, 3 tests d'intégration API (dont falsifications par le propriétaire des tables : ligne modifiée, ligne supprimée, sceau retiré), 2 tests worker, E2E |
| **Ré-authentification** (T3-12, ADR-047) | Actions critiques (politique, rôles, attributions, désactivation, MFA, lien de réinitialisation ; côté éditeur : suspension, archivage, révocation de licence, paramètres) : authentification de moins de 5 min, sinon fenêtre de confirmation et rejeu automatique | 3 tests d'intégration (deux espaces), 2 tests unitaires du client web, E2E |

Défauts révélés et corrigés pendant ces travaux :
- les deux points d'écriture du journal d'audit ne produisaient pas des empreintes recalculables ; les lignes existantes sont marquées `hash_version = 1` et contrôlées par leur sceau ;
- **risque de fausses alertes** : la coupure de scellement est prise sur l'horloge de la base, et non sur celle du serveur applicatif ; l'exigence de synchronisation horaire (NTP) des serveurs est documentée ;
- un test du relais Outbox dépendait d'une file vide alors que la base de test est partagée : il vide désormais la file avant chaque cas.

**Tests après compléments : 287** — 119 unitaires, 147 d'intégration, 21 E2E. OpenAPI : 69 chemins.
