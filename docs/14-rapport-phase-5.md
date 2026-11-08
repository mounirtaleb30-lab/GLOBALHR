# 14 — Rapport de fin de Phase 5 : moteurs et Builder no-code

> Date : 2026-11-07 — Statut : **validée** (2026-11-07).

---

## 1. Synthèse

La plateforme dispose désormais de ses deux **moteurs partagés** et des premières briques du **Builder no-code**.

- **Moteur d'expressions** (ADR-048) : il évalue de façon sûre et explicable les conditions et les calculs utilisés par les workflows, les champs calculés et les conditions d'affichage. Le même code tourne dans le navigateur et sur le serveur.
- **Workflows** (ADR-049) : moteur pur, concepteur visuel, simulation, versions publiées immuables, centre de tâches. Premier circuit en production : la **double validation des attributions de rôles privilégiés**.
- **Champs personnalisés et formulaire de fiche** (ADR-050) : définitions typées, champs calculés, validation identique côté web et côté serveur, mise en page versionnée avec sections conditionnelles.
- **Menu de navigation personnalisé** (ADR-051) : cibles limitées au catalogue des pages et à des liens HTTPS, filtré par le serveur selon les droits de chaque utilisateur.

Le Builder est un **module soumis à licence** (`builder`), activé par l'éditeur tenant par tenant.

**401 tests automatisés** sont verts, dont 25 E2E dans un navigateur réel. Ils étaient 287 en fin de Phase 4.

## 2. Livrables

| Story | Réalisation | Vérification |
|---|---|---|
| **T4-01** Moteur d'expressions | Package `@ghr/expression-engine` : analyse `jsep` convertie en arbre à liste blanche ; arithmétique décimale exacte ; 23 fonctions sans accès au temps ni au hasard ; typage vérifié avant toute exécution ; limites de taille et de complexité ; trace d'explication | 42 tests unitaires |
| **T4-02** Moteur de workflow | Package `@ghr/workflow-engine` : machine à états sans base ni horloge ; validation du graphe (22 types d'anomalies : début et fin, sorties, boucles, accessibilité…) ; branches parallèles et jonctions ; conditions ; simulation | 16 tests unitaires |
| **T4-03** Module workflow | Définitions, **brouillon unique**, versions publiées **immuables** (trigger) ; instances liées à leur version ; tâches et décisions ; historique en ajout seul. Validateurs par rôle ou utilisateur, demandeur et bénéficiaire exclus ; sans validateur : validateurs de repli, puis **refus** (jamais d'attribution arbitraire). Le délai (SLA) fixe l'échéance des tâches, affichée en retard le cas échéant | 7 tests d'intégration, tests d'immuabilité en base, E2E |
| **T4-04** Concepteur visuel | Concepteur React Flow : palette, liens, réglages des étapes, anomalies affichées en direct, simulation d'un parcours, publication et activation ; centre « Mes tâches » (approuver ou refuser avec commentaire) ; suivi des circuits | E2E (conception, publication, activation, refus faute de validateur) |
| **T4-05** Champs personnalisés | Types texte, nombre, date, oui/non, choix unique ou multiple, **calculé** ; clé et type immuables ; 100 champs par objet ; archivage sans perte de valeurs ; un champ utilisé par un calcul ne peut pas être archivé ; sensibilités C0/C1 ; **une seule règle de validation** construite à partir des définitions, partagée entre web et API | 13 tests unitaires (contrat), 5 tests d'intégration, E2E |
| **T4-06** Constructeur de formulaires | Sections ordonnées par glisser-déposer (dnd-kit, clavier compris) ; conditions d'affichage par section (moteur d'expressions, vérifiées en direct) ; champs non placés ; aperçu réactif ; brouillon, abandon, **publication immuable** sous ré-authentification ; contrôles avant publication (champ inconnu ou en double, condition invalide, champ obligatoire masquable ou non placé). Saisie sur la fiche utilisateur | 3 tests unitaires (API) + 3 (web), intégration, E2E (de la conception à la saisie) |
| **T4-07** Constructeur de menus (P1) | Groupes et entrées sur 2 niveaux ; pages du catalogue ou liens HTTPS ; libellés FR/EN/AR ; permission supplémentaire facultative, qui restreint sans jamais élargir ; retour au menu standard ; aperçu. Menu filtré **par le serveur** pour chaque utilisateur ; Accueil et Mon compte toujours présents | 12 tests unitaires, 4 tests d'intégration, 8 tests en base, E2E (administrateur et collaboratrice) |

## 3. Sécurité mise en œuvre

| Mesure | Détail |
|---|---|
| Expressions sans exécution de code | Ni `eval`, ni `Function`, ni accès aux prototypes, aux méthodes, à `this` ou aux tableaux ; une formule invalide est refusée **avant** d'être enregistrée ; aucune expression régulière libre (pas de ReDoS) |
| Licence | Garde `@RequiresModule('builder')` : `MODULE_DISABLED` même pour un administrateur ; activation par l'éditeur avec effet immédiat (cache invalidé) |
| Données dynamiques | Aucune instruction SQL ni DDL produite par le Builder ; valeurs dans une colonne JSON contrainte (objet) ; clés inconnues, calculées ou archivées refusées |
| Immuabilité | Versions publiées de workflow et de formulaire protégées par **trigger** ; index partiels « un seul brouillon » déclarés dans le schéma (voir §5) |
| Séparation des tâches | Personne ne valide sa propre demande ni une demande qui le concerne ; une attribution en attente de validation ne donne **aucun droit** |
| Menu | Cibles en catalogue fermé ; liens HTTPS sans identifiants, ouverts avec `noopener noreferrer` ; filtrage serveur (liens et permissions non divulgués aux utilisateurs non concernés) ; le menu n'accorde aucun accès, ce qui est vérifié par test |
| Base de données | Nouvelles tables sous RLS forcée ; contraintes CHECK et triggers (profondeur du menu, cohérence des cibles, immuabilité) indépendants de l'API |
| Ré-authentification | Publication d'un workflow et d'un formulaire, activation d'un workflow (ADR-047) |
| Audit | Création et modification de champs, publication de formulaire, modification et réinitialisation du menu, publication et activation de workflow, décisions |

## 4. Tests automatisés

| Package | Unitaires | Intégration | E2E |
|---|---|---|---|
| `@ghr/expression-engine` | 42 | — | — |
| `@ghr/workflow-engine` | 16 | — | — |
| `@ghr/contracts`, `@ghr/server-kit` | 28 (validation des champs, menu, URL) | — | — |
| `@ghr/database` | 14 | 66 (dont immuabilité, brouillon unique, cohérence du menu) | — |
| `@ghr/api` | 70 (dont contrôles de mise en page) | 102 (dont workflows, builder, menu) | — |
| `@ghr/worker` | 2 | 6 | — |
| `@ghr/web` | 30 (sections conditionnelles…) | — | — |
| `@ghr/e2e` (Chromium) | — | — | 25 (+4 : workflow, refus faute de validateur, paramétrage complet, menu) |
| **Total** | **202** | **174** | **25** |

Toutes les vérifications passent : build, lint, typecheck, tests, dépendances (`depcruise`) et formatage. L'OpenAPI est régénéré : 86 chemins (+17), dans `docs/api/openapi.json`.

## 5. Incidents et corrections (transparence)

| Sujet | Constat | Correction |
|---|---|---|
| **Index supprimé par une migration générée** | La migration du builder, générée par Prisma, contenait `DROP INDEX ux_workflow_versions_one_draft` : cet index partiel avait été écrit en SQL à la main et Prisma ne le connaissait pas. Le test d'intégrité en base l'a détecté avant toute livraison | Les deux index « un seul brouillon » sont déclarés dans le schéma (`@@unique … where`) ; la migration `20261107103000_restore_one_draft_indexes` le rétablit. L'écart entre la base et le schéma est désormais nul (contrôlé) |
| Concepteur de workflow | L'indicateur « modifications non enregistrées » ne revenait jamais à faux | Comparaison canonique avec la version enregistrée ; l'E2E vérifie qu'un ajout suivi d'une suppression laisse le bouton « Enregistrer » inactif |
| Notifications empilées | Un test E2E visait un message affiché deux fois | Le test vérifie l'état de l'écran plutôt que la notification |
| Avertissement `pg` | Émis par le moteur interne de Prisma 7.10 (voir Phase 4) | **Toujours ouvert** (code tiers), à suivre |

## 6. Écarts assumés et non encore intégré

| Élément | Prévu |
|---|---|
| **Relances et escalade à l'échéance** des tâches de workflow : le délai fixe l'échéance et le retard est affiché, mais **aucun rappel ni escalade automatique** n'est envoyé (les validateurs de repli servent quand personne n'est disponible au démarrage) | Module Notifications + traitement planifié |
| Étapes notification, attente et action ; validateurs hiérarchiques (manager) | Avec les modules correspondants (Phase 6) |
| Délégation des tâches de workflow (absence d'un validateur) | Avec les délégations T3-11 (Phase 6) |
| Champs personnalisés : objet Utilisateur uniquement ; un formulaire par objet ; sections sans **onglets** (prévus en T4-06) ; pas de types fichier ou utilisateur ; pas d'index de recherche | Fiche Collaborateur (Phase 6) ; onglets et autres types à la demande |
| Sensibilités C2/C3 des champs | Avec le filtrage par niveau T3-07 (Phase 6) |
| Menu : cibles « page personnalisée » et « rapport » | Avec le Page Builder (T4-10) et les rapports (T4-09) |
| T4-08 Table Builder, T4-09 Query Builder, T4-10 Page Builder (P1/P2) | Selon l'ordre de livraison ADR-019, après les premiers modules RH |
| Docker et CI | Mis à jour, **toujours non exécutés** (Docker et git absents du poste) |

## 7. À faire de votre côté

1. Redémarrez votre `pnpm dev` pour charger le nouveau code (je ne l'ai pas arrêté).
2. La base `ghr_dev` est à jour : migrations appliquées et `pnpm db:seed` exécuté. Les nouvelles permissions `builder.*` sont attribuées aux rôles système.
3. Pour essayer :
   1. Dans la console SuperAdmin, activez le module **Paramétrage no-code** du tenant « atlas » (onglet Modules).
   2. Connectez-vous en administrateur client.
   3. Menu **Paramétrage** :
      - onglet Champs : créez des champs ;
      - onglet Formulaire : créez une section conditionnelle, puis publiez ;
      - onglet Menu : réorganisez la navigation.
   4. Ouvrez la fiche d'un utilisateur pour la saisie.
   5. Les workflows se trouvent dans **Workflows** et **Mes tâches**.

## 8. Décision attendue

Validez-vous la Phase 5 ? Si oui, la Phase 6 (modules RH) commence avec les éléments reportés à cette phase :
- filtrage des champs par sensibilité (T3-07) ;
- chiffrement d'enveloppe (T3-09) ;
- délégations (T3-11) ;
- validateurs hiérarchiques ;
- extension des champs personnalisés à la fiche Collaborateur.
