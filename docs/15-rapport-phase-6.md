# 15 — Rapport de Phase 6 : modules RH (livraison par incréments)

> La Phase 6 (EPIC T5, docs/09) est découpée en incréments validés un à un, dans l'ordre du chemin critique :
> **6.1 Organisation** → 6.2 Dossier collaborateur (avec T3-07 filtrage par sensibilité, T3-09 chiffrement, périmètres « unité » et « managers ») → 6.3 Contrats, mouvements, départs (avec T3-11 délégations et validateurs hiérarchiques) → 6.4 GED → 6.5 Imports → puis Congés et les modules suivants.

---

## Incrément 6.1 — Organisation à date (T5-01, T5-02 pour les structures)

> Date : 2026-11-07 — Statut : **validé** (2026-11-07).

### 1. Synthèse

L'administrateur gère désormais :
- les **sociétés** (création, modification, fermeture et réouverture datées) ;
- leurs **établissements** et **centres de coûts** ;
- les **types d'unités** et leurs niveaux ;
- la **structure de chaque société à date d'effet** : on la consulte à n'importe quelle date (passée, présente ou planifiée) ; on la modifie par des changements datés, et l'historique reste complet ; on ferme des unités.

Les règles sont contrôlées **sur toute la période** touchée par un changement, et non à la seule date d'effet : un rattachement qui ne deviendrait cyclique que plus tard est refusé.

L'organigramme est interactif (zoom, déplacement, sélection) et doublé d'une arborescence accessible au clavier et aux lecteurs d'écran.

**420 tests automatisés** sont verts (401 en fin de Phase 5).

### 2. Livrables

| Exigence | Réalisation | Vérification |
|---|---|---|
| Sociétés | Création (code unique sans tenir compte de la casse, pays, devise, fuseau IANA vérifié, identifiants légaux), modification ; fermeture refusée tant qu'un établissement, un centre de coûts ou une unité reste ouvert après la date ; réouverture | Intégration + E2E |
| Établissements, centres de coûts | Rattachés à une société en vigueur ; fermeture datée ; un centre de coûts encore utilisé par une unité ne peut pas être fermé | Intégration + E2E |
| Types d'unités | Code, libellés FR/EN/AR, rang (1 = plus haut niveau), désactivation (le type n'est plus proposé pour les nouvelles versions) | Intégration + E2E |
| **Organisation à date** (T5-01) | Versions sans chevauchement ; changement daté (scission, ou correction à la date de début d'une version) ; fermeture ; structure à une date par CTE récursive ; historique complet de chaque unité | 7 tests unitaires (règles pures), 6 tests d'intégration, E2E |
| **Détection de cycles** | Contrôlée au début de la période **et à chaque date où la structure change** dans la période | Unitaires (dont un cycle qui n'apparaît qu'à une date ultérieure), intégration, E2E |
| Autres règles | Parent en vigueur sans interruption sur toute la période, même société (aussi garanti par un trigger en base), niveau cohérent, centre de coûts valide, unité active à la date, pas de date antérieure à la création | Intégration (une règle par cas) |
| **Table de fermeture** | Recalculée dans la transaction de chaque changement ; **recalculée par le worker** quand la date change (une version planifiée entre en vigueur sans qu'aucune requête ne la touche) ; état de fraîcheur par tenant | Intégration API, worker et base |
| **Organigramme** (T5-02, structures) | Organigramme React Flow à date (disposition calculée sans chevauchement), arborescence accessible, panneau d'unité (historique, changement daté, sous-unité, fermeture), choix de la société et de la date | 2 tests unitaires (disposition), E2E |
| Périmètres (ABAC) | Lecture de la structure filtrée par le périmètre (pays, sociétés) de la nouvelle permission `organization.structure:read` ; gestion réservée au périmètre TENANT | Intégration |
| Navigation | Nouvelle page « Organisation » dans le catalogue des pages (menu standard et menu personnalisable) | E2E |

### 3. Sécurité et intégrité

| Mesure | Détail |
|---|---|
| Concurrence | Toute écriture de structure prend un **verrou consultatif par tenant** : deux changements simultanés ne peuvent pas créer ensemble un cycle que chacun, isolément, n'aurait pas créé |
| Base de données | Anti-chevauchement (GiST), période valide, pas de parent soi-même (déjà en place), **parent de la même société (trigger)**, cohérence de la table de fermeture (CHECK), fonction de recalcul soumise à la RLS et refusant tout appel sans contexte tenant |
| Cloisonnement | Lectures et écritures d'un autre client : 404, données inchangées (test dédié) |
| Permissions | 3 nouvelles permissions : `organization.company:manage`, `organization.structure:read` (soumise au périmètre), `organization.structure:manage` ; lecture de la structure ajoutée aux rôles système qui lisaient déjà les sociétés |
| Audit | Création et modification des sociétés, établissements, centres de coûts et types ; création, changement (avant/après) et fermeture des unités |
| Erreurs | Code dédié `ORG_STRUCTURE_VIOLATION` ; le client web affiche la règle enfreinte en clair, en FR/EN/AR |

### 4. Tests automatisés

| Package | Unitaires | Intégration | E2E |
|---|---|---|---|
| `@ghr/api` | 77 (+7 : règles de structure) | 108 (+6 : organisation) | — |
| `@ghr/database` | 14 | 68 (+2 : trigger « même société », recalcul sous RLS) | — |
| `@ghr/worker` | 2 | 7 (+1 : recalcul au changement de date) | — |
| `@ghr/web` | 32 (+2 : disposition de l'organigramme) | — | — |
| Autres packages | 86 | — | — |
| `@ghr/e2e` | — | — | 26 (+1 : société, établissement, types, structure, changement daté, cycle refusé, fermeture refusée) |
| **Total** | **211** | **183** | **26** |

Toutes les vérifications passent : lint, typecheck, dépendances et formatage. L'OpenAPI est régénéré : 101 chemins (+15).

### 5. Incidents et corrections (transparence)

| Sujet | Constat | Correction |
|---|---|---|
| Clés étrangères de la table de fermeture | Écrites d'abord en SQL manuel : la génération Prisma suivante les aurait supprimées, comme l'index de la Phase 5 | Déclarées dans le schéma avant toute livraison ; écart entre base et schéma nul (contrôlé) |
| Initialisation de la fermeture | La boucle d'initialisation lisait les unités sans contexte tenant : sous RLS forcée, elle n'aurait rien calculé | Parcours des tenants depuis `platform.tenants`, contexte positionné pour chacun (68 lignes calculées sur la base de développement) |
| Verrou de structure | La fonction de verrou renvoie `void`, que `$queryRaw` ne sait pas lire (erreur 500 à la création d'unité, détectée par les tests) | Appel par `$executeRaw` |
| Trigger « même société » | Il devançait la clé étrangère composite : un rattachement inter-tenant était toujours refusé, mais avec un autre code d'erreur (détecté par le test d'intégrité existant) | Migration `20261107150000_org_parent_company_check` : le trigger ne juge que les parents visibles, la clé étrangère garde son rôle |
| Ordre des contrôles | Un rattachement à la fois cyclique et de niveau incohérent signalait le niveau | Le cycle, plus fondamental, est contrôlé en premier |
| Accessibilité | Deux boutons « Fermer » ambigus (masquer le panneau / fermer l'unité) ; nom accessible collé (« Direction généraleDirection ») | Libellés distincts ; séparateur pour les lecteurs d'écran |

### 6. Non encore intégré (prévu)

| Élément | Prévu |
|---|---|
| Périmètre « unité et sous-unités » appliqué aux droits (la table de fermeture est prête) ; périmètres établissement et managers | 6.2 (dossier collaborateur : il n'y a rien à filtrer par unité tant qu'aucun collaborateur n'y est affecté) |
| Postes, emplois, grades ; organigramme **des personnes** ; responsable d'unité | 6.2 |
| Annulation d'un changement planifié : à défaut, un nouveau changement à la même date le corrige | À la demande |
| Règles de parenté par paires de types (au-delà du rang) | À la demande |
| Calendriers (jours fériés, temps de travail) des établissements | Module Congés |
| « Aujourd'hui » = date UTC du serveur de base de données (et non du fuseau de chaque société) | Revu avec les calculs de dates RH (6.2/Congés) |

### 7. À faire de votre côté

1. Redémarrez votre `pnpm dev` pour charger le nouveau code (worker compris, pour le recalcul quotidien).
2. La base `ghr_dev` est à jour : 3 migrations appliquées, table de fermeture initialisée, `pnpm db:seed` exécuté.
3. Pour essayer : **Sociétés** → ouvrez une société (établissements, centres de coûts) ; **Organisation** → types d'unités, puis structure.
   - Faites un changement daté dans le passé puis dans le futur, et comparez la structure à plusieurs dates.
   - Le tenant de démonstration « atlas » contient déjà une structure.

### 8. Décision attendue

Validez-vous l'incrément 6.1 ? Si oui, l'incrément 6.2 suit : dossier collaborateur (personne, emploi, affectation datée, matricule par société, chronologie). Il viendra avec :
- le filtrage des champs par sensibilité (T3-07) ;
- le chiffrement des données sensibles (T3-09) ;
- l'activation des périmètres « unité et sous-unités », « établissement » et « managers » ;
- les postes ;
- l'organigramme des personnes ;
- les champs personnalisés sur la fiche Collaborateur.

---

## Incrément 6.2 — Dossier collaborateur (T5-03, T5-04, T3-07, T3-09)

> Date : 2026-11-07 — Statut : **validé** (2026-11-07).

### 1. Synthèse

Les RH peuvent désormais **embaucher** et tenir les **dossiers collaborateurs**.

- Une personne a une **identité historisée**, un **emploi par société** avec un **matricule attribué automatiquement**, et des **affectations à date** : unité, établissement, manager, centre de coûts, intitulé de poste, temps de travail.
- L'accès est filtré par les **périmètres**, désormais tous appliqués (hors populations) : société, pays, établissement, unité et ses sous-unités, équipe directe, équipe complète, soi-même.
- Chaque donnée a une **classe de sensibilité**. Le serveur **retire** de la réponse ce que l'utilisateur n'a pas le droit de voir **sur ce dossier précis** (T3-07).
- Les numéros de pièce d'identité sont **chiffrés** avec une clé propre à chaque client (T3-09). Ils restent masqués ; leur affichage demande une confirmation d'identité et laisse une trace dans le journal.
- L'organigramme montre les **personnes** de chaque unité. Les champs personnalisés s'étendent au **dossier collaborateur**, avec le niveau C2.

**446 tests automatisés** sont verts (420 après l'incrément 6.1).

### 2. Livrables

| Exigence | Réalisation | Vérification |
|---|---|---|
| Embauche | Une seule opération : personne, emploi (statut déduit des dates : pré-embauche, en poste, sorti), première affectation, champs personnalisés | Intégration + E2E |
| **Matricule par société** (T5-04) | Préfixe, nombre de chiffres, prochain numéro (fiche société) ; séquence **verrouillée en transaction**, donc aucun doublon même en cas d'embauches simultanées ; un réglage qui ferait réutiliser un numéro est refusé (conflit explicite) | Intégration + E2E |
| **Dossier** (T5-03) | Identité historisée (changement daté : nom d'usage, situation familiale…) ; emplois ; affectations datées par scission, avec historique complet ; recherche par nom ou matricule ; filtre par statut | Intégration (9 tests) + E2E |
| Règles d'affectation | Sur toute la période : dans l'emploi ; unité, établissement et centre de coûts de la même société et en vigueur (aussi vérifié par un trigger en base) ; manager en poste ; **aucune boucle hiérarchique** à aucune date | Intégration + tests en base |
| **Périmètres** (ABAC) | Société, pays, établissement, unité **et sous-unités** (table de fermeture de l'incrément 6.1), **équipe directe**, **équipe complète** (CTE récursive), **soi-même** (compte lié) ; les écritures restent dans le périmètre de gestion | Intégration : un cas par périmètre |
| **Sensibilité des champs** (T3-07) | C0/C1 avec `read`, C2 avec `read_sensitive`, C3 avec `read_restricted` ; niveau évalué **par dossier** ; champs non autorisés **absents** de la réponse ; écriture C2/C3 sans droit refusée | Intégration |
| **Chiffrement d'enveloppe** (T3-09) | Une clé de données par client, chiffrée par la clé maître (jamais en clair en base) ; AES-256-GCM lié au client, au champ et à l'enregistrement ; **index aveugle** pour la recherche exacte par numéro ; affichage sous ré-authentification, **journalisé** | 4 tests unitaires, intégration (chiffré vérifié en base), E2E |
| Organigramme des personnes | Membres de chaque unité à la date affichée, avec leurs rattachements, dans le respect du périmètre | Intégration + E2E |
| Intitulés de poste | Catalogue de l'organisation (onglet de la page Organisation) | Intégration + E2E |
| Champs personnalisés | Objet « Collaborateur » dans le paramétrage ; niveau **C2** (valeurs retirées sans le droit ; calculs sans fuite) | Intégration |
| Attribution des rôles | Nouveaux périmètres proposés dans l'interface : établissements, unités, équipe, soi-même | E2E (parcours existants) |

### 3. Sécurité et intégrité

| Mesure | Détail |
|---|---|
| Séparation des tâches | On ne peut pas lier son propre compte à un dossier : cela ouvrirait le périmètre « soi-même » sur les données d'autrui |
| Journal | Embauches, changements, pièces, affichages C3 : **aucune valeur C2/C3** n'est écrite dans le journal (seuls les noms des champs modifiés le sont) |
| Base de données | 8 nouvelles tables sous RLS forcée avec clés étrangères composites (contrôlé automatiquement) ; anti-chevauchement des historiques (GiST) ; contraintes CHECK (numéro forcément chiffré, temps de travail, dates) ; trigger de cohérence des affectations ; l'application ne peut ni modifier ni supprimer une clé de données ou une pièce ; le SuperAdmin n'a accès à **aucune** de ces tables |
| Rôles système | Direction RH et Gestionnaire RH : dossiers aux trois niveaux, avec gestion ; Responsable paie et Auditeur : lecture aux trois niveaux ; Manager et Gestionnaire paie : lecture C1 (à attribuer avec un périmètre équipe ou société) ; Collaborateur : ses propres données |

### 4. Tests automatisés

| Package | Unitaires | Intégration | E2E |
|---|---|---|---|
| `@ghr/api` | 81 (+4 : chiffrement d'enveloppe) | 117 (+9 : dossier collaborateur) | — |
| `@ghr/database` | 14 | 80 (+12 : droits, triggers, chevauchements, chiffré obligatoire) | — |
| Autres packages | 120 | 7 | — |
| `@ghr/e2e` | — | — | 27 (+1 : embauche, C2, pièce C3 masquée puis affichée, mutation datée, organigramme des personnes) |
| **Total** | **215** | **204** | **27** |

Toutes les vérifications passent : lint, typecheck, dépendances et formatage. L'OpenAPI est régénéré : 112 chemins (+11).

### 5. Incidents et corrections (transparence)

| Sujet | Constat | Correction |
|---|---|---|
| Collaborateur pré-embauché | Son nom s'affichait « — » : son identité commence à la date d'entrée, dans le futur (détecté par les tests) | Affichage de la version en vigueur, sinon de la prochaine |
| Tests à mettre à jour | Deux tests figeaient l'ancien comportement : l'objet « Collaborateur » inconnu du paramétrage, et un périmètre « unité » qui ne donnait aucune société | Tests mis à jour avec la nouvelle règle, et un cas d'échec fermé ajouté (équipe : rien sur l'organisation) |
| Traductions | Une passe de modification du fichier français n'a pas été conservée ; le test de parité des langues l'a détecté | Ajouts refaits et parité vérifiée (FR/EN/AR identiques) |

### 6. Écarts assumés et non encore intégré

| Élément | Prévu |
|---|---|
| L'**administrateur client détient toutes les permissions**, y compris C2/C3 (docs/05 lui réserve C0/C1) : condition de l'anti-escalade (on ne délègue que ce que l'on détient, ADR-040). Ses lectures C3 sont journalisées | À rediscuter si vous souhaitez un administrateur technique sans accès RH (il faudrait un « délégant » distinct) |
| Clé maître V1 dérivée du secret de l'instance ; rotation des clés de données prévue par le format mais **sans tâche de rechiffrement** | Phase 8 (KMS / Vault, rotation) |
| Postes budgétés (positions), grades et classifications ; adresses, contacts d'urgence, ayants droit, comptes bancaires (C3) | Incréments suivants (contrats et paie) |
| Départs (date de sortie, désactivation des accès) ; mouvements soumis à workflow | 6.3 |
| Populations dynamiques (périmètre `POPULATION`) | Ultérieur |
| Photo du collaborateur, documents | 6.4 (GED : stockage et antivirus) |

### 7. À faire de votre côté

1. Redémarrez votre `pnpm dev`.
2. La base `ghr_dev` est à jour : 1 migration appliquée, `pnpm db:seed` exécuté (nouvelles permissions et rôles système).
3. Pour essayer :
   - **Sociétés** → réglez les matricules d'une société ;
   - **Organisation** → intitulés de poste ;
   - **Collaborateurs** → embauchez, ajoutez une pièce d'identité, faites une mutation datée ;
   - attribuez à un autre utilisateur un rôle limité à une unité ou à « équipe directe », puis vérifiez ce qu'il voit.

### 8. Décision attendue

Validez-vous l'incrément 6.2 ? Si oui, l'incrément 6.3 suit : contrats (types, avenants, échéances), mouvements datés soumis à workflow avec validateurs hiérarchiques, départs (motifs, désactivation des accès), avec les délégations (T3-11).

---

## Incrément 6.3 — Contrats, mouvements, départs, délégations (T5-06, T5-07, T5-08, T3-11)

> Date : 2026-11-07 — Statut : **validé** (2026-11-07).

### 1. Synthèse

Le dossier collaborateur couvre maintenant **tout le cycle de vie de l'emploi**.

- **Contrats** : types paramétrables (durée déterminée ou non), avenants conservés à vie, renouvellement, échéances à venir (fins de CDD et de périodes d'essai) affichées sur la page Collaborateurs.
- **Mouvements** : une mutation, une promotion ou un changement de manager peut être **demandé** à une date donnée. Si un workflow « Mouvement de collaborateur » est actif, la demande passe en validation et n'est **appliquée qu'à l'approbation**. Les workflows savent désormais désigner le **manager N+1 ou N+2** du collaborateur concerné (ou du demandeur).
- **Départs** : motif, dernier jour travaillé, tâches de départ. L'emploi, les affectations et les contrats se terminent à la date de sortie, et **l'accès du collaborateur est retiré automatiquement** ce jour-là. Un départ peut être annulé tant qu'il n'a pas pris effet.
- **Délégations** : pendant une absence, un validateur confie ses tâches à une autre personne, qui décide « pour le compte de » ; ces décisions sont tracées comme telles. Le délégataire ne peut **jamais** décider d'une demande qui le concerne.

**477 tests automatisés** sont verts (446 après l'incrément 6.2).

### 2. Livrables

| Exigence | Réalisation | Vérification |
|---|---|---|
| **Contrats** (T5-06) | Types (référentiel) ; contrat à l'embauche ou ensuite ; fin obligatoire pour un type à durée déterminée, interdite sinon ; pas de chevauchement ; période d'essai dans le contrat ; référence automatique (matricule-NN) | Intégration + tests en base + E2E |
| Avenants | Prolongation, période d'essai, autre : **conservés à vie** avec l'ancienne et la nouvelle valeur (la base interdit leur modification) ; renouvellement chaîné ; annulation d'un contrat saisi par erreur (marqué annulé, jamais supprimé) | Intégration + tests en base + E2E |
| Échéances | Fins de contrat à durée déterminée et fins d'essai des 60 prochains jours, dans le périmètre de l'utilisateur | Intégration + E2E |
| **Mouvements** (T5-07) | Demande datée (mutation, promotion, changement de manager, temps de travail, autre) ; **figée** au dépôt ; workflow `EMPLOYEE_MOVEMENT` s'il est actif, sinon application directe par un gestionnaire du dossier ou refus explicite ; application à l'approbation avec les règles de l'affectation ; si la situation a changé entre-temps : **échec motivé** et non application partielle ; retrait d'une demande en attente | Intégration (4 scénarios) + E2E |
| Validateurs hiérarchiques | « Manager du collaborateur » et « Manager du demandeur », niveau N+1 ou N+2, résolus au moment de l'étape sur les affectations en vigueur ; proposés dans le concepteur de workflow | Intégration |
| **Départs** (T5-08) | Motifs (référentiel, éventuellement par pays) ; notification, dernier jour, sortie le lendemain, réembauche possible ; refus s'il reste des collaborateurs rattachés ou des changements planifiés après la sortie ; fin datée de l'emploi, des affectations et des contrats ; 4 tâches de départ ; annulation avant la date avec restauration complète | Intégration + tests en base + E2E |
| **Retrait des accès** | À la date de sortie, sauf autre emploi en cours : compte désactivé, sessions et invitations révoquées, trace « système » dans le journal. Un départ déjà effectif à la saisie est traité immédiatement ; les autres le sont par le worker (passage horaire, sans effet s'il est rejoué) | Intégration (API + worker) |
| **Délégations** (T3-11) | Depuis « Mon compte » : délégataire (recherche par nom), période, motif ; une seule délégation à la fois par personne absente, sans délégation en chaîne ; révocable ; le centre de tâches indique « Pour le compte de… » ; les administrateurs disposant du droit dédié créent une délégation pour un absent, jamais à leur propre profit | Intégration (PERM-07) + tests en base + E2E |
| Interface | Dossier : sections Contrats, Mouvements, Départ ; page « Référentiels » (types de contrat, motifs de départ) ; contrat dès l'embauche ; échéances ; délégations ; validateurs hiérarchiques dans le concepteur ; FR/EN/AR (parité vérifiée) | E2E |

### 3. Sécurité et intégrité

| Mesure | Détail |
|---|---|
| Séparation des tâches | Personne ne demande un mouvement sur son propre dossier. Le demandeur et le collaborateur concerné sont exclus de la validation, y compris par délégation. Ce qui « concerne » quelqu'un est **réévalué à chaque décision** : un compte lié au dossier après le dépôt de la demande ne peut pas non plus décider. Un administrateur ne peut pas se faire déléguer les validations d'un autre |
| Traçabilité | La décision prise par délégation garde l'acteur réel (`decided_by`), « pour le compte de » dans l'historique du circuit et dans le journal ; contrats, avenants, départs, tâches et délégations sont audités |
| Base de données | 8 nouvelles tables sous RLS forcée avec clés étrangères composites (contrôlé automatiquement). Contraintes d'exclusion : contrats actifs, départ planifié unique, délégations simultanées. CHECK : dates de contrat et d'essai, sortie = lendemain du dernier jour, codes de tâches, demande en attente liée à son circuit, délégation à autrui. Avenants en **ajout seul** pour l'application et le worker. Le SuperAdmin n'a accès à aucune de ces tables |
| Minimisation | La recherche de délégataire ne renvoie que le nom (comptes actifs, 20 résultats, 2 caractères au moins), sans e-mail ni annuaire complet |
| Rôles système | Direction RH : demandes de mouvement, référentiels du personnel, délégations pour autrui ; Gestionnaire RH et Manager : demandes de mouvement (dans leur périmètre) |

### 4. Tests automatisés

| Package | Unitaires | Intégration | E2E |
|---|---|---|---|
| `@ghr/api` | 81 | 126 (+9 : contrats, départs, retrait des accès, mouvements avec et sans circuit, échec motivé, délégations, recherche de délégataire, isolation inter-tenant de toutes les nouvelles routes) | — |
| `@ghr/database` | 14 | 95 (+15 : exclusions, CHECK, avenants en ajout seul, tables fermées au SuperAdmin, RLS) | — |
| `@ghr/worker` | 2 | 8 (+1 : retrait des accès, dont un collaborateur ayant un autre emploi) | — |
| Autres packages | 122 (+4 : brouillon d'affectation des demandes) | — | — |
| `@ghr/e2e` | — | — | 29 (+2 : référentiels, contrat, refus traduit, échéance, avenant, mouvement, départ et tâches, annulation ; délégation puis révocation) |
| **Total** | **219** | **229** | **29** |

Toutes les vérifications passent : lint, typecheck, dépendances et formatage. L'OpenAPI est régénéré : 130 chemins (+18).

### 5. Incidents et corrections (transparence)

| Sujet | Constat | Correction |
|---|---|---|
| **Faille de séparation des tâches** | Un compte relié au dossier *après* le dépôt d'une demande n'était pas exclu : par délégation, la personne pouvait valider son propre mouvement (détecté par les tests) | Les personnes concernées sont réévaluées à la décision et à l'affichage des tâches ; test dédié |
| Tâches de départ | La case cochée envoyait la valeur **après** que l'interface l'avait remise à son état précédent : la tâche restait « non faite » malgré le message de succès (détecté par l'E2E) | Valeur lue au moment du clic ; l'E2E vérifie l'état après enregistrement |
| Unicité d'un départ planifié | Un index unique partiel faisait déduire au générateur de schéma une relation 1-1 erronée | Remplacé par une contrainte d'exclusion (migration dédiée) |
| Choix d'un délégataire | Un utilisateur sans droit de lecture des comptes n'avait aucun moyen de désigner son délégataire | Recherche minimale par nom (voir section 3) |
| Tests à mettre à jour | Un test figeait le refus du validateur « manager », désormais disponible | Test mis à jour : « manager » accepté, « responsable d'unité » toujours refusé |

### 6. Écarts assumés et non encore intégré

| Élément | Prévu |
|---|---|
| Aucun type de contrat ni motif de départ préconfiguré par pays (à saisir dans les référentiels) | Paquets pays : phase paie / conformité |
| Le worker de retrait des accès passe toutes les heures : un départ qui prend effet la nuit est traité au plus 1 h plus tard (un départ déjà effectif à la saisie est traité immédiatement) | Réglable (`WORKER_LEAVERS_INTERVAL_MS`) |
| Si le **seul** validateur d'une étape devient « concerné » après le démarrage, la tâche ne peut plus être décidée : la demande doit être retirée puis redéposée | Réaffectation des tâches par un administrateur : ultérieur |
| Les mouvements portent sur l'affectation (unité, établissement, manager, centre de coûts, poste, temps de travail) ; pas encore sur la rémunération ni la classification | Phase paie |
| Tâches de départ fixes (4) ; pas de notification par e-mail (validateur, délégataire, échéances) | Notifications : incrément ultérieur |
| Photo, documents du collaborateur (contrat signé…) | 6.4 (GED : stockage et antivirus) |

### 7. À faire de votre côté

1. Redémarrez votre `pnpm dev`.
2. La base `ghr_dev` est à jour : 2 migrations appliquées, `pnpm db:seed` exécuté (nouvelles permissions et rôles système).
3. Pour essayer :
   - **Collaborateurs → Référentiels** : créez un type « CDD » à durée déterminée, un type « CDI » et un motif de départ ;
   - sur un dossier : ajoutez un contrat, un avenant, demandez un mouvement, enregistrez puis annulez un départ ;
   - **Workflows** : créez un workflow « Mouvement de collaborateur » avec le validateur « Manager du collaborateur — N+1 », publiez-le, activez-le, puis demandez un mouvement : le manager le reçoit dans « Mes tâches » ;
   - **Mon compte → Délégations** : déléguez vos validations à un collègue, puis révoquez.

### 8. Décision attendue

Validez-vous l'incrément 6.3 ? Si oui, l'incrément 6.4 suit : documents du collaborateur (GED : stockage, antivirus, accès selon la sensibilité) et photo.

---

## Incrément 6.4 — Documents RH et photo (T5-09)

> Date : 2026-11-08 — Statut : **validé** (2026-11-08).

### 1. Synthèse

Le dossier collaborateur accueille maintenant des **documents** (contrat signé, diplôme, certificat médical…) et une **photo**.

- **Formats acceptés** : PDF, JPEG et PNG, vérifiés d'après leur contenu réel et non d'après leur nom. Un PDF contenant des scripts ou des fichiers joints est refusé.
- **Antivirus** : chaque fichier passe par l'antivirus **avant** d'être conservé. Un fichier infecté n'est jamais stocké, et le refus est journalisé.
- **Stockage chiffré** : les documents sont chiffrés avec la clé propre au client, si bien que le stockage (MinIO / S3) ne voit jamais un document en clair. Ils sont restitués à l'identique, avec un contrôle d'intégrité.
- **Confidentialité** : chaque document a sa propre confidentialité (C1, C2 ou C3). On ne voit et ne télécharge que ce que son niveau d'accès permet sur ce dossier. Télécharger un document C3 demande une authentification récente, et les téléchargements C2/C3 sont journalisés.
- **Échéances** : les dates d'expiration des documents (titre de séjour, visite médicale…) rejoignent les échéances, pour qui peut lire le document.
- **Photo** : elle est ré-encodée par le serveur, ce qui supprime les métadonnées (position GPS…).

**514 tests automatisés** sont verts (477 après l'incrément 6.3). Ils utilisent des **doublures réseau** du stockage S3 et de l'antivirus : les vrais clients (SDK S3, protocole clamd) sont testés sans service externe.

### 2. Livrables

| Exigence | Réalisation | Vérification |
|---|---|---|
| **Documents** (T5-09) | Types de document (référentiel : confidentialité par défaut, expiration obligatoire) ; dépôt depuis le dossier ; titre, confidentialité, date d'expiration ; téléchargement ; suppression (contenu effacé du stockage) | Intégration + E2E |
| Contrôles du fichier | Taille (10 Mo par défaut) ; type réel par signature ; PDF actif refusé (y compris noms encodés) ; contenu binaire brut uniquement | Unitaires + intégration |
| **Antivirus** | ClamAV (clamd) avant toute écriture ; fichier infecté refusé, alerte journalisée ; antivirus injoignable ⇒ dépôt refusé ; désactivable en développement seulement (refus de démarrer en production), fichiers alors marqués « Non analysé » | Intégration (faux clamd, signature EICAR) + E2E |
| **Stockage et chiffrement** | S3 / MinIO, objet par client et par fichier ; contenu chiffré AES-256-GCM avec la clé du client ; empreinte SHA-256 vérifiée à la lecture ; panne du stockage ⇒ refus propre, sans métadonnée orpheline | Unitaires + intégration (contenu stocké vérifié chiffré) |
| **Confidentialité** | Même règle que les champs du dossier : C1 / C2 / C3 selon les droits sur CE dossier ; un document illisible n'apparaît pas et répond « introuvable » ; on ne dépose pas un niveau qu'on ne pourrait pas relire ; C3 : authentification de moins de 5 minutes | Intégration |
| **Photo** | JPEG ou PNG, analysée, ré-encodée en JPEG (512 px, sans EXIF) ; remplacement (l'ancienne est effacée) ; retrait | Unitaires + intégration + E2E |
| Échéances | Expirations de documents ajoutées aux fins de contrat et d'essai (filtrées par niveau) | Intégration |
| Santé | Stockage et antivirus dans l'état du système (service « dégradé » s'ils sont absents, jamais arrêté) | Intégration + unitaires web |
| Interface | Carte « Documents » (dépôt, téléchargement, suppression), photo dans l'en-tête du dossier, types de document dans « Référentiels », échéances ; FR/EN/AR | E2E |
| Exploitation | Variables `STORAGE_S3_*`, `ANTIVIRUS_MODE`, `CLAMAV_*`, `FILE_MAX_SIZE_MB` (`.env.example`) ; services MinIO et ClamAV dans le Docker Compose | — |

### 3. Sécurité et intégrité

| Mesure | Détail |
|---|---|
| Chiffrement | Tout document (pas seulement C3) est chiffré par l'application : une fuite du stockage objet n'expose aucun contenu |
| Téléchargement | Servi par l'API après contrôle d'accès : en pièce jointe, `nosniff`, CSP `sandbox`, sans cache |
| Base de données | 3 nouvelles tables sous RLS forcée, avec clés étrangères composites (contrôlé automatiquement). CHECK : clé de stockage cloisonnée par client, types autorisés, empreinte de 32 octets, photo forcément JPEG, confidentialité C1 à C3. Un trigger empêche d'utiliser une photo comme document et inversement. Les métadonnées de fichier ne sont jamais modifiées. Le worker et le SuperAdmin n'ont aucun accès |
| Journal | Dépôt, suppression, photo, téléchargements C2/C3, fichier infecté (signature) ; jamais le contenu |
| Isolation | Toutes les nouvelles routes sont vérifiées depuis la session d'un autre client (ISO-05) |

### 4. Tests automatisés

| Package | Unitaires | Intégration | E2E |
|---|---|---|---|
| `@ghr/api` | 97 (+16 : contrôle des fichiers, photo, chiffrement binaire, configuration) | 135 (+9 : dépôt, refus, antivirus, confidentialité, ré-authentification C3, photo, panne du stockage, isolation) | — |
| `@ghr/database` | 14 | 104 (+9 : contraintes, trigger de finalité, droits, tables fermées au SuperAdmin) | — |
| `@ghr/worker` | 2 | 8 | — |
| `@ghr/web` | 38 (+2 : envoi et téléchargement binaires) | — | — |
| Autres packages | 86 | — | — |
| `@ghr/e2e` | — | — | 30 (+1 : référentiel, dépôt, téléchargement identique, fichier infecté refusé, photo, suppression) |
| **Total** | **237** | **247** | **30** |

Toutes les vérifications passent : lint, typecheck, dépendances et formatage. L'OpenAPI est régénéré : 136 chemins (+6).

### 5. Incidents et corrections (transparence)

| Sujet | Constat | Correction |
|---|---|---|
| **Smart App Control** | En cours d'incrément, Windows a bloqué le binaire natif de SWC (`@swc/core` 1.16.22, publié le 05/11), qui fonctionnait jusque-là. Cela touchait les tests de l'API et le démarrage du web (`next-intl` l'utilise) | Versions testées en dossier isolé (1.16.21 et 1.16.22 bloquées, 1.16.13 acceptée), puis version unique **1.16.13** imposée à tout le dépôt (`overrides`). Les exceptions de délai de publication posées pour 1.16.22 sont retirées. Smart App Control n'a pas été désactivé |
| Nom en double | Deux fonctions du client web portaient le même nom : la suppression d'un document RH aurait remplacé celle des pièces d'identité (détecté par le typecheck) | Renommée ; la suppression d'un document RH est ajoutée au parcours E2E, qui vérifie que la pièce d'identité est conservée |
| Signature de test antivirus | Écrite d'un seul tenant dans un fichier source, elle aurait fait mettre ce fichier en quarantaine par l'antivirus du poste | Chaîne assemblée à l'exécution |
| Configuration de test | L'antivirus était activé par défaut sans clamd : l'état de santé passait en « dégradé » dans un test existant | Fichiers non configurés par défaut dans les tests ; la suite GED démarre ses propres doublures |

### 6. Écarts assumés et non encore intégré

| Élément | Prévu |
|---|---|
| **Analyse synchrone** au dépôt plutôt qu'en file d'attente (docs/07) : le fichier n'est jamais stocké sans analyse, mais le dépôt attend l'antivirus et les fichiers ne sont pas ré-analysés avec de nouvelles signatures | Ré-analyse périodique : avec les files (Redis) |
| Téléchargement par l'API plutôt qu'URL présignée : imposé par le chiffrement applicatif | — |
| **MinIO non encore vérifié sur votre poste** (pas installé) : tests sur doublure S3 fidèle au protocole | Voir « À faire de votre côté » |
| Formats bureautiques (DOCX, XLSX) refusés : risque de macros, conversion en PDF demandée | À rediscuter si besoin |
| Consentement pour la photo, durées de conservation et purge par type de document, versionnage, modification des métadonnées | Conformité (données personnelles) |
| Sauvegarde du stockage objet | Phase 8 |
| Photo visible dans l'organigramme et les listes | Ultérieur |

### 7. À faire de votre côté

1. Redémarrez votre `pnpm dev`.
2. La base `ghr_dev` est à jour (1 migration appliquée). Aucune nouvelle permission : `pnpm db:seed` n'est pas nécessaire.
3. Votre `.env` contient désormais `ANTIVIRUS_MODE=disabled` (votre choix pour le développement).
4. **Installez MinIO** : téléchargez `minio.exe` (Windows, site officiel MinIO), puis lancez par exemple `minio.exe server C:\minio-data` (port 9000). Ajoutez ensuite à votre `.env` :
   - `STORAGE_S3_ENDPOINT=http://127.0.0.1:9000`
   - `STORAGE_S3_ACCESS_KEY=` et `STORAGE_S3_SECRET_KEY=`, avec les identifiants MinIO que vous aurez choisis.

   Prévenez-moi : je vérifierai le fonctionnement réel avec votre MinIO (le compartiment `ghr-files` est créé automatiquement).
5. Pour essayer : **Collaborateurs → Référentiels → Types de document**, puis, sur un dossier, ajoutez un document et une photo.

### 8. Décision attendue

Validez-vous l'incrément 6.4 ? Si oui, l'incrément 6.5 suit : les **imports** (collaborateurs, affectations, référentiels) avec contrôle préalable et rapport d'anomalies.

---

## Incrément 6.5 — Imports de masse (T5-05, EXF-10)

> Date : 2026-11-08 — Statut : **validé** (2026-11-08).

### 1. Synthèse

Les RH peuvent désormais **charger des données en masse** depuis un fichier CSV ou Excel. Sept imports sont proposés : collaborateurs (embauches), changements d'affectation datés, structure (unités), intitulés de poste, types de contrat, motifs de départ et types de document.

Chaque fichier suit le même parcours :
1. **Lecture** : un fichier inexploitable (colonne inconnue, manquante ou en double, plus de 5 000 lignes) est refusé en bloc, avec la liste des colonnes en cause. Rien n'est créé.
2. **Simulation** : chaque ligne passe par les **vraies règles métier** (les mêmes que la saisie à l'écran), puis tout est annulé. Une ligne peut s'appuyer sur une ligne précédente du fichier : unité parente, manager importé juste avant.
3. **Exécution** des seules lignes valides, en arrière-plan : chacune est enregistrée avec **vos droits et votre périmètre**, comme une saisie manuelle, et journalisée.
4. **Suivi** : anomalies ligne par ligne, rapport téléchargeable, relance des lignes en échec après correction, annulation.

Un import interrompu (redémarrage du serveur) est **repris automatiquement**, sans jamais appliquer deux fois la même ligne.

**535 tests automatisés** sont verts (514 après l'incrément 6.4).

### 2. Livrables

| Exigence | Réalisation | Vérification |
|---|---|---|
| **Fichiers** | CSV (« ; », « , » ou tabulation détectés ; UTF-8 ou Windows-1252, c'est-à-dire les exports Excel français) et Excel (.xlsx, première feuille) ; en-têtes tolérants (casse, espaces, accents) mais stricts sur les colonnes ; modèle téléchargeable et guide des colonnes dans l'interface | Unitaires + intégration + E2E |
| **Collaborateurs** | Identité (dont données confidentielles C2 si vous y avez droit), emploi, **matricule repris** (la numérotation de la société continue au-delà), affectation initiale, manager par matricule, premier contrat ; pièces d'identité (C3) exclues | Intégration (Excel) |
| **Affectations datées** | Changement à une date (unité, établissement, manager, centre de coûts, poste, temps de travail) : une cellule vide ne change rien, « - » retire la valeur | Intégration |
| **Structure et référentiels** | Unités (rattachement à une unité existante ou importée plus haut), intitulés de poste, types de contrat, motifs de départ, types de document | Intégration + E2E |
| **Simulation** | Tout le fichier dans une transaction **annulée** ; un point de sauvegarde par ligne ; doublons internes au fichier détectés | Unitaires (unité de travail) + intégration (« rien n'a été créé ») |
| **Exécution** | Lignes valides seulement, une transaction par ligne, avec les droits et le périmètre **de l'auteur**, rechargés au moment du traitement. Si l'auteur a perdu le droit d'importer, l'import s'arrête sans rien faire | Intégration |
| **Reprise, relance, annulation** | Bail par instance (reprise après 60 s sans signe de vie) ; relance des lignes en échec ; annulation (les lignes déjà appliquées restent) | Intégration |
| **Rapport d'anomalies** | Par ligne : colonne et anomalie traduite (format de date, référence inconnue, règle métier…) ; CSV téléchargeable **sans les valeurs importées**, protégé contre l'injection de formule dans un tableur | Intégration + E2E |
| **Minimisation** | Valeurs importées effacées après 30 jours (configurable) ; libellés d'identification et statuts conservés | Intégration |
| Interface | Page « Imports » (droit dédié) : nouvel import, historique, détail suivi en direct, actions ; FR/EN/AR | E2E |

### 3. Sécurité et intégrité

| Mesure | Détail |
|---|---|
| Droits | Nouveau droit « Importer en masse » (Direction RH, Gestionnaire RH, administrateur). Il ne donne aucun droit en lui-même : chaque ligne exige les droits ordinaires (gérer les dossiers, la structure, les référentiels), dans le périmètre de l'auteur. Une embauche hors de son périmètre est refusée sur la ligne concernée |
| Une seule écriture par ligne | L'effet d'une ligne et son statut « appliquée » sont enregistrés dans la même transaction : une reprise après incident ne crée pas de doublon |
| Journal | Création, lancement, relance et annulation des imports ; chaque élément créé est audité comme une saisie, sous l'identifiant de l'import |
| Base de données | 2 nouvelles tables sous RLS forcée avec clés étrangères composites (contrôlé automatiquement). CHECK : 1 à 5 000 lignes, numéros de ligne, ligne appliquée liée à un élément, JSON typé. Le worker et le SuperAdmin n'y ont pas accès |
| Isolation | Toutes les routes vérifiées depuis la session d'un autre client (ISO-05) |

### 4. Tests automatisés

| Package | Unitaires | Intégration | E2E |
|---|---|---|---|
| `@ghr/api` | 104 (+7 : lecture CSV/Excel, unité de travail et simulation) | 144 (+9 : fichier refusé, référentiels, structure dépendante, embauches Excel, affectations, périmètre de l'auteur, relance, reprise, annulation, purge, isolation) | — |
| `@ghr/database` | 14 | 108 (+4) | — |
| `@ghr/worker` | 2 | 8 | — |
| `@ghr/web` | 38 | — | — |
| Autres packages | 86 | — | — |
| `@ghr/e2e` | — | — | 31 (+1 : modèle, fichier refusé avec colonnes en cause, simulation, exécution, résultat dans l'organisation) |
| **Total** | **244** | **260** | **31** |

Toutes les vérifications passent : lint, typecheck, dépendances et formatage. L'OpenAPI est régénéré : 143 chemins (+7).

### 5. Incidents et corrections (transparence)

| Sujet | Constat | Correction |
|---|---|---|
| Lecture Excel | Le lecteur « en flux » d'exceljs échoue selon l'ordre interne de l'archive (détecté par un test unitaire avec deux feuilles) | Chargement complet, borné par la limite de 5 Mo ; nombre de lignes contrôlé aussitôt |
| Caractère invisible | Un marqueur d'ordre d'octets (BOM) s'était glissé tel quel dans 4 fichiers source (détecté par le lint) | Remplacé par sa séquence d'échappement, comportement identique |
| Tests à mettre à jour | Le test du menu standard fige la liste des pages, qui comprend désormais « Imports » | Liste mise à jour |
| Cas de test erronés | Une date de test antérieure à la création de la société ; un droit d'import attribué avec un périmètre « société » alors qu'un droit sans périmètre propre n'est accordé qu'avec le périmètre « tout l'espace » (ADR-039) | Données de test corrigées ; règles inchangées |

### 6. Écarts assumés et non encore intégré

| Élément | Prévu |
|---|---|
| **Imports traités par l'API** et non par le worker avec Redis (docs/03), selon votre choix : aucune installation, règles métier réutilisées telles quelles. Une instance dédiée peut porter les imports (`IMPORTS_RUNNER_ENABLED`) | Revoir si Redis arrive avec la paie |
| La simulation garde une transaction ouverte pendant son déroulement : les embauches de la même société attendent la fin (quelques dizaines de secondes pour plusieurs milliers de lignes) | — |
| Import en création seulement (pas de mise à jour d'éléments existants, sauf les changements d'affectation) | Selon besoin |
| Non importés : soldes de congés, pièces d'identité (C3), champs personnalisés, documents | Congés (soldes) ; à rediscuter pour le reste |
| Pas de notification de fin d'import (e-mail) | Notifications |

### 7. À faire de votre côté

1. Redémarrez votre `pnpm dev`.
2. La base `ghr_dev` est à jour : 1 migration appliquée, `pnpm db:seed` exécuté (nouveau droit d'import, menu « Imports »).
3. Pour essayer :
   - **Imports** → choisissez « Intitulés de poste », téléchargez le modèle, complétez-le dans Excel, déposez-le, examinez la simulation, puis exécutez ;
   - de même pour la **structure**, puis les **collaborateurs** (avec leurs matricules) et des **changements d'affectation**.
4. Rappel : MinIO reste à installer pour les documents (incrément 6.4).

### 8. Décision attendue

Validez-vous l'incrément 6.5 ? Il complète le socle « Core HR » (organisation, dossier, cycle de vie, documents, imports). Si oui, l'incrément suivant est le module **Congés et absences**, comme prévu au plan de la Phase 6.

---

## Incrément 6.6 — Congés et absences, socle (T5-10)

> Date : 2026-11-08 — Statut : **validé** (2026-11-08), avec demande de mise à jour automatique de la base Aiven (ADR-058).

### 1. Synthèse

Le module **Congés** (sous licence `leave`) est livré dans son socle :
- **Paramétrage RH** : types de congé, horaires de travail, jours fériés par pays ou par établissement.
- **Durée calculée par le serveur**, jamais par le navigateur, selon l'horaire et les jours fériés de l'établissement. La personne voit, avant d'envoyer : le nombre de jours décomptés, les jours exclus et leur motif (repos, férié), et son solde après la demande.
- **Soldes tenus en grand livre** : chaque mouvement est une écriture datée, justifiée et non modifiable. Le solde se recalcule en base dans la même transaction.
- **Demande** soumise au circuit de validation « Demande de congé ». La personne absente et le demandeur ne peuvent pas la valider.
- **Saisie RH directe**, validée aussitôt, jamais pour sa propre absence.
- **Calendrier d'équipe** mensuel, qui ne dévoile le type d'absence qu'aux gestionnaires.

Deux absences qui se chevauchent sont **impossibles**, y compris en cas d'envois simultanés : la base de données elle-même les refuse.

En parallèle, à votre demande, la base de développement a été **migrée vers Aiven** et vos données locales y ont été copiées (détail en §5).

**559 tests automatisés** sont verts (535 après l'incrément 6.5).

### 2. Livrables

| Exigence | Réalisation | Vérification |
|---|---|---|
| **Types de congé** | Catégorie (annuel, maladie, événement familial, sans solde, récupération, autorisation) ; décompte en jours ouvrés ou calendaires ; rémunéré ou non ; décompté d'un solde ; solde négatif autorisé (anticipation) ; demi-journées ; pays ; désactivation sans perte | Intégration + E2E |
| **Horaires de travail** | Jour par jour, du lundi au dimanche : journée, matin seulement ou repos ; un horaire par défaut (à défaut : lundi au vendredi) ; horaire propre à un établissement | Unitaires + intégration + E2E |
| **Jours fériés** | Calendrier par pays (un par défaut par pays) ou propre à un établissement ; jour férié entier ou l'après-midi seulement | Intégration + E2E |
| **Calcul de durée** | Fonction serveur unique : demi-journées de début et de fin, jours de repos et fériés exclus et motivés ; aperçu en direct dans le formulaire ; période sans jour travaillé refusée | Unitaires (5) + intégration + E2E |
| **Demandes** | Envoi en validation (circuit « Demande de congé », avec les variables durée, type, catégorie, rémunération, délai de prévenance, société) ; retrait tant qu'elle est en attente ; sans circuit actif : refus explicite | Intégration |
| **Saisie RH** | Par un gestionnaire du dossier : validée aussitôt et débitée ; recherche du collaborateur dans son périmètre | Intégration + E2E |
| **Soldes** | Grand livre : acquisition, report, prise, restitution, régularisation, expiration ; disponible = solde − demandes en attente ; contrôle identique pour une demande et une saisie RH ; écritures manuelles justifiées ; année civile | Intégration + E2E |
| **Annulation** | Absence validée annulée par un gestionnaire (jamais la sienne) : jours restitués par une écriture tracée | Intégration + E2E |
| **Calendrier d'équipe** | Mois par mois, dans le périmètre de lecture ; demi-journées et demandes en attente distinguées ; type masqué sans droit de gestion (un arrêt maladie reste discret) | Intégration + E2E |
| Interface | Page « Congés » (onglets Mes congés / Équipe), page « Paramétrage des congés », entrée de menu, règles métier traduites ; FR/EN/AR | E2E |

### 3. Sécurité et intégrité

| Mesure | Détail |
|---|---|
| Droits | 4 nouveaux droits : consulter, demander, gérer (avec périmètres) et paramétrer. Direction RH : tous ; gestionnaire RH : consulter, demander, gérer ; paie, managers, auditeurs : consulter ; collaborateur : consulter et demander, à attribuer avec le périmètre « soi-même » |
| Séparation des tâches | Personne ne valide, ne saisit directement, n'annule ni ne régularise **sa propre** absence ou son propre solde. Les validateurs excluent le demandeur et la personne absente |
| Grand livre | Écritures en ajout seul (modification et suppression interdites au rôle applicatif) ; solde recalculé par un déclencheur en base, jamais par l'application ; quantités par demi-journée et non nulles (CHECK) |
| Chevauchement | Contrainte d'exclusion en base sur les demi-journées des demandes en attente ou validées d'un même emploi : deux envois simultanés ne peuvent pas passer tous les deux |
| Discrétion | Le type d'absence n'apparaît dans le calendrier qu'aux gestionnaires et à la personne concernée |
| Base de données | 8 nouvelles tables sous RLS forcée, clés étrangères composites, CHECK de cohérence (dates, demi-journées, statuts) ; contrôlé automatiquement |
| Journal | Paramétrage, demandes, saisies, retraits, annulations et écritures manuelles audités |
| Isolation | Routes vérifiées depuis la session d'un autre client (ISO-05) |

### 4. Tests automatisés

| Package | Unitaires | Intégration | E2E |
|---|---|---|---|
| `@ghr/api` | 109 (+5 : calcul de durée) | 151 (+7 : paramétrage, aperçu et durée, workflow et saisie RH, solde insuffisant et chevauchement, annulation et restitution, calendrier et discrétion, isolation) | — |
| `@ghr/database` | 14 | 119 (+11 : garanties du grand livre, chevauchement, CHECK, privilèges, RLS) | — |
| `@ghr/worker` | 2 | 8 | — |
| `@ghr/web` | 38 | — | — |
| Autres packages | 86 | — | — |
| `@ghr/e2e` | — | — | 32 (+1 : paramétrage, droits acquis, saisie RH avec week-end refusé et férié exclu, calendrier, annulation et restitution) |
| **Total** | **249** | **278** | **32** |

Toutes les vérifications passent : lint, typecheck, dépendances et formatage. L'OpenAPI est régénéré : 162 chemins (+19).

### 5. Incidents et corrections (transparence)

| Sujet | Constat | Correction |
|---|---|---|
| Calendrier d'équipe | Pour un utilisateur ayant le périmètre « tout l'espace », la requête combinait `{}` et « soi-même » dans un OU que Prisma n'interprète pas comme « tout » : des absences manquaient (détecté par un test d'intégration) | Cas « tout l'espace » traité à part |
| Tests à mettre à jour | Un test du concepteur de workflow vérifiait qu'un objet « Demande de congé » était refusé, faute de module ; le menu standard comprend désormais « Congés » | Le test vérifie maintenant un objet hors catalogue, et que les demandes de congé sont acceptées ; liste du menu mise à jour |
| Traductions | Libellés du module de droits et de l'objet de workflow manquants (détecté par les tests de traduction) | Ajoutés en FR/EN/AR |
| Sélecteurs E2E | Deux sélecteurs du nouveau scénario désignaient plusieurs éléments | Rendus exacts |
| Journal | Le retrait d'une demande n'était tracé que dans l'historique du circuit de validation, pas dans le journal d'audit (relevé à la relecture du rapport) | Retrait audité (`leave.withdrawn`) ; le test d'intégration vérifie désormais les traces de demande, retrait, annulation et écriture manuelle |
| **Migration vers Aiven** (à votre demande) | Administrateur `avnadmin` non superutilisateur : l'attribut `NOSUPERUSER` ne peut pas être écrit ; le droit `pg_read_all_data` (sauvegarde logique) est refusé par Aiven ; `psql` ne sait pas vérifier le nom d'hôte de leurs certificats | Script d'initialisation compatible : vérification explicite qu'aucun rôle n'est superutilisateur, avertissement sur le droit de sauvegarde ; connexions applicatives en `verify-full` avec l'autorité Aiven, `psql` en `verify-ca`. Copie des données locales vérifiée : 78 tables à l'empreinte identique, sécurité identique, journal d'audit vérifié sur les 3 tenants |

### 6. Écarts assumés et non encore intégré

| Élément | Prévu |
|---|---|
| Pas encore d'acquisition mensuelle, de report ni d'expiration automatiques des droits : écritures manuelles des RH en attendant | 6.7 |
| Pas de justificatif d'arrêt maladie (document C3) ni de règles propres aux absences maladie | 6.7 |
| Le collaborateur ne peut pas demander l'annulation d'une absence déjà validée (seuls les RH l'annulent) | 6.7 |
| Pas d'import des soldes, pas d'onglet Congés sur la fiche collaborateur, pas de notification (e-mail) | 6.7 / notifications |
| Période de solde = année civile pour tous (pas encore de période de référence par pays, ex. juin → mai) | Selon besoin |
| L'onglet « Équipe » s'affiche pour tout détenteur du droit de consultation, même limité à « soi-même » (il est alors vide) | Affinage d'interface |
| Sauvegarde logique `infra/scripts/backup` indisponible sur Aiven (droit refusé) : s'appuyer sur les sauvegardes du fournisseur | Phase 8 |
| Les tests automatisés restent sur votre PostgreSQL local (la latence vers Aiven, environ 80 ms par requête, rendrait les suites très lentes) | — |

### 7. À faire de votre côté

1. **Redémarrez votre `pnpm dev`** : il passe alors sur Aiven, qui contient vos données et le catalogue à jour.
2. **Activez le module Congés** pour vos tenants « admin » et « beta » (SuperAdmin → tenant → Modules). Il n'est activé que pour « atlas ».
3. Pour essayer :
   - **Congés → Paramétrage** : créez un type (ex. « CP », décompté d'un solde), un horaire par défaut et le calendrier des jours fériés du Maroc ;
   - **Congés → Équipe → Gestion RH** : choisissez un collaborateur, créditez son solde (« Soldes »), puis « Saisir une absence » et observez le calcul ;
   - pour les demandes des collaborateurs, publiez et activez un workflow sur l'objet « Demande de congé ».
4. Changez le mot de passe `avnadmin` dans la console Aiven : il a circulé en clair dans notre échange.
5. Rappel : MinIO reste à installer pour les documents (incrément 6.4).

### 8. Décision attendue

Validez-vous l'incrément 6.6 ? Si oui, l'incrément 6.7 complète les congés : acquisition, report et expiration automatiques, arrêts maladie avec justificatif, demande d'annulation par le collaborateur, import des soldes, onglet Congés de la fiche collaborateur.

---

## Incrément 6.7 — Congés et absences, suite (T5-10)

> Date : 2026-11-08 — Statut : **validé** (2026-11-09, avec le complément libre-service).

### 1. Synthèse

Les congés fonctionnent désormais de bout en bout, sans écriture manuelle des RH :
- **Acquisition automatique** des droits, réglée par type de congé : mensuelle au prorata des jours d'emploi, ou annuelle au 1er janvier. S'y ajoute un **bonus d'ancienneté** par paliers, plafonné.
- **Clôture annuelle** : le disponible est reporté dans la limite d'un plafond, le surplus expire. Les jours reportés **expirent** s'ils ne sont pas pris avant une échéance (par exemple fin mars).
- Le calcul tourne **chaque heure** dans le worker et peut être lancé à la demande. Il ne crédite **jamais deux fois** le même mois : la base de données le garantit.
- **Arrêts maladie avec justificatif** : le certificat est déposé par le collaborateur ou les RH, toujours en confidentialité C3, avec les mêmes contrôles que la GED. Le manager voit qu'il est fourni, **sans y accéder**.
- **Demande d'annulation par le collaborateur** d'une absence validée qui n'a pas commencé, par un circuit de validation dédié. Les jours sont restitués à l'approbation.
- **Import des soldes** (reprise des soldes d'un ancien système) et **onglet Congés** sur la fiche collaborateur.

À votre demande, la **base Aiven se met à jour automatiquement** : `pnpm dev` applique d'abord les migrations en attente et synchronise les référentiels (ADR-058). Les deux migrations de cet incrément y sont déjà appliquées.

**584 tests automatisés** sont verts (559 après l'incrément 6.6).

### 2. Livrables

| Exigence | Réalisation | Vérification |
|---|---|---|
| **Règles d'acquisition** | Par type décompté : méthode (aucune, mensuelle, annuelle), droit annuel, date de départ, ancienneté (tous les N ans, + X jours, plafond), report maximal, échéance des reports ; cohérence contrôlée à l'identique dans le navigateur et le serveur, et en base | Intégration + E2E |
| **Acquisition mensuelle** | Chaque mois terminé, au prorata des jours d'emploi (embauche, sortie), arrondi du cumul à la demi-journée : le total annuel est exact (ex. 25 j / an) | Unitaires (15) + intégration |
| **Clôture annuelle** | Disponible reporté jusqu'au plafond, surplus expiré, dette (solde négatif) reportée ; un second passage ne change rien ; reprise correcte si une demande en attente est refusée après la clôture | Unitaires + intégration |
| **Expiration des reports** | À l'échéance, les jours reportés non consommés expirent (pris en premier) ; jamais au-delà du disponible | Unitaires + intégration |
| **Calcul** | Worker chaque heure (module « leave » activé) ; bouton « Calculer maintenant » (droit de paramétrage) ; écritures « automatiques » distinguées dans le détail du solde | Intégration + E2E |
| **Justificatif** | Type de document associé au type de congé (exigé ou facultatif) ; dépôt depuis la demande ; indicateurs « manquant » / « fourni » ; document au dossier en C3 | Intégration + E2E |
| **Demande d'annulation** | Circuit « Annulation d'une absence validée » (variables : durée, type, catégorie, jours avant le début, société) ; refus : l'absence reste validée ; approbation : annulée et restituée | Intégration |
| **Import des soldes** | Nouveau type d'import : société, matricule, type, année, nature, jours, date, justification ; modèle et guide des colonnes | Intégration |
| **Fiche collaborateur** | Section « Congés » : soldes, absences, saisie RH et écritures sur le solde | E2E |
| Interface | Paramétrage des règles, justificatifs, annulation ; FR/EN/AR | E2E |

### 3. Sécurité et intégrité

| Mesure | Détail |
|---|---|
| Idempotence en base | Une seule acquisition automatique par solde et par période (index unique) ; clôture et expiration recalculées depuis le grand livre ; passages d'un même tenant sérialisés (verrou) |
| Grand livre | Toutes les écritures automatiques passent par le grand livre (ajout seul, solde tenu par la base) et sont marquées « automatique » avec leur période |
| Confidentialité médicale | Justificatif toujours C3 ; sa référence n'est donnée qu'aux détenteurs de la lecture C3 du dossier ; un manager voit seulement « fourni » ; document non supprimable tant qu'il justifie une absence |
| Contrôles de fichier | Ceux de la GED, sans duplication : type réel, contenu actif PDF, antivirus (échec fermé), chiffrement ; un seul justificatif par demande, même en cas de dépôts simultanés |
| Séparation des tâches | Demande d'annulation réservée à la personne absente ; validateurs : ni le demandeur ni l'absent (contrôlé à la décision) ; import des soldes et écritures : jamais sur son propre dossier |
| Licence | Import des soldes refusé si le module Congés n'est pas activé (au dépôt et à chaque ligne) ; le worker ne traite que les tenants dont le module est activé |
| Journal | Paramétrage des règles (avant / après), calculs (auteur ou SYSTEM), justificatifs, demandes d'annulation, refus, annulations |
| Base Aiven | Synchronisation sans les données de démonstration, qui écraseraient les réglages SuperAdmin ; table d'état réservée au propriétaire (contrôlé automatiquement) |
| Isolation | Nouvelles routes vérifiées depuis la session d'un autre client (ISO-05) |

### 4. Tests automatisés

| Package | Unitaires | Intégration | E2E |
|---|---|---|---|
| `@ghr/api` | 109 | 157 (+6 : règles, acquisition et clôture dans le temps, calcul à la demande, justificatif, demande d'annulation, import des soldes ; isolation étendue) | — |
| `@ghr/database` | 29 (+15 : calcul des droits) | 122 (+3 : état de synchronisation) | — |
| `@ghr/worker` | 2 | 8 | — |
| `@ghr/web` | 38 | — | — |
| Autres packages | 86 | — | — |
| `@ghr/e2e` | — | — | 33 (+1 : type maladie avec justificatif exigé, calcul des droits, dépôt du certificat, fiche collaborateur) |
| **Total** | **264** | **287** | **33** |

Toutes les vérifications passent : lint, typecheck, dépendances et formatage. L'OpenAPI est régénéré : 165 chemins (+3).

### 5. Incidents et corrections (transparence)

| Sujet | Constat | Correction |
|---|---|---|
| Synchronisation automatique | Le stockage de l'empreinte dans un paramètre de base (`ALTER DATABASE … SET`) est refusé à un non-superutilisateur (Aiven comme `ghr_owner`) | Table d'état dédiée, réservée au propriétaire |
| Performance du calcul | Première version : plusieurs requêtes par collaborateur et par type, soit plus de 10 minutes pour 1 000 collaborateurs vers Aiven | État préchargé en quelques requêtes ; une requête par écriture due seulement |
| Anniversaire du 29 février | Ancienneté calculée un jour trop tard les années non bissextiles (détecté en relisant les tests unitaires) | Anniversaire au 28 février, comme le moteur d'expressions (ADR-048) |
| Valeurs de test erronées | Deux valeurs attendues fausses dans mes tests (plafond d'ancienneté) | Corrigées ; le calcul était juste |
| Outils de test | Réponses des envois binaires lues comme du texte ; un sélecteur E2E trouvait aussi le libellé accessible du bouton de téléchargement | Décodage JSON explicite ; sélecteur exact sur le titre |

### 6. Écarts assumés et non encore intégré

| Élément | Prévu |
|---|---|
| Période de solde = année civile pour tous (pas de période de référence par pays, ex. juin → mai) | Selon besoin |
| Pas de rétroactivité d'un changement de règle sur les mois déjà crédités (correction par écriture manuelle) | — |
| Acquisition annuelle : une sortie enregistrée après le crédit ne le reprend pas automatiquement | Solde de tout compte (paie) |
| Pas de règles propres aux arrêts maladie (carence, subrogation, indemnités) | Paie |
| Pas de notification (e-mail) des validateurs ni du collaborateur | Notifications |
| L'onglet « Équipe » reste affiché avec un droit limité à soi-même (vide) | Affinage d'interface |
| Une migration créée pendant une session `pnpm dev` n'est appliquée à Aiven qu'au redémarrage (ou par `pnpm db:sync`, que je lance après chaque migration) | — |

### 7. À faire de votre côté

1. **Redémarrez votre `pnpm dev`** : il passe sur le nouveau script (synchronisation d'Aiven, environ 5 s si rien n'a changé) et le worker démarre le calcul horaire des droits.
2. Si ce n'est pas fait : activez le module Congés pour vos tenants « admin » et « beta » (SuperAdmin).
3. Pour essayer :
   - **Congés → Paramétrage** : sur un type décompté, choisissez « Mensuelle, au prorata », 18 jours par an à partir du 1er janvier, ancienneté (5 ans, +1,5 j, plafond 6 j), report de 5 jours à prendre avant fin mars ; puis « Calculer maintenant » ;
   - créez un type de document C3 « Certificat médical » (Collaborateurs → Référentiels) et associez-le à un type « Maladie » avec justificatif exigé ;
   - pour les demandes d'annulation, publiez un workflow sur l'objet « Annulation d'une absence validée ».
4. Rappels : changer le mot de passe `avnadmin` ; installer MinIO pour les documents (6.4).

### 7 bis. Complément après vos tests : libre-service du collaborateur (ADR-060)

**Constat** : un collaborateur dont le compte est relié à son dossier n'avait aucun droit sans attribution manuelle du rôle « Collaborateur » ; il ne voyait donc pas le menu « Congés ». Pour la même raison, un manager ne pouvait pas demander ses propres congés.

**Correction** (option choisie : attribution automatique) :
- Relier un compte à un dossier lui attribue automatiquement le rôle « Collaborateur », limité à **soi-même**. Il peut consulter son dossier, demander et suivre ses congés.
- L'attribution est **réelle** : visible avec un badge « Automatique » dans les rôles de l'utilisateur, **auditée** et **révocable**.
- Un retrait manuel est respecté tant que le lien ne change pas. Délier ou déplacer le lien retire la seule attribution automatique, jamais une attribution manuelle.
- **Reprise unique** des comptes déjà reliés, auditée en SYSTEM et enregistrée pour ne jamais être rejouée.
- Sur Aiven, la reprise a traité tamine@axa.ma et manager@axa.ma. Le journal d'audit est vérifié sans anomalie.

**Tests** : 2 nouveaux tests d'intégration (liaison, droits effectifs, limite à soi-même, audit, pas de doublon, retrait respecté, déliaison, attribution manuelle intacte, déplacement du lien) et 2 nouveaux tests de base (privilèges, reprise exécutée une seule fois).

Le test des périmètres retire désormais l'attribution automatique, pour mesurer le seul périmètre testé. Un aléa de connexion SuperAdmin (code à usage unique) a fait échouer une fois un fichier de test ; il passe à la relance, sans modification.

**Total : 588 tests verts** (264 unitaires, 291 d'intégration, 33 E2E).

### 8. Décision attendue

Validez-vous l'incrément 6.7 ? Il clôt le module Congés et absences (T5-10). D'après le backlog (docs/09), les exigences P0 restantes de la Phase 6 sont la **Paie** (T5-15, avec le pack Maroc T5-17, jalon J5) ; viennent ensuite, en P1, le recrutement (T5-11), la formation (T5-12), la performance (T5-13), les talents (T5-14), la paie avancée (T5-16) et le temps (T5-18). Je vous proposerai le découpage de la paie avant de commencer.
---

## Incrément 6.8 — Refonte visuelle et identité des clients (transverse)

> Date : 2026-11-09 — Statut : **validé** (2026-11-09). Demandé avant la suite du plan (« revoir le style… avec possibilité de modifier le logo de chaque tenant ») ; choix : style clair et aéré, logo + couleur principale, gestion par l'administrateur du client et par le SuperAdmin, mode sombre au choix (ADR-061).

### 1. Synthèse

L'interface a été redessinée :
- **Menu latéral** organisé en rubriques (Ressources humaines, Administration), avec le logo du client, l'élément actif mis en évidence et l'utilisateur en pied de menu.
- **Composants** modernisés : cartes arrondies, champs plus lisibles, dialogues, tableaux.
- **Police Inter**, avec Noto Sans Arabic pour l'arabe, embarquées sans appel externe.
- **Pages de connexion** en deux panneaux, aux couleurs du client.
- **Accueil** avec des indicateurs réels : tâches à traiter, congés disponibles.

Chaque client a son **identité visuelle**, modifiable par son administrateur (nouvelle page « Identité visuelle ») ou par le SuperAdmin (onglet de la fiche tenant) :
- **logo** : PNG ou JPEG, contrôlé puis ré-encodé ;
- **couleur principale** : appliquée aux boutons, à l'élément actif et aux liens, ainsi qu'à la page de connexion du client.

Chaque utilisateur choisit son **thème** (clair, sombre ou comme le système), mémorisé dans son compte. Il est appliqué dès l'affichage de la page, sans flash.

**598 tests automatisés** sont verts (588 avant).

### 2. Livrables

| Exigence | Réalisation | Vérification |
|---|---|---|
| **Système visuel** | Jetons de couleur clair / sombre (aucune couleur en dur dans les composants) ; accent séparé en « fond » et « texte » ; cartes, champs, boutons, badges, dialogues, onglets, tableaux, en-têtes de page | Unitaires + E2E (captures relues) |
| **Thème** | Clair / sombre / système, enregistré dans le compte (client et SuperAdmin), posé au rendu serveur depuis un cookie (aucun script, politique de sécurité inchangée) ; graphe d'organisation et concepteur de workflow suivent le thème | Intégration + E2E (couleur de fond réellement rendue) |
| **Couleur du client** | Palette dérivée : texte sur l'accent et accent utilisé comme texte toujours à 4,5:1 au moins, en clair comme en sombre (test sur 216 couleurs) ; aperçu clair / sombre avec les contrastes réels | Unitaires + E2E |
| **Logo du client** | PNG ou JPEG réel, 2 Mo au plus, ré-encodé en PNG (512 px, transparence conservée) ; affiché dans le menu et sur la page de connexion ; remplacé par un monogramme à défaut | Intégration + E2E |
| **Page de connexion** | Logo et couleur de l'espace (identifiant dans l'adresse ou dernier espace utilisé) | Intégration + E2E |
| **SuperAdmin** | Onglet « Identité visuelle » de la fiche tenant (lecture pour le support, modification pour le SuperAdmin) | Intégration |
| **Accueil** | Indicateurs réels (tâches en attente, congés disponibles de l'année), accès rapides, liste des droits repliable | E2E |
| **Notifications** | Déplacées en bas de l'écran et adaptées au thème | E2E |

### 3. Sécurité et intégrité

| Mesure | Détail |
|---|---|
| Fichier du logo | Type réel contrôlé (signature) ; ré-encodé à partir des seuls pixels (métadonnées et contenus cachés supprimés) ; taille bornée en base (CHECK) ; servi en type fixe, `nosniff`, CSP `sandbox` |
| Couleur | Format `#rrggbb` contrôlé (API et base) : aucune injection CSS possible |
| Droits | Nouveau droit « Modifier l'identité visuelle » (administrateur du client) ; lecture par tout utilisateur de l'espace ; SuperAdmin : modification réservée au rôle SUPERADMIN |
| Page de connexion | Identité d'un client ACTIF seulement ; un identifiant inconnu ou suspendu donne la même réponse qu'un client sans identité (pas de moyen de tester l'existence d'un espace) |
| Base de données | Table sous RLS forcée ; droits de `ghr_platform` limités à cette table et à la colonne de thème |
| Journal | Modifications auditées ; par le SuperAdmin : journal de la plateforme ET journal du client |

### 4. Tests automatisés

| Package | Unitaires | Intégration | E2E |
|---|---|---|---|
| `@ghr/api` | 109 | 163 (+4 : identité visuelle et droits, page de connexion, SuperAdmin et audit, thème) | — |
| `@ghr/contracts` | 30 (+5 : contraste, palette, format de couleur) | — | — |
| `@ghr/database` | 29 | 124 | — |
| `@ghr/worker` | 2 | 8 | — |
| `@ghr/web` | 38 | — | — |
| Autres packages | 61 | — | — |
| `@ghr/e2e` | — | — | 34 (+1 : couleur appliquée, logo dans le menu, mode sombre réellement rendu et retenu, page de connexion aux couleurs de l'espace) |
| **Total** | **269** | **295** | **34** |

Toutes les vérifications passent : lint, typecheck, dépendances et formatage. L'OpenAPI est régénéré : 173 chemins (+8).

### 5. Incidents et corrections (transparence)

| Sujet | Constat | Correction |
|---|---|---|
| **Mode sombre inopérant** | Détecté par la relecture des captures, pas par les tests : l'attribut « sombre » était posé, mais les couleurs sombres, placées dans une couche CSS, perdaient face aux couleurs claires | Couleurs sombres hors couche ; le test E2E contrôle maintenant la couleur de fond réellement affichée |
| **Notifications gênantes** | En haut à droite, elles couvraient les boutons des en-têtes ; leur survol suspend leur disparition (un test bloquait derrière) | Notifications en bas de l'écran |
| Contraste des tons moyens | Le test des 216 couleurs a montré qu'un ton moyen (ex. #6666ff) n'atteignait 4,5:1 ni avec le blanc ni avec le gris foncé | Fond assombri juste assez pour un texte blanc |
| Flash de couleur | Au rechargement, la couleur de la plateforme s'affichait avant celle du client | Dernière identité connue appliquée dès l'affichage (confort local ; le serveur reste la référence) |
| Ergonomie | Nom de l'utilisateur tronqué en pied de menu ; texte d'indicateur coupé | Bouton de déconnexion en icône (nom accessible conservé) ; texte sur deux lignes |
| Outil de test | L'envoi de fichiers des tests n'utilisait que le jeton anti-CSRF de l'espace client | Jeton de l'espace visé, comme les autres requêtes |

### 6. Écarts assumés et non encore intégré

| Élément | Prévu |
|---|---|
| Logo SVG non accepté (contenu actif possible ; conversion qui exigerait un moteur de rendu) : exporter en PNG | Selon besoin |
| Icône d'onglet (favicon) par client non traitée | Selon besoin |
| La page « Identité visuelle » n'apparaît pas dans un menu personnalisé enregistré avant sa création (comme toute nouvelle page) : l'ajouter dans Paramétrage → Menu | — |
| Pages internes non redessinées une à une : elles héritent du nouveau système (couleurs, composants, thème), sans retouche de leur mise en page | Au fil des modules |

### 7. À faire de votre côté

1. Votre `pnpm dev` a déjà appliqué la migration sur Aiven (synchronisation automatique). Rechargez le navigateur.
2. Essayez :
   - le **thème** (soleil, lune, écran) dans la barre du haut ;
   - **Administration → Identité visuelle** : votre logo et votre couleur, avec l'aperçu clair et sombre ;
   - la **page de connexion** de votre espace (déconnexion) ;
   - côté SuperAdmin, l'onglet **Identité visuelle** d'un tenant.
3. Si votre espace a un menu personnalisé, ajoutez-y la page « Identité visuelle ».

### 8. Décision attendue

Validez-vous la refonte (6.8) et l'incrément 6.7 (congés, libre-service) ? Je vous proposerai ensuite le découpage de la **Paie** (T5-15, pack Maroc T5-17).

---

## Incrément 6.9 — Paie, socle (T5-15 / T5-17)

> Date : 2026-11-09 — Statut : **validé** (2026-11-09). Choix : découpage « socle d'abord », pack Maroc « pré-rempli, à valider », validation des règles par « un expert paie » (ADR-062).

### 1. Synthèse

La paie repose désormais sur un **moteur de calcul pur** (`@ghr/payroll-engine`) qui ne contient **aucune règle légale**. Les règles sont des **données versionnées** :
- rubriques ;
- taux et plafonds ;
- barèmes ;
- formules.

Elles sont installées chez chaque client depuis un **pack pays**, puis versionnées chez lui.

- **Pack Maroc `MA@2025.1`** : CNSS, AMO, allocations familiales, formation professionnelle, CIMR, frais professionnels, barème IR mensuel, charges de famille, ancienneté, heures supplémentaires, absences, avantages en nature, avance. Il est livré **« à valider »**, avec ses références légales.
- **Cycle d'une version** : brouillon → publication (contrôle complet par le moteur) → version **immuable** → **validation par un expert paie**. L'expert doit être une personne distincte de celle qui a publié et de celle qui a modifié le contenu. Une version non validée sert aux simulations (avec avertissement), jamais à une paie réelle.
- **Éléments de paie du dossier**, datés par contrat : salaire de base (donnée C3, **chiffré**), personnes à charge, taux CIMR.
- **Simulation d'un bulletin**, depuis un dossier ou en saisie libre, **expliquée ligne à ligne** (assiette, plafond, tranche de barème, taux, détail de chaque sous-calcul). Rien n'est enregistré.
- **Dossier de validation pour l'expert** : `docs/payroll/cas-tests-maroc.md`. Il contient la liste des paramètres à cocher, 5 cas calculés pas à pas (les mêmes que les tests automatisés) et 9 points à trancher.

**637 tests automatisés** sont verts (598 avant).

### 2. Livrables

| Exigence | Réalisation | Vérification |
|---|---|---|
| **Moteur de paie** | Rubriques (gain, avantage en nature, cotisation, impôt, retenue, information) ; condition, assiette plafonnée, barème progressif ou table de valeurs, taux salarial / patronal, montant ; agrégats (brut, brut imposable, brut soumis, net à payer, coût employeur) ; ordre de calcul déduit des dépendances, cycles détectés avec leur chemin ; arrondi au centime par ligne ; échec explicite plutôt qu'un 0 implicite | 22 unitaires, dont 5 cas de référence calculés à la main |
| **Pack Maroc** | Données seulement, références légales sur chaque taux, barème et rubrique ; installé en brouillon « à valider » | Unitaires + intégration + E2E |
| **Versions de règles** | Brouillon unique, verrouillage optimiste, publication contrôlée, effet au 1er du mois, version de même date remplacée (l'ancienne est conservée) | Intégration |
| **Validation par un expert** | Droit dédié, attestation écrite, ré-authentification ; séparation des tâches vérifiée par l'API ET par la base | Intégration + E2E |
| **Éléments de paie** | Situations datées par contrat (la nouvelle clôt la précédente ; seule la dernière se corrige) ; salaire chiffré ; affichage sur la fiche après authentification récente | Intégration + E2E |
| **Simulation** | Entrées du dossier fournies par la plateforme (salaire, ancienneté révolue en fin de mois, personnes à charge, CIMR) et non modifiables ; variables du mois saisies ; avertissements (non validée, brouillon, pas en vigueur pour le mois) | Intégration + E2E |
| **Écrans** | Paie → Règles de paie (packs, versions, rubriques, constantes, barèmes, données d'entrée, édition du brouillon, anomalies traduites) ; Paie → Simulation (bulletin par sections, totaux, explication dépliable) ; fiche collaborateur → Éléments de paie ; français, anglais, arabe | E2E |

### 3. Sécurité et intégrité

| Mesure | Détail |
|---|---|
| Salaire (C3) | Chiffré au repos (clé du client, contexte lié à la ligne). Lecture : droit « lecture restreinte » sur le dossier et authentification récente, journalisée. Le montant n'est jamais écrit dans le journal d'audit. |
| Simulation d'un dossier | Exige le droit de simulation ET la lecture restreinte du dossier, chacun dans son périmètre ; chaque simulation est journalisée. Un dossier hors périmètre répond « introuvable ». |
| Immuabilité | Trigger en base : le contenu d'une version publiée ne peut être modifié, même par un compte d'administration ; seuls la validation et le retrait sont permis. |
| Séparation des tâches | Contrainte CHECK en base, en plus de l'API : le validateur n'est ni le publieur ni le dernier auteur du contenu. Vérifié directement en base. |
| Cohérence | Situations de paie sans chevauchement (contrainte d'exclusion) ; écritures sérialisées par contrat. |
| Licence et isolation | Module « payroll » exigé (refus `MODULE_DISABLED`) ; RLS forcée sur les 3 tables ; aucune donnée d'un autre client visible. |
| Moindre privilège | Le worker n'a aucun droit sur les tables de paie (le calcul par lots arrive en 6.10) ; un jeu de règles n'est jamais supprimé. |

### 4. Tests automatisés

| Package | Unitaires | Intégration | E2E |
|---|---|---|---|
| `@ghr/payroll-engine` (nouveau) | 22 | — | — |
| `@ghr/api` | 115 (+6 : cohérence contrat ↔ moteur, dates de paie, cache) | 173 (+10 : règles, séparation des tâches, éléments de paie, simulation, licence et isolation) | — |
| `@ghr/contracts` | 30 | — | — |
| `@ghr/database` | 29 | 124 | — |
| `@ghr/worker` | 2 | 8 | — |
| `@ghr/web` | 38 | — | — |
| Autres packages | 61 | — | — |
| `@ghr/e2e` | — | — | 35 (+1 : installation, publication, refus de l'auto-validation, éléments de paie chiffrés, simulation depuis le dossier et explication) |
| **Total** | **297** | **305** | **35** |

Toutes les vérifications passent : lint, typecheck, dépendances et formatage. L'OpenAPI est régénéré : 183 chemins (+10).

### 5. Incidents et corrections (transparence)

| Sujet | Constat | Correction |
|---|---|---|
| **Erreur de calcul manuel** | Dans le cas de référence n° 1, mon calcul à la main du net imposable était faux de 0,80 (soustraction erronée) ; le moteur avait raison | Cas recalculé et vérifié ; c'est précisément le rôle des cas de référence. Le dossier pour l'expert reprend les valeurs corrigées. |
| **Classification du salaire** | J'avais d'abord prévu le salaire en C2 ; docs/05 le classe C3 (chiffré, lecture journalisée) | Colonne chiffrée, migration réécrite avant toute application sur Aiven |
| Test du menu | Le test utilisait « payroll » comme exemple de page inexistante | Exemple remplacé ; la page Paie figure dans le menu standard |

### 6. Écarts assumés et non encore intégré

| Élément | Prévu |
|---|---|
| Paie réelle : périodes, variables saisies par période, calcul par lots dans le worker, validation et clôture (séparation préparateur / valideur), cumuls | **6.10** |
| Bulletins PDF, virements, export comptable, déclarations CNSS | **6.11** |
| Proratisation des entrées / sorties en cours de mois, contrôle du SMIG, régularisation annuelle de l'IR, indemnités exonérées | 6.10 / paramétrage par l'expert |
| Règles stockées en document JSON par version (et non une table par rubrique comme dans docs/06 §3.10) : même choix que les workflows (ADR-049) | ADR-062 |
| Le pack doit être **validé par un expert** et la **loi de finances 2026** vérifiée avant toute paie réelle | Votre expert paie |

### 7. À faire de votre côté

1. La migration est **appliquée sur Aiven** et le catalogue des droits synchronisé (rôles Responsable paie et Gestionnaire paie complétés). Si votre `pnpm dev` tourne, redémarrez-le pour charger le nouveau module de l'API.
2. Dans la console SuperAdmin, **activez le module « Paie »** pour votre tenant. Il exige les modules « Contrats » et « Congés ».
3. Essayez :
   - **Paie → Installer** le pack Maroc, parcourez les onglets puis **Publier** ;
   - sur une fiche collaborateur, **Éléments de paie → Nouvelle situation** ;
   - **Paie → Simulation** : depuis ce dossier, puis en saisie libre avec les cas du document.
4. Transmettez `docs/payroll/cas-tests-maroc.md` à votre **expert paie**. Donnez-lui un compte avec le droit « Valider les règles de paie » (rôle Responsable paie ou rôle personnalisé). C'est lui qui valide, pas la personne qui publie.

### 8. Décision attendue

Validez-vous le socle de paie (6.9) ? Je proposerai ensuite l'incrément **6.10**, la paie réelle : périodes, variables, calcul par lots dans le worker, validation et clôture, cumuls.

---

## Incrément 6.10 — Paie réelle : périodes, calcul par lots, clôture (T5-15)

> Date : 2026-11-10 — Statut : **validé** (2026-11-11, avec les compléments § 7 bis à 7 quinquies). Choix : calcul par lots **dans l'API** (les clés de chiffrement n'en sortent pas), absences non payées **reprises automatiquement** du module Congés, **prorata** des entrées / sorties en cours de mois (ADR-063).

### 1. Synthèse

La paie d'un mois se prépare et se clôture désormais dans l'application.

- **Périodes de paie** : une par société et par mois. Les règles appliquées sont celles du pays de la société, en vigueur pour le mois.
- **Variables du mois** (heures supplémentaires, primes, avances…) : chiffrées en base. Seules les variables prévues par les règles sont acceptées.
- **Calcul par lots**, en arrière-plan, suivi en direct à l'écran. Un calcul interrompu reprend sans refaire ce qui est fait. Un salarié en erreur (par exemple sans salaire au dossier) n'arrête pas les autres.
- **Données reprises automatiquement** :
  - du dossier : salaire, personnes à charge, ancienneté, jours sous contrat (prorata) ;
  - du module Congés : absences non payées validées.

  Chaque bulletin indique l'**origine** de chaque donnée.
- **Calcul « à refaire »** : la période le signale dès qu'une variable, un élément de paie ou une absence du mois a changé depuis le dernier calcul.
- **Clôture** : elle exige un dernier calcul complet, sans erreur et à jour, sur des règles **validées par l'expert paie**, faite par une **autre personne** que celle qui a lancé le calcul. Une période clôturée devient immuable. Les **cumuls annuels** sont alimentés à la clôture, une seule fois par période.
- **Pack Maroc 2025.2** : prorata et congés. **« Mettre à jour depuis le pack »** crée un brouillon à publier puis à faire valider (pour un client qui avait installé la version 2025.1).

**644 tests automatisés** sont verts (637 avant).

### 2. Livrables

| Exigence | Réalisation | Vérification |
|---|---|---|
| **Périodes** | Création par société et par mois (périmètre tenant, pays ou société) ; refus si aucune règle n'est installée pour le pays ; une seule période par société et par mois | Intégration + E2E |
| **Variables du mois** | Saisie par contrat, contrôle du type, effacement ; valeurs chiffrées ; montants jamais écrits dans le journal d'audit | Intégration |
| **Calcul par lots** | File d'attente en base, sous bail, reprise après arrêt ; un seul calcul actif par période ; version des règles figée au lancement ; droits du demandeur revérifiés au traitement ; erreurs par contrat | Intégration + E2E |
| **Prorata et congés** | Jours calendaires du mois et sous contrat ; jours de congé non payé validés ; pack 2025.2 (cas de référence n° 6) | Unitaires + intégration |
| **Résultats** | Bulletins chiffrés, lisibles avec la lecture restreinte du dossier et une authentification récente, journalisés ; totaux par salarié et pour la période ; bulletin détaillé avec origine des données | Intégration + E2E |
| **Clôture** | Règles validées, calcul à jour sans erreur, séparation préparateur / valideur ; période clôturée immuable ; cumuls annuels | Intégration |
| **Mise à jour du pack** | Indication « mise à jour disponible » et brouillon depuis la dernière version du pack | Intégration |
| **Droits** | Nouveaux droits « Préparer la paie » et « Valider et clôturer une période » (Responsable paie : les deux ; Gestionnaire paie : préparer) | Intégration |

### 3. Sécurité et intégrité

| Mesure | Détail |
|---|---|
| Données C3 | Variables, bulletins et cumuls chiffrés au repos (clé du client, contexte lié à la ligne) ; montants visibles seulement avec la lecture restreinte du dossier ; consultations journalisées |
| Clés | Le calcul se fait dans l'API : le service d'arrière-plan (worker) n'a aucun accès aux tables de paie ni aux clés |
| Séparation des tâches | Clôture refusée à la personne qui a lancé le calcul, par l'API **et** par un trigger en base |
| Immuabilité | Période clôturée : ses variables, calculs et sa propre ligne ne peuvent plus changer (triggers) ; résultats en ajout seul ; périodes, calculs et cumuls jamais supprimés |
| Idempotence | Un bulletin par contrat et par calcul (contrainte unique) : une reprise ne calcule jamais deux fois |
| Périmètre | Une période n'est visible que dans le périmètre (tenant, pays, société) de la permission ; un autre client ne la voit pas |

### 4. Tests automatisés

| Package | Unitaires | Intégration | E2E |
|---|---|---|---|
| `@ghr/payroll-engine` | 23 (+1 : cas n° 6, prorata et congé non payé) | — | — |
| `@ghr/api` | 115 | 179 (+6 : périodes, variables, calcul et erreurs, prorata et congés, clôture et cumuls, fraîcheur, droits, isolation ; tests 6.9 complétés) | — |
| `@ghr/contracts` | 30 | — | — |
| `@ghr/database` | 29 | 124 | — |
| `@ghr/worker` | 2 | 8 | — |
| `@ghr/web` | 38 | — | — |
| Autres packages | 61 | — | — |
| `@ghr/e2e` | — | — | 35 (scénario paie complété : période, calcul en arrière-plan, montants, bulletin) |
| **Total** | **298** | **311** | **35** |

Toutes les vérifications passent : lint, typecheck, dépendances et formatage. L'OpenAPI est régénéré : 192 chemins (+9).

### 5. Incidents et corrections (transparence)

| Sujet | Constat | Correction |
|---|---|---|
| Index partiel | PostgreSQL réécrit la condition `IN (…)` d'un index partiel ; Prisma y voyait une différence permanente avec le schéma | Condition écrite sous une forme stable ; différence base / schéma vérifiée vide (local et Aiven) |
| Tests | 3 tests mal conçus de ma part (contrôles dans le mauvais ordre, périmètre sur une société inexistante, onglet par défaut de la page Paie) | Tests corrigés ; le comportement de l'application était correct |
| Mise à jour du pack | Le passage à 2025.2 laissait sans moyen de mise à jour un client ayant installé 2025.1 | « Mettre à jour depuis le pack » (brouillon à publier et faire valider) |

### 6. Écarts assumés et non encore intégré

| Élément | Prévu |
|---|---|
| Bulletins PDF, virements, export comptable, déclarations CNSS | **6.11** |
| Affichage des cumuls annuels sur la fiche (lisibles par l'API) | 6.11 |
| Réouverture d'une période clôturée, rappels sur périodes clôturées | À concevoir |
| Un très gros calcul (plusieurs milliers de contrats) occupe l'instance d'API qui le prend | Dimensionnement à surveiller |
| Points d'expert ajoutés au dossier : base du prorata, plafond CNSS non proratisé, décompte des congés non payés | Votre expert paie |

### 7. À faire de votre côté

1. La migration est **appliquée sur Aiven** et les droits synchronisés. **Redémarrez** votre `pnpm dev` pour charger le nouveau code de l'API.
2. Si vous aviez installé le pack 2025.1 : **Paie → Règles de paie → Mettre à jour depuis le pack 2025.2**, puis publiez le brouillon.
3. Essayez :
   - **Paie → Périodes de paie → Nouvelle période** ;
   - saisissez des variables, puis **Calculer la paie** ;
   - **Afficher les montants**, puis un **Bulletin**.
4. Pour **clôturer**, il faut deux conditions :
   - la version des règles doit être **validée par un expert paie** ;
   - la clôture doit être faite par un **autre compte** (droit « Valider et clôturer une période ») que celui qui a lancé le calcul.
5. Le dossier de l'expert (`docs/payroll/cas-tests-maroc.md`) contient maintenant 6 cas et 12 points à trancher.

### 8. Décision attendue

Validez-vous la paie réelle (6.10), avec son complément (7 bis ci-dessous) ? Je proposerai ensuite l'incrément **6.11** : bulletins PDF, virements bancaires, export comptable, déclarations CNSS, et affichage des cumuls.

### 7 bis. Complément après vos remarques : primes propres au collaborateur, rubriques activables

Demandé le 2026-11-10, avant validation. Vos choix :
- activation et désactivation **par version datée** (brouillon → publication → validation par l'expert) ;
- primes courantes **pré-remplies** dans le pack Maroc.

| Demande | Réalisation |
|---|---|
| **Primes propres à chaque collaborateur** (transport, panier, déplacement…) | Fiche collaborateur → Éléments de paie → **Éléments récurrents** : montant mensuel daté par rubrique (ajout, arrêt, correction de la dernière valeur), chiffré (C3), lecture journalisée ; repris par chaque simulation et calcul (origine « fiche ») ; le calcul est signalé « à refaire » si un élément change |
| **Pack Maroc 2025.3** | Prime de transport, prime de panier, indemnité de déplacement, prime de représentation : montant au prorata des jours sous contrat ; part exonérée jusqu'au plafond (**à valider** : 500 / mois ; 34,20 / jour ; déplacement 0 par prudence ; représentation 10 % du salaire de base) ; excédent imposable et soumis. Cas de référence n° 7 (net 9 587,10, calculé à la main et testé) |
| **Créer une rubrique** | **Assistant** sans formule : montant propre à chaque collaborateur (saisi sur sa fiche, au prorata ou non) ou montant saisi chaque mois ; nature, imposable, soumis ; la rubrique et sa donnée d'entrée sont ajoutées au brouillon. L'éditeur avancé (formules) reste disponible |
| **Activer / désactiver une rubrique** | Interrupteur par rubrique dans le brouillon ; rubrique désactivée : non calculée, vaut 0, reste citable par les autres formules ; listée « désactivée » sur le bulletin. Prise d'effet à la date de la version, après publication et validation (jamais de modification d'une version validée) |

Tests : moteur 25 (+2 : cas n° 7, rubrique désactivée), API intégration 181 (+2 : éléments récurrents repris par le calcul ; rubrique créée et rubrique désactivée par une version datée), E2E 35 (scénario paie complété : assistant, désactivation, prime de transport sur la fiche). **Total : 648 tests verts** (300 unitaires, 313 intégration, 35 E2E). OpenAPI : 195 chemins (+3). Migration `20261110120000_employee_pay_items` appliquée sur Aiven (synchronisation automatique de votre `pnpm dev`) ; lint, typecheck, dépendances et formatage passent.

À faire de votre côté :
1. Redémarrez votre `pnpm dev`.
2. **Paie → Règles de paie → Mettre à jour depuis le pack 2025.3** (si vous aviez installé une version antérieure), puis publiez.
3. Sur une fiche : **Éléments de paie → Afficher → Éléments récurrents → Ajouter un élément**.
4. Pour une nouvelle rubrique : **Nouvelle version**, puis **Nouvelle rubrique (assistant)** ou interrupteur **Active / Désactivée**, **Enregistrer**, **Publier**, et faites valider par l'expert.
5. Le dossier de l'expert contient maintenant 7 cas et 14 points à trancher (dont les plafonds d'exonération des primes).

### 7 ter. Corrections après vos tests sur le tenant AXA (rôles système, périmètres)

Vos tests (2026-11-10) n'étaient pas fiables, et l'inspection des données réelles (lecture seule) l'explique : mes tests utilisaient l'administrateur ou des rôles sur tout le tenant, jamais les rôles système « Responsable paie » et « Gestionnaire paie » limités à un pays ou une société.

| Constat sur vos données | Correction |
|---|---|
| Le collaborateur aux rôles Responsable et Gestionnaire paie (périmètre pays CI, société AAI) n'avait **aucun accès aux règles de paie**, accordé seulement avec un périmètre tenant : il ne pouvait ni les lire (saisie des variables impossible) ni les valider. Seul l'administrateur, qui les avait publiées, aurait pu valider : **la clôture était impossible** | Droits sur les règles **par pays** : périmètre tenant, pays, ou société / établissement / unité (le pays de leur société). Listes, versions, installation, publication, validation filtrées ; l'écran n'affiche que les actions permises pour le pays |
| Ce collaborateur a **saisi son propre salaire** (élément de paie de son propre dossier) | **Séparation des tâches** : personne ne saisit son propre salaire, ses primes ni ses variables du mois (`SOD_VIOLATION`) |
| Les 3 collaborateurs sont dans « Axa cote d'ivoir » (CI) ; des simulations les ont calculés avec les **règles marocaines** sans alerte | Refus `COUNTRY_MISMATCH` : les règles d'un pays ne s'appliquent qu'aux sociétés de ce pays. La devise de la fiche de paie prend par défaut celle de la société |
| Période 2026-11 ouverte sur « Axa maroc », qui n'a **aucun salarié** : un calcul aurait abouti à 0 contrat sans explication | Lancement refusé : `NO_EMPLOYMENTS` (« aucun contrat actif ce mois-ci ») |
| Test E2E des imports instable (liste des lignes non relue à la fin d'un import) | Liste relue à chaque changement d'état de l'import |

**Nouveaux tests** (`payroll-roles.integration.test.ts`, 6) sur votre configuration réelle : rôles système, périmètre pays ou société, deux pays, gestionnaire paie lui-même salarié, chaîne complète (le gestionnaire calcule, le responsable valide les règles et clôture, l'inverse est refusé). **654 tests verts** : 300 unitaires, 319 intégration, 35 E2E. Catalogue des droits synchronisé sur Aiven.

À faire de votre côté :
1. **Redémarrez** votre `pnpm dev`, pour que les droits soient rechargés.
2. Faites **supprimer puis ressaisir** les éléments de paie de mboujoud@axa.ma par une autre personne habilitée.
3. Pour tester la paie : rattachez des collaborateurs à une société du **Maroc** et donnez au périmètre des rôles de paie le pays MA (ou cette société). Pour la Côte d'Ivoire, créez vous-même le jeu de règles ivoirien (§ 7 quater).

### 7 quater. Créer soi-même le jeu de règles de paie d'un pays

Demandé le 2026-11-10 : « je veux avoir la possibilité de créer moi-même le pack de règles de paie ».

| Fonction | Détail |
|---|---|
| **Nouveau jeu de règles** (Paie → Règles de paie) | Pour tout pays du référentiel (un jeu par pays), devise du pays par défaut. Trois points de départ : **socle vide**, **copie** d'une version existante (par exemple d'un autre pays) à adapter, ou **fichier** exporté. Le socle vide contient les données que la plateforme fournit depuis le dossier (salaire, ancienneté, personnes à charge, présence, absences non payées) et le salaire de base au prorata ; aucune règle légale |
| **Éditeur complet du brouillon** | Données d'entrée des trois origines (fournie par le dossier, propre au collaborateur sur sa fiche, saisie du mois) ; constantes ; **barèmes** créés et supprimés (progressif avec somme à déduire, ou table de valeurs ; un barème utilisé par une rubrique ne se supprime pas) ; rubriques (assistant ou formules) ; activation / désactivation ; références légales générales. Le moteur contrôle tout avant publication |
| **Export / import** | « Exporter » télécharge un fichier `.json` (format `ghr-payroll-rules` v1) d'une version ; « Importer un fichier » remplace le contenu d'un brouillon (à vérifier puis enregistrer) ou crée un nouveau jeu de règles. Pour réutiliser des règles dans un autre espace, ou les faire relire par l'expert |
| **Garde-fous** | Droit « paramétrer les règles de paie » sur le pays concerné ; brouillon → publication → **validation par un expert paie** avant toute paie réelle ; avertissement de responsabilité à la création ; création journalisée |

Tests : intégration (Côte d'Ivoire créée par un responsable paie du pays, refus hors périmètre et doublon, construction d'une cotisation, publication, simulation d'une salariée ivoirienne en XOF, export puis import pour le Sénégal, copie des règles marocaines pour la Tunisie), unitaire (socle vide publiable), E2E (création à l'écran, ajout d'un barème, enregistrement, export du fichier). **656 tests verts** : 301 unitaires, 320 intégration, 35 E2E. OpenAPI : 196 chemins.

Pour la Côte d'Ivoire :
1. **Paie → Règles de paie → Nouveau jeu de règles** : pays Côte d'Ivoire, socle vide (ou copie des règles marocaines à adapter).
2. Ajoutez les constantes (taux CNPS, ITS…), barèmes et rubriques.
3. **Enregistrer**, puis **Publier** : la version s'applique dès sa date d'effet (validation facultative, § 7 quinquies).

### 7 quinquies. Corrections après vos tests : enregistrement d'une nouvelle règle, validation facultative

Signalé le 2026-11-10 : « il n'est pas possible d'enregistrer une nouvelle règle, le bouton reste désactivé, et pas besoin d'une validation ».

| Constat | Correction |
|---|---|
| Toutes les fenêtres de création (rubrique, assistant, constante, barème, donnée d'entrée, jeu de règles) exigeaient le libellé en **français, anglais et arabe**, sans le signaler : le bouton restait grisé | Seul le **libellé français** est obligatoire ; anglais et arabe le reprennent s'ils sont laissés vides (champs marqués « facultatif ») |
| Un code mal formé (espace, minuscule, tiret) ou trop long bloquait aussi le bouton sans explication | Message sous le champ : format attendu, longueur, code déjà utilisé |
| Validation par un expert **obligatoire** pour clôturer une paie | Validation **facultative** : une version publiée s'applique dès sa date d'effet ; la clôture ne l'exige plus ; les avertissements « non validée » deviennent une simple information. Le bouton « Valider (expert paie) » reste disponible pour une attestation tracée |
| Ce qui reste | La **publication** d'une version (elle fige les règles d'une date d'effet et protège les paies calculées) et la **séparation des tâches** à la clôture (autre personne que celle qui a calculé) |

Tests : le scénario E2E ne saisit plus que le libellé français (cas signalé) ; la chaîne complète clôture sans validation ; un test instable (deux notifications identiques simultanées) corrigé ; correction d'une dépendance circulaire entre deux écrans. **656 tests verts** (301 unitaires, 320 intégration, 35 E2E) ; lint, typecheck, dépendances et formatage passent.

---

## Incrément 6.11 — Bulletins de paie PDF paramétrables, libre-service du collaborateur (T5-16)

> Date : 2026-11-12 — Statut : **validé** (2026-11-12). Choix : livraison en **deux temps** (6.11 bulletins ; 6.12 moteur d'exports : virements, comptabilité, déclarations), modèle de bulletin en **paramètres guidés** par pays ou par société, bulletins visibles par le collaborateur **après clôture** (ADR-064).

### 1. Synthèse

Le bulletin de paie s'édite désormais en PDF, selon un modèle propre à chaque pays, ou à une société.

- **Modèle de bulletin** (Paie → onglet « Modèles de bulletin ») :
  - un modèle par **pays**, ou propre à une **société** (il est alors prioritaire) ; sans modèle, des réglages par défaut s'appliquent ;
  - réglages guidés : langue (français ou anglais), logo, bases et taux, lignes à zéro, lignes d'information, cotisations patronales, cumuls de l'année ;
  - **identifiants employeur** libres (N° CNSS, ICE, IF, RC, CNPS…) ; sans identifiant, ceux de la fiche société sont repris ;
  - choix des **informations du collaborateur** (matricule, date d'entrée, ancienneté, emploi, unité, personnes à charge, salaire de base, N° de sécurité sociale masqué) ;
  - **rubriques masquées** (affichage seulement : les totaux ne changent pas) ;
  - **mentions légales** et pied de page ;
  - **aperçu** PDF avec des données fictives (filigrane « EXEMPLE »).
- **Bulletin PDF** depuis les résultats d'une période (bouton « PDF ») :
  - filigrane **« PROVISOIRE »** tant que la période n'est pas clôturée ;
  - à la clôture, le modèle applicable est **figé dans la période** : modifier le modèle ensuite ne change pas les bulletins déjà clôturés ;
  - les montants viennent du calcul chiffré : rien n'est recalculé à l'édition, et le même mois donne toujours le même PDF.
- **Mes bulletins** (nouvelle page du menu) : le collaborateur télécharge ses bulletins des mois **clôturés**, et seulement ceux-là.
- **Cumuls annuels** sur la fiche du collaborateur (carte « Éléments de paie ») : brut, cotisations, impôt, net, coût employeur, par année.

### 2. Livrables

| Exigence | Réalisation | Vérification |
|---|---|---|
| **Modèle par pays / société** | Création, modification (contrôle de version), suppression ; une société d'un autre pays est refusée ; un seul modèle par pays et par société | Intégration + E2E |
| **Réglages guidés** | Schéma strict partagé web / serveur ; aperçu PDF calculé avec les règles du pays sur un salarié fictif | Unitaires + intégration + E2E |
| **Bulletin PDF** | Rendu A4 : en-tête, employeur, collaborateur, rubriques par section, totaux, net à payer, coût employeur, cumuls, mentions ; filigranes ; rendu identique pour une même date | Unitaires (4) + intégration + E2E |
| **Figé à la clôture** | Copie du modèle applicable dans la période au moment de la clôture | Intégration |
| **Libre-service** | Page « Mes bulletins » ; périodes clôturées et calcul retenu seulement ; le bulletin d'un collègue est introuvable | Intégration + E2E |
| **Cumuls sur la fiche** | Lecture restreinte journalisée, par contrat et par année | Intégration (6.10) + interface |
| **Droits** | Modèles : droit de paramétrer les règles de paie du pays (lecture : de les consulter) ; nouveau droit « Consulter ses bulletins » (rôle Collaborateur « soi-même », Responsable et Gestionnaire paie) | Intégration |

### 3. Sécurité et intégrité

| Mesure | Détail |
|---|---|
| Données C3 | Le PDF est produit à la demande depuis le résultat chiffré ; aucun PDF ni montant n'est stocké en clair |
| Accès gestionnaire | Lecture restreinte du dossier + authentification récente, comme les montants à l'écran |
| Accès collaborateur | Ses seuls bulletins, de périodes clôturées, du calcul retenu à la clôture |
| Journalisation | Chaque téléchargement est tracé (`payroll.payslip_downloaded`), sans aucun montant |
| Réponse HTTP | Pièce jointe, `no-store`, `nosniff`, CSP `sandbox` |
| Identité | N° de sécurité sociale jamais en clair sur le bulletin (4 derniers chiffres) |
| Périmètre | Un responsable paie d'un autre pays ne voit pas les modèles du Maroc ; le gestionnaire paie d'une société les consulte sans pouvoir les modifier |

### 4. Tests automatisés

| Package | Unitaires | Intégration | E2E |
|---|---|---|---|
| `@ghr/api` | 120 (+4 : rendu PDF avec chaque option, logo illisible et filigrane, rendu déterministe, caractères hors police) | 189 (+1 : modèles pays / société et périmètres, aperçu, bulletin provisoire, libre-service avant / après clôture, bulletin d'un collègue refusé, journal ; menu standard complété) | — |
| `@ghr/database` | 29 | 124 | — |
| `@ghr/worker` | 2 | 8 | — |
| `@ghr/web` | 38 | — | — |
| Autres packages | 116 | — | — |
| `@ghr/e2e` | — | — | 35 (scénario paie complété : PDF provisoire téléchargé, modèle du pays créé avec aperçu, page « Mes bulletins ») |
| **Total** | **305** | **321** | **35** |

**661 tests verts** (656 avant). Lint, typecheck, dépendances et formatage passent. L'OpenAPI est régénéré : 202 chemins (+6). Migration appliquée sur Aiven, différence base / schéma vide.

### 5. Incidents et corrections (transparence)

| Sujet | Constat | Correction |
|---|---|---|
| Fonction de téléchargement | Trois copies identiques dans l'interface (documents, imports, paie) | Une seule fonction partagée |

### 6. Écarts assumés et non encore intégré

| Élément | Prévu |
|---|---|
| **Arabe dans le PDF** : les polices standard ne contiennent pas l'alphabet arabe (caractères remplacés) ; le bulletin est donc en français ou en anglais | Police embarquée avec écriture de droite à gauche, à prévoir |
| Virements bancaires, export comptable, déclarations (CNSS…) | **6.12** (moteur d'exports paramétrable) |
| Envoi des bulletins par e-mail, coffre-fort numérique | À concevoir |
| Mise en page libre (éditeur visuel) | Non retenue : réglages guidés (choix du 2026-11-11) |

### 7. À faire de votre côté

1. La migration est **appliquée sur Aiven** et les droits synchronisés. **Redémarrez** votre `pnpm dev` pour charger le nouveau code de l'API et de l'interface.
2. **Paie → Modèles de bulletin → Nouveau modèle** : choisissez le pays (ou une société), saisissez vos identifiants employeur et vos mentions légales, puis **Aperçu**.
3. Sur une période calculée : **Afficher les montants**, puis **PDF** sur une ligne (bulletin provisoire).
4. Après la clôture (par un autre compte que celui qui a lancé le calcul), un collaborateur relié à son dossier voit son bulletin dans **Mes bulletins**.
5. À faire relire par votre expert paie : mentions obligatoires du bulletin au Maroc et en Côte d'Ivoire, à saisir dans le modèle de chaque pays.

### 8. Décision attendue

Validez-vous les bulletins de paie (6.11) ? Je proposerai ensuite l'incrément **6.12** : le moteur d'exports paramétrable (virements, comptabilité, déclarations), avec des modèles pré-remplis à vérifier (CSV générique, SEPA, CNSS Maroc).

---

## Incrément 6.12 — Coordonnées bancaires et moteur d'exports de paie (virements, comptabilité, déclarations)

> Date : 2026-11-12 — Statut : **validé (2026-11-12)**. Choix : coordonnées bancaires **saisies par la gestion paie et validées par une autre personne** ; fichiers produits **après clôture seulement** ; **modèles configurables** avec modèles pré-remplis à vérifier (ADR-065).

### 1. Synthèse

Les fichiers de fin de paie se produisent désormais depuis l'application, selon des modèles que vous paramétrez par pays ou par société.

- **Coordonnées bancaires** (carte « Éléments de paie » du collaborateur) :
  - IBAN contrôlé (longueur du pays, clé de contrôle) ou autre numéro de compte ; numéro chiffré, affiché masqué (•••• 4921) ;
  - tout changement est une **demande**, utilisée dans les virements seulement après **validation par une autre personne** : jamais son auteur, jamais l'intéressé ;
  - la validation remplace le compte précédent ; refus motivé, retrait de sa propre demande ; rien n'est jamais modifié ni supprimé ;
  - le numéro complet (pour le comparer au RIB fourni) ne s'affiche qu'à la demande, et la lecture est journalisée.
- **Modèles d'export** (Paie → onglet « Exports ») :
  - format CSV, largeur fixe ou XML ; lignes par collaborateur payé ou par écriture comptable ;
  - enregistrements d'en-tête, de ligne et de fin ; chaque champ est une **formule** (variables du fichier, du collaborateur, des rubriques de paie, du compte bancaire, du n° de sécurité sociale) ;
  - mise en forme : montants (décimales, séparateur, décimales implicites), dates, largeur, cadrage, zéros, majuscules, sans accents ; encodage UTF-8, UTF-8 BOM (Excel) ou Latin-1 ;
  - **schéma comptable** : chaque rubrique (ou total) est imputée au débit ou au crédit d'un compte ; écritures cumulées par compte ou détaillées par collaborateur ;
  - **paramètres** propres à votre organisation (IBAN émetteur, n° d'affiliation…) ;
  - **aperçu** du fichier sur deux collaborateurs fictifs.
- **Bibliothèque** de modèles pré-remplis, **à vérifier** avant tout usage réel (fiche `docs/payroll/exports-a-verifier.md`) :
  - virements CSV générique ;
  - virements SEPA (pain.001.001.03) ;
  - journal de paie, plan comptable marocain ;
  - CNSS Maroc, bordereau de déclaration des salaires : **structure indicative**.
- **Fichiers de paie** (page d'une période **clôturée**) : choix du modèle et de la date de paiement → **Contrôler** → **Produire le fichier**. Toute anomalie (compte bancaire non validé, n° d'immatriculation manquant, écritures déséquilibrées, valeur trop longue…) bloque la production. Chaque fichier produit est journalisé avec son empreinte SHA-256.

**678 tests automatisés** sont verts (661 avant).

### 2. Livrables

| Exigence | Réalisation | Vérification |
|---|---|---|
| **Coordonnées bancaires** | Demande, validation par une autre personne, remplacement, refus motivé, retrait ; IBAN contrôlé ; numéro chiffré, lecture journalisée | Unitaires (2) + intégration + base + E2E |
| **Modèles configurables** | CSV / largeur fixe / XML, enregistrements, champs calculés, mise en forme, encodages, paramètres ; contrôle de fond à l'enregistrement (formules, variables, schéma comptable) | Unitaires (11) + intégration + E2E |
| **Écritures comptables** | Schéma d'imputation, cumul par compte ou par collaborateur, déséquilibre bloquant | Unitaires + intégration |
| **Modèles pré-remplis** | Virement CSV, SEPA, journal marocain, CNSS indicatif ; installés comme modèles modifiables du client | Unitaires + intégration + E2E |
| **Production** | Période clôturée seulement ; contrôle préalable ; anomalies bloquantes ; avertissements ; journal avec empreinte | Intégration + E2E (période non clôturée) |
| **Droits** | Saisir les coordonnées bancaires (Gestionnaire et Responsable paie), les valider (Responsable paie), paramétrer les exports (par pays), produire les fichiers (par société) | Intégration |

### 3. Sécurité et intégrité

| Mesure | Détail |
|---|---|
| Détournement de salaire | Un changement de compte exige deux personnes, contrôlé par l'API **et** par la base (validateur ≠ auteur) ; personne ne saisit ni ne valide son propre compte |
| Données C3 | Numéros de compte chiffrés (contexte lié à la ligne) ; seuls les 4 derniers caractères sont en clair ; numéro complet lu à la demande, journalisé |
| Immuabilité | Un compte n'est jamais modifié (trigger) ni supprimé (droit retiré + trigger) ; transitions d'état contrôlées par la base ; journal des fichiers en ajout seul |
| Fichiers | Montants définitifs seulement (période clôturée, calcul retenu) ; refus si un collaborateur de la période est hors du périmètre du demandeur (fichier incomplet) ; contenu non conservé, empreinte SHA-256 journalisée ; réponse `no-store`, `nosniff`, en pièce jointe |
| Formules | Moteur d'expressions en liste blanche (aucun accès au système) ; valeurs XML échappées ; montants, dates et identifiants jamais tronqués |
| Journal d'audit | Demandes, décisions, lectures et fichiers produits tracés, sans numéro de compte ni montant |
| Périmètre et isolation | Modèles visibles par pays ; fichiers par société ; un autre client ne voit ni modèles ni fichiers ; le worker n'a aucun accès à ces tables |

### 4. Tests automatisés

| Package | Unitaires | Intégration | E2E |
|---|---|---|---|
| `@ghr/api` | 131 (+11 : bibliothèque compilée, CSV, SEPA, largeur fixe CNSS 260 caractères, écritures équilibrées et déséquilibrées, contrôle des définitions, mise en forme) | 191 (+2 : coordonnées bancaires avec validation par une autre personne ; exports, périmètres, anomalies, fichiers, journal, isolation) | — |
| `@ghr/contracts` | 32 (+2 : IBAN et saisie des coordonnées) | — | — |
| `@ghr/expression-engine` | 42 (complété : `substr`, `replace`) | — | — |
| `@ghr/database` | 29 | 126 (+2 : garanties de la base sur les comptes et le journal) | — |
| `@ghr/worker` | 2 | 8 | — |
| `@ghr/web` | 38 | — | — |
| Autres packages | 44 | — | — |
| `@ghr/e2e` | — | — | 35 (scénario paie complété : demande de coordonnées bancaires, IBAN refusé, validation impossible par son auteur, modèle installé depuis la bibliothèque, aperçu, fichiers bloqués avant clôture) |
| **Total** | **318** | **325** | **35** |

Toutes les vérifications passent : lint, typecheck, dépendances et formatage. L'OpenAPI est régénéré : 214 chemins (+12). La migration est appliquée sur Aiven ; la différence base / schéma est vide.

### 5. Incidents et corrections (transparence)

| Sujet | Constat | Correction |
|---|---|---|
| Spécification CNSS | Le cahier des charges e-BDS n'est pas public (recherche faite) : seuls la largeur (260 caractères) et les types d'enregistrement B00 à B06 sont connus | Modèle marqué **indicatif**, positions documentées pour vérification ; aucun dépôt réel sans contrôle |
| Troncature | Un identifiant (n° d'affiliation, d'immatriculation) aurait pu être tronqué silencieusement en largeur fixe | Textes complétés de zéros traités comme les nombres : jamais tronqués, anomalie |
| Test | Une valeur attendue mal écrite dans un test de ma part (référence SEPA) | Test corrigé ; le fichier produit était juste |

### 6. Écarts assumés et non encore intégré

| Élément | Prévu |
|---|---|
| Structure officielle du fichier CNSS e-BDS et reprise du fichier préétabli de la CNSS | À valider avec le cahier des charges CNSS (vous ou votre expert) |
| Formats de virement propres à chaque banque marocaine ou ivoirienne | À paramétrer avec le moteur (CSV / largeur fixe), sur la base des spécifications de vos banques |
| Déclarations IR (état 9421), CIMR, CNPS Côte d'Ivoire | Modèles à créer avec le moteur, selon les spécifications |
| Validation des changements de RIB par circuit configurable (workflow) ou demande par le collaborateur lui-même | À concevoir (choix actuel : gestion paie + validation par une autre personne) |
| Envoi direct à la banque (EBICS, API) | Non prévu |

### 7. À faire de votre côté

1. La migration est **appliquée sur Aiven** et les droits synchronisés. **Redémarrez** votre `pnpm dev`.
2. Sur un collaborateur : **Éléments de paie → Coordonnées bancaires → Nouvelles coordonnées** (gestionnaire paie), puis validation par **un autre compte** (responsable paie).
3. **Paie → Exports → Depuis la bibliothèque** : installez un modèle, ouvrez l'onglet **Aperçu**, puis adaptez-le à votre banque ou à votre comptable.
4. Sur une période **clôturée** : **Fichiers de paie → Contrôler → Produire le fichier**.
5. Faites vérifier les modèles (fiche `docs/payroll/exports-a-verifier.md`) : banque (virements), comptable (journal), CNSS (bordereau, structure indicative).
6. Pour la déclaration CNSS : renseignez le **n° d'affiliation** sur la fiche société et le **n° d'immatriculation** de chaque salarié (pièce « Sécurité sociale » du dossier).

### 8. Décision attendue

Validez-vous les coordonnées bancaires et le moteur d'exports (6.12) ? La paie (T5-15 à T5-17) serait alors complète pour un premier pays. Je proposerai ensuite la suite du plan (docs/09) : recrutement, formation, entretiens, talents, temps et activités. Vous pouvez aussi préférer d'autres modèles de déclaration avant cela.

---

## Incrément 6.13 — Notifications dans l'application et par e-mail (textes paramétrables, préférences, relances)

> Date : 2026-11-12 — Statut : **validé (2026-11-12)**. Choix : envoi **SMTP + dossier local** ; e-mails **personnalisés** (le client compose ses textes) ; textes **paramétrables par client** ; compléments : **préférences utilisateur**, **relances des validations**, **liens d'activation par e-mail** (ADR-066).

### 1. Synthèse

Les personnes concernées sont désormais prévenues, dans l'application et par e-mail, dans leur langue.

- **Cloche** en haut de l'écran : nombre de notifications non lues, dernières notifications ; un clic marque comme lu et ouvre la page concernée ; « Tout marquer comme lu ».
- **Événements notifiés** (20) :
  - validations : demande à valider (titulaire de la tâche et ses délégataires du moment), relances, décision au demandeur (et à la personne absente pour ses congés), demande non aboutie ;
  - congés : absence saisie ou annulée par les RH ;
  - délégations : reçue, retirée ;
  - imports : simulation terminée, import terminé ;
  - paie : calcul terminé, coordonnées bancaires à valider (validateurs habilités sur ce collaborateur), validées ou refusées (à l'auteur de la saisie), bulletin disponible (à chaque salarié payé, à la clôture) ;
  - sécurité : activation du compte, réinitialisation et changement du mot de passe, double authentification activée.
- **Textes personnalisés** (Administration → Notifications → Textes) : titre (objet de l'e-mail) et texte de chaque notification, par langue (fr, en, ar) ; variables insérées d'un clic ; passage conditionnel `{{#commentaire}}…{{/commentaire}}` ; contrôle immédiat ; aperçu de l'e-mail aux couleurs du client ; retour au texte standard.
- **Variables contrôlées** : chaque notification n'expose que ses variables ; **aucune donnée confidentielle** (montant, salaire, coordonnées bancaires, motif d'absence) n'est proposée.
- **Préférences** (Mon compte → Notifications) : e-mail oui / non par catégorie ; les notifications dans l'application restent actives ; les e-mails de sécurité ne se désactivent pas.
- **Relances** (Administration → Notifications → Relances) : première relance après N jours sans décision, puis tous les M jours, au plus K fois ; 0 = aucune relance ; envoi automatique toutes les heures, ou à la demande.
- **Liens d'activation et de réinitialisation** envoyés par e-mail au titulaire (aussi pour l'administrateur créé par le SuperAdmin) : ils ne sont plus affichés à l'administrateur. Sans envoi configuré, le lien est remis comme avant.
- **Journal des envois** : destinataire, notification, statut (en attente, envoyé, échec, annulé), date, cause d'un échec — sans le contenu.

**698 tests automatisés** sont verts (678 avant).

### 2. Livrables

| Exigence | Réalisation | Vérification |
|---|---|---|
| **Notifications dans l'application** | Cloche, non lues, lu / tout lu, liens internes ; 20 événements branchés sur les modules existants | Intégration (notifications, paie, imports) + E2E |
| **E-mails** | File d'envoi dans l'API, contenu chiffré puis effacé, nouvelles tentatives, journal ; SMTP (STARTTLS exigé), fichiers .eml en développement | Unitaires (SMTP réel, fichiers) + intégration (fichiers .eml lus) |
| **Textes paramétrables** | Par événement et par langue, variables contrôlées, blocs conditionnels, aperçu, retour au standard | Unitaires + intégration + E2E |
| **Préférences** | E-mail par catégorie ; sécurité imposée (API et base) | Intégration + base + E2E |
| **Relances** | Réglage du client, une relance par échéance, nombre maximal, délégataires | Intégration |
| **Liens par e-mail** | Activation et réinitialisation (client et SuperAdmin) ; lien jamais renvoyé ni conservé en clair | Intégration |
| **Droits** | `notification.settings:manage` (administration, périmètre tenant) ; chaque utilisateur ne voit que ses notifications | Intégration |

### 3. Sécurité et intégrité

| Mesure | Détail |
|---|---|
| Données confidentielles | Catalogue fermé de variables par événement ; aucune donnée C3 proposée (test du catalogue) ; le motif d'une absence ne figure jamais dans un e-mail (test) |
| Contenu des e-mails | Chiffré dans la file ; effacé dès l'envoi, l'échec ou l'annulation — garanti par la base ; seules les métadonnées restent au journal (90 jours) |
| Liens d'activation | Envoyés au seul titulaire ; jamais renvoyés à l'administrateur ni conservés en clair (test : le contenu chiffré ne contient ni le jeton ni le lien) |
| Injection | Titre sur une ligne (aucune injection d'en-tête d'e-mail) ; valeurs échappées dans le HTML ; aperçu affiché dans un cadre isolé ; une valeur n'est jamais réinterprétée comme variable |
| Hameçonnage | Liens des notifications limités aux pages de l'application (contrôle de la base) |
| Atomicité | Notification et e-mail créés dans la transaction de l'action : une action annulée ne notifie personne ; jamais deux fois la même notification (clé d'unicité) |
| Destinataires | Comptes actifs seulement ; l'auteur d'une action n'est pas notifié de sa propre action ; validateurs bancaires évalués avec leurs propres droits et périmètres ; un compte désactivé entre-temps ne reçoit plus l'e-mail |
| Isolation | Notifications, textes et journal par client ; le worker n'a aucun accès ; le SuperAdmin ne peut que lire les textes et ajouter un e-mail d'invitation à la file |
| Conservation | Notifications 180 jours, journal des envois 90 jours (paramétrables) |

### 4. Tests automatisés

| Package | Unitaires | Intégration | E2E |
|---|---|---|---|
| `@ghr/api` | 138 (+7 : mise en forme par langue, rendu et blocs, échappement HTML et arabe de droite à gauche, délais de reprise, envoi SMTP réel, STARTTLS exigé, fichiers .eml) | 196 (+5 : validateur puis demandeur prévenus avec e-mail réel, textes contrôlés et isolation, relances, liens par e-mail, compte désactivé ; suites paie et imports complétées) | — |
| `@ghr/contracts` | 37 (+5 : catalogue complet et sans donnée confidentielle, contrôle et rendu des textes) | — | — |
| `@ghr/database` | 29 | 128 (+2 : contenu effacé après envoi, sécurité imposée, liens internes, accès du worker et du SuperAdmin) | — |
| Autres packages | 126 | 8 | — |
| `@ghr/e2e` | — | — | 36 (scénario notifications : cloche, texte refusé puis enregistré avec aperçu, relances, journal, préférences) |
| **Total** | **330** | **332** | **36** |

Toutes les vérifications passent : lint, typecheck, dépendances et formatage. L'OpenAPI est régénéré : 225 (+11) chemins. La migration est appliquée sur Aiven ; la différence base / schéma est vide.

### 5. Incidents et corrections (transparence)

| Sujet | Constat | Correction |
|---|---|---|
| Interprétation | Votre réponse « mails personnalisés » à la question sur le contenu des e-mails | Le client compose le contenu de ses e-mails ; les variables confidentielles restent exclues (à confirmer) |
| Comptes des imports | Les lignes ignorées à l'exécution n'étaient pas comptées « en erreur » | Corrigé avant livraison (test) |
| Requêtes simultanées | Deux lectures lancées en parallèle dans une même transaction | Rendues successives |
| Préférences | La case cochée revenait un instant à l'ancien état avant la réponse du serveur (détecté par le test E2E) | Choix affiché immédiatement |

### 6. Écarts assumés et non encore intégré

| Élément | Prévu |
|---|---|
| Nœud « notification » dans les circuits de validation (message libre à une étape) | À concevoir avec le concepteur de workflows |
| Résumé quotidien par e-mail (non retenu à ce stade) | Possible plus tard |
| Échéances des contrats (fin de période d'essai, fin de CDD), documents expirés | Avec un tableau des échéances RH |
| Escalade automatique d'une tâche en retard vers un autre validateur | À concevoir (les relances sont en place) |
| Logo du client dans les e-mails | Nom et couleur du client seulement |
| Renvoi d'un e-mail en échec | Émettre un nouveau lien ou refaire l'action |
| Notifications instantanées (sans attendre l'actualisation d'une minute) | Possible plus tard (WebSocket) |

### 7. À faire de votre côté

1. La migration est **appliquée sur Aiven** et les droits synchronisés. **Redémarrez** votre `pnpm dev`.
2. **En développement, rien n'est envoyé** : chaque e-mail est écrit dans le dossier `.mail` à la racine du projet ; ouvrez les fichiers `.eml` avec Outlook. Les liens d'activation y sont désormais (ils ne s'affichent plus à l'administrateur).
3. Pour un envoi réel, renseignez dans `.env` : `MAIL_TRANSPORT=smtp`, `MAIL_SMTP_HOST`, `MAIL_SMTP_PORT`, `MAIL_SMTP_USER`, `MAIL_SMTP_PASSWORD`, `MAIL_FROM` (voir `.env.example`).
4. Essayez : une demande de congé (le manager est prévenu), sa validation (le demandeur est prévenu), **Administration → Notifications** (textes, aperçu, relances, journal), **Mon compte → Notifications** (préférences).

### 8. Décision attendue

Validez-vous les notifications (6.13) ? Je proposerai ensuite la suite du plan (docs/09) : recrutement, formation, entretiens, talents, temps et activités.

---

## Incrément 6.14 — Formation et compétences (catalogue, demandes, sessions, évaluations, plan et budget)

> Date : 2026-11-12 — Statut : **validé (2026-11-13)**. Choix : livraison **en une fois** ; demandes **par tous, validées par un circuit** (saisie RH directe possible) ; **référentiel simple de compétences** dès maintenant ; attestation **PDF générée** (ADR-067).

### 1. Synthèse

La formation est pilotée de bout en bout, de la demande à l'attestation, sans ressaisie.

- **Paramétrage** (Formation → Paramétrage) :
  - domaines, organismes (interne / externe, n° d'agrément) ;
  - motifs de demande, avec ou sans précision obligatoire ; six motifs standard à installer d'un clic ;
  - questionnaires d'évaluation à chaud et à froid (note de 1 à 5, oui / non, choix, texte libre ; répondant : le participant ou son manager) ;
  - texte de l'attestation (variables, signataire, ville) avec aperçu PDF ;
  - compétences : catégories (techniques, comportementales) et compétences, niveaux 1 à 4 (notions, pratique, maîtrise, expert).
- **Catalogue** commun à toutes les sociétés : durée, modalité, coût indicatif, objectifs pédagogiques, compétences développées (niveau visé), questionnaires à chaud et à froid, délai de l'évaluation à froid.
- **Demandes** (motif obligatoire) :
  - le collaborateur pour lui-même, le manager pour son équipe, les RH pour leur périmètre ; formation du catalogue ou hors catalogue ;
  - validation par le circuit « Demande de formation » (configurable comme les autres) ; sans circuit actif, seule la saisie RH directe est possible ;
  - jamais de décision sur sa propre formation ; retrait par le demandeur tant qu'elle est en attente.
- **Sessions par société** : dates, durée, lieu, formateur, places, coût total dans la devise de la société ; inscription directe ou au titre d'une demande approuvée ; présence, heures suivies et résultat ; annulation motivée (participants prévenus).
- **Clôture d'une session** (chaque présence notée) :
  - demandes « réalisées » ;
  - compétences acquises au niveau visé (sauf échec) ;
  - évaluation à chaud ouverte et notifiée, évaluation à froid programmée puis notifiée à l'échéance ;
  - attestations PDF disponibles (gestionnaire et intéressé) ;
  - la session est ensuite figée.
- **Mon espace** : mes formations, mes attestations, mes évaluations à remplir.
- **Plan et budget** par société et par année : budget saisi ; **réalisé** (sessions réalisées), **engagé** (sessions à venir), **prévu** (demandes approuvées non encore inscrites), **disponible** — calculés, par domaine ; heures, stagiaires, sessions.
- **Compétences sur la fiche collaborateur** : niveau retenu et ses origines — auto-déclarée (soi-même), évaluée (manager, RH), acquise en formation.
- **Notifications** : inscription, session annulée, évaluation à remplir ; décisions des demandes par le circuit.

**709 tests automatisés** sont verts (698 avant).

### 2. Livrables

| Exigence | Réalisation | Vérification |
|---|---|---|
| **Catalogue et référentiels** | Domaines, organismes, motifs (+ standard), formations, questionnaires, attestation | Intégration + E2E |
| **Demandes motivées** | Circuit configurable, saisie RH directe, motif et précisions, retrait, annulation, origine | Intégration + E2E |
| **Sessions** | Places, inscriptions (dont sur demande), présences, heures, résultat, annulation, clôture | Intégration + base + E2E |
| **Évaluations à chaud / à froid** | Questionnaires dédiés, réponses contrôlées, remise définitive, résultats agrégés sans nominatif, notification à l'échéance | Unitaires + intégration |
| **Attestations** | PDF à la demande (texte du client, logo, couleur, signataire) | Unitaire + intégration + E2E |
| **Plan et budget** | Budget annuel par société, consommation calculée par domaine | Intégration |
| **Compétences** | Référentiel, niveaux, auto-déclaration, évaluation, acquisition en formation | Intégration |
| **Droits** | Responsable formation (tout, dans son périmètre) ; DRH, gestionnaire RH, manager, salarié (catalogue, demandes, compétences dans leur périmètre) ; auditeur (lecture) | Intégration (rôles système, périmètres restreints) |

### 3. Sécurité et intégrité

| Mesure | Détail |
|---|---|
| Séparation des tâches | Le demandeur et la personne concernée ne valident jamais ; pas de saisie RH directe pour soi ; pas d'inscription de soi-même sans demande approuvée par une autre personne |
| Périmètres | Sessions, demandes, plans et compétences filtrés par périmètre (société, équipe, soi-même) ; hors périmètre : introuvable |
| Immuabilité | Session réalisée ou annulée et ses participants figés (triggers) ; évaluation remise définitive ; questionnaire figé dès sa première utilisation (questions copiées dans chaque évaluation) ; aucune suppression de session, inscription, demande ou évaluation |
| Cohérence | Une inscription active par personne et par session (index unique) ; niveaux 1 à 4 ; dates, coûts et motif d'annulation contrôlés par la base |
| Évaluations | Résultats agrégés (moyennes, oui, répartition, commentaires) sans nom ; seul le répondant désigné répond |
| Isolation | Aucune donnée visible d'un autre client ; le worker n'a aucun accès ; modules sous licence (`skill`, `training`) |

### 4. Tests automatisés

| Package | Unitaires | Intégration | E2E |
|---|---|---|---|
| `@ghr/api` | 139 (+1 : attestation PDF) | 200 (+4 : catalogue et références ; demandes et circuit ; sessions, clôture, compétences, attestation, évaluations, plan, isolation ; compétences et droits) | — |
| `@ghr/contracts` | 40 (+3 : réponses aux questionnaires, questionnaires mal formés, catalogue et demandes) | — | — |
| `@ghr/database` | 29 | 130 (+2 : session figée, dates, motif d'annulation, suppression interdite ; niveaux, accès du worker) | — |
| Autres packages | 126 | 8 | — |
| `@ghr/e2e` | — | — | 37 (+1 : motifs standard, formation, demande RH, session, inscription sur demande, présence, clôture, attestation) |
| **Total** | **334** | **338** | **37** |

Toutes les vérifications passent : lint, typecheck, dépendances et formatage. L'OpenAPI est régénéré : 263 chemins (+38). La migration est appliquée sur Aiven ; la différence base / schéma est vide.

### 5. Incidents et corrections (transparence)

| Sujet | Constat | Correction |
|---|---|---|
| Écart à la conception | docs/02 prévoyait les évaluations « via Form Builder » ; celui-ci sert aux fiches d'objets (un formulaire par objet), pas aux questionnaires | Questionnaires d'évaluation dédiés à la formation |
| Création d'une formation | Erreur 500 détectée par les tests sur l'enregistrement des compétences visées | Corrigé avant livraison |
| Mutualisation | Fonctions PDF de la paie réutilisées par l'attestation | Déplacées dans le socle commun (comportement inchangé) |

### 6. Écarts assumés et non encore intégré

| Élément | Prévu |
|---|---|
| Dépôt de l'attestation de l'organisme dans le dossier (GED) | Après l'installation de MinIO |
| Compétences requises par emploi / poste, matrice et écarts | Avec les entretiens et les talents |
| Historique des formations sur la fiche collaborateur | Visible dans « Mon espace » et dans les sessions ; sur la fiche : plus tard |
| Remboursements CSF / OFPPT (Maroc), FDFP (Côte d'Ivoire) | À concevoir (suivi des dossiers et des montants) |
| Formateurs internes liés aux dossiers, salles et ressources | Plus tard (formateur saisi en texte) |
| Inscription en libre-service à une session ouverte | Plus tard (aujourd'hui : demande, puis inscription par les RH) |

### 7. À faire de votre côté

1. La migration est **appliquée sur Aiven** et les droits synchronisés. **Redémarrez** votre `pnpm dev`.
2. Activez les modules **Compétences** (`skill`) puis **Formation** (`training`) pour vos clients depuis l'espace SuperAdmin.
3. **Formation → Paramétrage** : ajoutez les motifs standard, vos organismes, vos questionnaires et le texte de l'attestation ; puis vos compétences.
4. **Workflows** : créez et activez un circuit « Demande de formation » (par exemple : manager N+1) pour que les collaborateurs puissent faire des demandes.
5. Attribuez le rôle **Responsable formation** (périmètre société ou tout l'espace).

### 8. Décision attendue

Validez-vous la formation et les compétences (6.14) ? Je proposerai ensuite les entretiens et la performance (campagnes, objectifs, formulaires par population, plans de développement), qui s'appuieront sur ces compétences.

---

## Incrément 6.15 — Entretiens et performance (campagnes, grilles par population, objectifs, plan de développement)

> Date : 2026-11-13 — Statut : **validé (2026-11-13)**. Choix : **étapes par campagne** ; grilles **par population** ; objectifs **individuels pondérés** ; complément : **plan de développement** (ADR-068).

### 1. Synthèse

Les entretiens se déroulent entièrement dans l'application, de la campagne à la signature.

- **Grilles** (Entretiens → Grilles), composées de sections dans l'ordre de l'entretien :
  - objectifs de l'année (taux d'atteinte, note pondérée calculée) ;
  - objectifs de l'année suivante, fixés pendant l'entretien ;
  - compétences du référentiel avec niveau attendu ;
  - questions notées ou libres, remplies par le collaborateur, le manager ou les deux ;
  - plan de développement ;
  - appréciation globale (de « insuffisant » à « exceptionnel ») et commentaire.
  Une grille est figée dès qu'elle a servi.
- **Campagnes** (annuelle, mi-année, fin de période d'essai…) :
  - sociétés concernées, date d'embauche limite, échéance ;
  - étapes choisies : auto-évaluation, revue RH, signature ;
  - grille par défaut et règles « population → grille » (société, emploi, unité) ;
  - prévisualisation avant lancement : personnes concernées, grille de chacun, évaluateurs manquants ;
  - lancement : un entretien par personne, évaluateur = manager N+1, chacun prévenu ; clôture : entretiens non terminés annulés.
- **Déroulé d'un entretien** : auto-évaluation → entretien par le manager → revue RH (valider ou renvoyer) → signatures (le collaborateur peut commenter) → terminé et figé.
- **Visibilité** :
  - le collaborateur découvre l'évaluation, l'appréciation, les taux d'atteinte et le plan à l'étape des signatures ;
  - le manager voit l'auto-évaluation une fois remise ;
  - les RH voient les entretiens de leur périmètre.
- **Objectifs** : poids dont la somme fait 100, indicateur, cible ; taux d'atteinte saisi par le manager ; objectifs de l'année suivante repris à l'entretien suivant.
- **Plan de développement** : actions (formation, accompagnement, parrainage, mobilité, projet…) avec échéance et avancement. Une action « formation » devient, à la fin de l'entretien, une **demande de formation** soumise au circuit de validation.
- **Collaborateur sans compte** : pas d'auto-évaluation ; la signature du manager suffit.
- **Notifications** : auto-évaluation ouverte, entretien à conduire, à signer, terminé.

**715 tests automatisés** sont verts (709 avant).

### 2. Livrables

| Exigence | Réalisation | Vérification |
|---|---|---|
| **Grilles par population** | Six types de sections, contrôle de structure, grille figée après usage, règles de population | Unitaires + intégration + E2E |
| **Campagnes** | Étapes au choix, prévisualisation, lancement, clôture | Intégration + E2E |
| **Étapes de l'entretien** | Auto-évaluation, entretien, revue RH (renvoi possible), signatures, fin | Intégration + E2E |
| **Objectifs pondérés** | Poids = 100, taux d'atteinte, note calculée, objectifs de l'année suivante | Unitaires + intégration |
| **Plan de développement** | Actions, avancement après l'entretien, demande de formation automatique | Intégration |
| **Droits** | DRH (tout), gestionnaire RH (lecture et suivi), manager (son équipe), salarié (soi), auditeur (lecture) | Intégration (rôles système) |

### 3. Sécurité et intégrité

| Mesure | Détail |
|---|---|
| Séparation des tâches | Personne n'évalue son propre entretien ; le collaborateur ne modifie ni objectifs ni plan ; seule l'étape en cours est modifiable, par la personne concernée |
| Confidentialité | Évaluation du manager masquée au collaborateur jusqu'aux signatures ; auto-évaluation masquée au manager jusqu'à son envoi ; données classées C2, lecture RH filtrée par périmètre |
| Immuabilité | Entretien terminé ou annulé figé par la base (trigger), sections de la grille jamais modifiées ; aucune suppression de campagne, d'entretien ou d'action |
| Cohérence | Poids 1 à 100, taux d'atteinte 0 à 200 %, appréciation 1 à 5, dates de fin et d'annulation cohérentes (contrôles de la base) |
| Formation | La demande issue du plan suit toujours le circuit ; sans circuit actif ou sans module Formation, rien n'est créé et l'action l'indique |
| Isolation | Aucun entretien visible d'un autre client ni d'une personne hors de son rôle ; le worker n'a aucun accès ; module sous licence `performance` |

### 4. Tests automatisés

| Package | Unitaires | Intégration | E2E |
|---|---|---|---|
| `@ghr/api` | 139 | 201 (+1 : grille, campagne, lancement, étapes et visibilité, objectifs, plan et demande de formation, revue RH, signatures, collaborateur sans compte, évaluateur, figement, clôture, isolation) | — |
| `@ghr/contracts` | 43 (+3 : complétude par partie, note des objectifs, grilles incohérentes) | — | — |
| `@ghr/database` | 29 | 131 (+1 : poids et taux, suppression interdite, accès du worker) | — |
| Autres packages | 126 | 8 | — |
| `@ghr/e2e` | — | — | 38 (+1 : grille, campagne, lancement, évaluateur désigné, évaluation terminée) |
| **Total** | **337** | **340** | **38** |

Toutes les vérifications passent : lint, typecheck, dépendances et formatage. L'OpenAPI est régénéré : 284 chemins (+21). La migration est appliquée sur Aiven ; la différence base / schéma est vide.

### 5. Incidents et corrections (transparence)

| Sujet | Constat | Correction |
|---|---|---|
| Écart à la conception | docs/06 prévoyait les grilles via le Form Builder et un circuit de workflow pour les étapes | Grilles dédiées (sections typées) et machine à états propre aux entretiens, plus lisible pour un processus fixe |
| Accès aux pages | Une page ouverte à tous (liste de droits vide) aurait été refusée à tout le monde | Règle d'accès corrigée : liste vide = tout utilisateur connecté |

### 6. Écarts assumés et non encore intégré

| Élément | Prévu |
|---|---|
| Mise à jour des compétences du dossier à la signature, évaluation du potentiel | Non retenus à ce stade (votre choix) ; prêts à être ajoutés avec les talents (matrice 9 cases) |
| Tableau d'avancement par manager et relances des entretiens en retard | Non retenus à ce stade ; la liste de la campagne montre déjà l'étape de chacun |
| Objectifs en cascade (société → équipe → individu) | Non retenus (votre choix) |
| Entretien en PDF (impression, archivage GED) | Plus tard (avec MinIO pour l'archivage) |
| Évaluateur N+2, entretiens à plusieurs évaluateurs (360°) | Plus tard |

### 7. À faire de votre côté

1. La migration est **appliquée sur Aiven** et les droits synchronisés. **Redémarrez** votre `pnpm dev`.
2. Activez le module **Entretiens et performance** (`performance`, qui requiert Compétences) depuis l'espace SuperAdmin.
3. **Entretiens → Grilles** : créez une grille (par exemple objectifs, compétences, questions, plan de développement, appréciation globale).
4. **Entretiens → Campagnes** : créez une campagne, vérifiez la prévisualisation, puis lancez-la. Désignez un évaluateur pour les personnes sans manager.
5. Pour que les actions « formation » deviennent des demandes : gardez un circuit « Demande de formation » actif.

### 8. Décision attendue

Validez-vous les entretiens et la performance (6.15) ? Je proposerai ensuite la carrière et les talents (matrice 9 cases, postes clés, successions, vue 360° du collaborateur), puis le recrutement et les temps.

---

## Complément sécurité — Mot de passe provisoire fixé par l'administrateur

> Date : 2026-11-13 — Statut : **validé** (2026-11-13). Choix : **mot de passe provisoire** ; le lien par e-mail reste disponible à côté (ADR-069).

### 1. Synthèse

Un administrateur peut débloquer un compte sans e-mail : il fixe un **mot de passe provisoire** et le remet en main propre à l'utilisateur.

- **Fiche utilisateur → « Mot de passe provisoire »** :
  - le mot de passe est **généré** (recommandé : quatre groupes de caractères faciles à lire et à dicter) ou **saisi** ;
  - il est affiché **une seule fois** et reste valable **72 heures** ;
  - au même moment, les sessions ouvertes de l'utilisateur, ses liens en cours et ses connexions entamées sont fermés ;
  - l'utilisateur reçoit un e-mail de sécurité, qui ne contient **jamais** le mot de passe ;
  - un compte encore **invité** est activé sans e-mail et son lien d'invitation est annulé.
- **À la connexion suivante** :
  1. identifiants ;
  2. **double authentification** si elle est active ou exigée (jamais contournée) ;
  3. **« Choisissez votre mot de passe »** : soumis à la politique du client et à l'historique, il doit différer du provisoire ;
  4. ouverture de la session.
  Aucune session n'est ouverte tant que le provisoire n'a pas été remplacé.
- **Provisoire expiré** : la connexion est refusée avec un message clair (« demandez-en un nouveau à votre administrateur »). Ce message n'apparaît qu'après un mot de passe exact.
- La fiche indique « mot de passe provisoire à changer (jusqu'au …) » ou « expiré ».

**723 tests automatisés** sont verts (715 avant).

### 2. Livrables

| Exigence | Réalisation | Vérification |
|---|---|---|
| Fixer un mot de passe provisoire | Généré ou saisi, affiché une fois, 72 h, sessions / liens / étapes fermés, compte invité activé | Intégration + E2E |
| Changement obligatoire | Étape après la double authentification, contrôlée par la politique et l'historique, puis session | Intégration + E2E |
| Expiration | Refus explicite après 72 h ; un nouveau provisoire remplace l'ancien | Intégration |
| Droits | Droit « Réinitialiser le mot de passe » (administrateur, ou rôle personnalisé de support) ; jamais sur soi ni sur un compte plus privilégié ; DRH refusé | Intégration (rôles système + rôle restreint) |

### 3. Sécurité et intégrité

| Mesure | Détail |
|---|---|
| Confidentialité | Le provisoire n'est ni journalisé, ni envoyé par e-mail, ni conservé en clair. La réponse n'est pas mise en cache. Un mot de passe saisi par l'administrateur n'est jamais renvoyé. L'administrateur ne connaît jamais le mot de passe définitif |
| Pas de fuite d'historique | Le provisoire saisi est contrôlé par la politique (longueur, mots de passe courants, nom du compte), mais pas par l'historique : sinon l'administrateur pourrait vérifier si un mot de passe a déjà été utilisé par l'utilisateur |
| Double authentification | Toujours demandée avant le changement, pour que le provisoire seul ne suffise pas à fixer un mot de passe durable |
| Séparation des tâches | Jamais sur son propre compte ni sur un compte qui détient des droits que l'on n'a pas. Une authentification récente est exigée |
| Usage unique | L'étape de changement ne sert qu'une fois (consommation conditionnelle). Tout mot de passe choisi par l'utilisateur lève le provisoire |
| Base de données | Contrôle « échéance ⇒ changement exigé ». Le SuperAdmin ne peut ni lire ni modifier ces colonnes |
| Traçabilité | Audit `user.temporary_password_set` (généré ou saisi, activation) puis `auth.password_changed` (motif : provisoire) |

### 4. Tests automatisés

| Package | Unitaires | Intégration | E2E |
|---|---|---|---|
| `@ghr/api` | 140 (+1 : générateur — format, unicité, politiques extrêmes jusqu'à 128 caractères) | 205 (+4 : parcours complet avec double authentification, saisie et activation d'un invité, expiration, droits) | — |
| `@ghr/database` | 29 | 133 (+2 : le SuperAdmin ne lit ni ne modifie le mot de passe provisoire) | — |
| `@ghr/contracts` | 43 | — | — |
| Autres packages | 126 | 8 | — |
| `@ghr/e2e` | — | — | 39 (+1 : l'administrateur fixe le provisoire, le collaborateur le remplace à la connexion) |
| **Total** | **338** | **346** | **39** |

Lint, typecheck et build passent. L'OpenAPI est régénéré : 286 chemins (+2). La migration est appliquée sur Aiven ; la différence base / schéma est vide.

### 5. Incidents et corrections (transparence)

| Sujet | Constat | Correction |
|---|---|---|
| Création d'un client par le SuperAdmin | Après l'ajout de la colonne, le provisionnement échouait (500) : Prisma insère explicitement la valeur par défaut, et le rôle SuperAdmin n'avait pas le droit d'insertion sur la nouvelle colonne | Droit d'insertion ajouté pour cette seule colonne (aucune lecture). Couvert par tous les tests de provisionnement |
| Générateur | Pour une politique de 125 à 128 caractères, le format à tirets aurait dépassé le maximum et la génération aurait bouclé | Sans séparateurs dans ce cas extrême. Couvert par un test unitaire |

### 6. À faire de votre côté

1. La migration est **appliquée sur Aiven**. **Redémarrez** votre `pnpm dev`.
2. **Utilisateurs → (un utilisateur) → Mot de passe provisoire**. Gardez « Le générer », notez le mot de passe affiché et remettez-le à la personne.
3. La personne se connecte avec ce mot de passe, puis choisit le sien.

### 7. Décision attendue

Validez-vous le mot de passe provisoire ? Je passe ensuite à la **carrière et aux talents** (matrice 9 cases, postes clés, successions, vue 360° du collaborateur).

---

## Incrément 6.16 — Carrière et talents (revues par comité, matrice 9 cases, postes clés et successions, viviers, mobilité, feedback 360°, vue 360°)

> Date : 2026-11-14 — Statut : **validé** (2026-11-14). Choix : **postes nominatifs** ; **performance reprise de l'entretien et potentiel évalué en revue** ; **revues par comité** ; contenu : vue 360°, souhaits de mobilité, risque de départ et viviers, feedback 360° multi-évaluateurs, matrice 9 cases (ADR-070).

### 1. Synthèse

Le menu **Carrière et talents** réunit tout le suivi des talents, avec des onglets selon le rôle.

- **Revues des talents** (pilote : DRH), en quatre temps :
  1. **Préparation** : sociétés, unité éventuelle (sous-unités comprises), comité, échéance.
  2. **Lancement** : un positionnement par personne. Le manager N+1 est chargé de proposer. La **performance** est reprise du dernier entretien terminé : appréciation 1-2 → bas, 3 → moyen, 4-5 → élevé.
  3. **Propositions du manager** : le **potentiel** est noté sur les critères du client (aspiration, capacité, agilité d'apprentissage, engagement, modifiables), chacun de 1 à 3. Le manager indique aussi le risque et l'impact de départ, et peut ajuster la performance en le justifiant.
  4. **Calibrage par le comité**, puis **clôture**. Les propositions non calibrées sont retenues telles quelles, puis tout est figé et historisé.

  Personne ne se positionne soi-même.
- **Matrice 9 cases** (performance × potentiel) :
  - chaque case est nommée (de « À accompagner » à « Étoile ») et affiche son effectif ;
  - un clic sur une case filtre la liste ;
  - les hauts potentiels sont les cases 6, 8 et 9.
- **Postes clés** :
  - poste nominatif (société, titulaire), poste clé et son motif ;
  - plan de succession : successeurs, maturité (maintenant, 1-2 ans, 3-5 ans) et rang ;
  - **carte des risques** : la vacance ou le risque de départ du titulaire, croisés avec la profondeur du vivier de successeurs.
- **Viviers** (par exemple hauts potentiels) :
  - membres historisés : un retrait est daté et rien n'est effacé ;
  - suggestions automatiques : les hauts potentiels de la dernière revue close.
- **Mobilité** :
  - le collaborateur exprime ses souhaits (métier, lieu, échéance) ;
  - son manager est prévenu et peut donner son avis, comme les RH ;
  - le collaborateur peut retirer son souhait.
- **Feedback 360°** :
  - lancé par les RH ou le manager, avec des répondants nommés (pairs, collaborateurs, clients internes, manager, auto-évaluation) ;
  - les résultats ne sont restitués **qu'à la clôture**, regroupés et **anonymisés** en dessous du seuil du client (3 par défaut) ; l'auto-évaluation et le manager font exception, ce qui est annoncé aux répondants ;
  - aucune réponse individuelle n'est jamais consultable.
- **Vue 360°**, accessible depuis la fiche collaborateur :
  - parcours, compétences, entretiens, formations suivies, mobilité et feedbacks ;
  - les données confidentielles (matrice, risque de départ, successions, viviers) sont réservées aux RH et au manager ; elles ne sont **jamais** montrées à la personne elle-même.

**739 tests automatisés** sont verts (723 avant).

### 2. Livrables

| Exigence | Réalisation | Vérification |
|---|---|---|
| **Revues par comité** | Préparation, lancement, propositions, calibrage, clôture figée ; comité sans rôle particulier | Intégration + E2E |
| **Matrice 9 cases** | Performance de l'entretien (ajustable avec justification), potentiel par critères paramétrables, cases nommées, filtre | Unitaires + intégration + E2E |
| **Postes nominatifs, successions** | Titulaire unique, successeurs et maturité, risque calculé, titulaire suggéré | Unitaires + intégration + E2E |
| **Risque de départ, viviers** | Risque et impact de départ en revue, carte des risques, viviers et suggestions | Intégration |
| **Souhaits de mobilité** | Expression, avis du manager, notification, retrait | Intégration |
| **Feedback 360°** | Questionnaires paramétrables, répondants contrôlés, anonymat par seuil, résultats après clôture | Unitaires + intégration |
| **Vue 360°** | Consolidation de tous les modules, données confidentielles réservées | Intégration |
| **Droits** | DRH (tout), gestionnaire RH et manager (lecture talents et feedbacks de leur périmètre), auditeur (lecture), salarié (ses souhaits et ses questionnaires) | Intégration (rôles système) |

### 3. Sécurité et intégrité

| Mesure | Détail |
|---|---|
| Séparation des tâches | Personne ne se positionne, ne se calibre ni ne lance de feedback sur soi-même ; seul le comité calibre ; seul l'auteur modifie son souhait |
| Anonymat du 360° | Résultats seulement après clôture (une lecture en cours trahirait l'auteur d'une réponse) ; groupes sous le seuil regroupés ou masqués ; commentaires triés ; ni identité ni réponse individuelle restituée ; la personne évaluée ne voit pas la liste des répondants |
| Confidentialité | Matrice, risque de départ, successions et viviers : réservés à la lecture des talents (filtrée par périmètre), jamais montrés à l'intéressé |
| Immuabilité | Revue close et ses positionnements figés par la base ; réponse 360° envoyée figée ; feedback clos figé ; questionnaire et seuil copiés dans chaque demande ; critères copiés dans chaque revue |
| Cohérence (base) | Niveaux 1 à 3, appréciation 1 à 5, étapes datées, justification d'un ajustement, seuil 2 à 10, un seul poste actif par titulaire, un seul membre actif par vivier |
| Isolation | Aucune donnée d'un autre client ; le worker n'a aucun accès ; aucune suppression (seul un successeur peut être retiré d'un plan) ; module sous licence `talent` |

### 4. Tests automatisés

| Package | Unitaires | Intégration | E2E |
|---|---|---|---|
| `@ghr/api` | 140 | 211 (+6 : revue complète, successions et viviers, mobilité, feedback 360°, vue 360°, isolation et licence) | — |
| `@ghr/contracts` | 51 (+8 : cases, niveaux, carte des risques, anonymat du 360°, justification, critères) | — | — |
| `@ghr/database` | 29 | 134 (+1 : contrôles, suppressions interdites, accès du worker) | — |
| Autres packages | 126 | 8 | — |
| `@ghr/e2e` | — | — | 40 (+1 : revue, matrice, calibrage, clôture, poste clé et risque) |
| **Total** | **346** | **353** | **40** |

Toutes les vérifications passent : lint, typecheck et build. L'OpenAPI est régénéré : 322 chemins (+36). La migration est appliquée sur Aiven ; la différence base / schéma est vide.

### 5. Incidents et corrections (transparence)

| Sujet | Constat | Correction |
|---|---|---|
| Écart à la conception | docs/06 prévoyait le potentiel dans l'évaluation de l'entretien et des successions par emploi | Potentiel noté en revue des talents et postes nominatifs (vos choix) ; le modèle de données est complété en conséquence |
| Menu | Le test du menu standard ne connaissait pas la nouvelle page | Page « Carrière et talents » ajoutée à la liste attendue |

### 6. Écarts assumés et non encore intégré

| Élément | Prévu |
|---|---|
| Glisser-déposer dans la matrice pendant le calibrage | Calibrage par formulaire ; la matrice sert à visualiser et filtrer |
| Choix de l'emploi visé dans un souhait de mobilité | Saisie libre du métier ; le lien au référentiel des emplois est prévu côté API |
| Relances automatiques des propositions et des feedbacks en retard | Plus tard (avec un tableau de suivi) |
| Plans de carrière individuels, comparaison des revues dans le temps | Plus tard ; l'historique des positionnements est déjà conservé |
| Réponses 360° chiffrées en base | Protégées par l'isolation, les droits et le refus d'accès du worker ; un chiffrement applicatif pourra être ajouté |

### 7. À faire de votre côté

1. La migration est **appliquée sur Aiven**. **Redémarrez** votre `pnpm dev`.
2. Activez le module **Carrière et talents** (`talent`, qui requiert Entretiens et Formation) depuis l'espace SuperAdmin.
3. **Carrière et talents → Paramètres** : vérifiez les critères de potentiel et créez un questionnaire 360° (un modèle est proposé).
4. **Revues des talents** : créez une revue, lancez-la ; les managers proposent, le comité calibre, puis clôturez.
5. **Postes clés** : déclarez les postes clés, leurs titulaires et leurs successeurs.

### 8. Décision attendue

Validez-vous la carrière et les talents (6.16) ? Je proposerai ensuite le **recrutement** (ATS), puis les **temps et présences**.

---

## Incrément 6.17 — Temps et présences (planning, pointages, connecteurs de pointeuses, anomalies)

> Date : 2026-11-14 — Statut : **validé** (2026-11-14). Choix : **horaires + planning d'équipe** ; saisie par **pointeuses externes, application, manager et feuille de temps** ; connexions **API d'envoi, fichier déposé, interrogation planifiée** ; exploitation **anomalies seulement** (ADR-071).

### 1. Synthèse

Le menu **Temps et présences** affiche des onglets selon le rôle.

- **Horaires** :
  - modèles hebdomadaires : plage et pause de chaque jour, jours de repos, tolérance de retard ;
  - mode de saisie (pointage ou feuille de temps) ;
  - postes types (matin, après-midi…) et horaire par défaut.
- **Planning d'équipe** :
  - attribution d'un horaire à date ;
  - grille de la semaine : un clic ajuste un jour (poste type, plage, repos) ou le ramène à l'horaire ;
  - congés validés affichés ;
  - le manager gère son équipe, jamais son propre planning.
- **Ma présence** :
  - le planning du jour et les pointages ;
  - le bouton « Pointer mon arrivée / mon départ », si le client l'active, éventuellement depuis les seuls réseaux du site ;
  - ma semaine et mes anomalies ;
  - ma feuille de temps, en mode déclaratif.
- **Présences et anomalies**, recalculées après chaque changement et chaque nuit pour la veille :
  - anomalies détectées : absence non justifiée, retard au-delà de la tolérance, départ anticipé, pointage manquant, travail hors planning, feuille de temps non validée ;
  - le manager saisit ou annule un pointage avec un motif (oubli de badge…) ;
  - il justifie ou accepte l'anomalie ; un recalcul conserve sa décision tant que l'anomalie ne change pas.
- **Feuilles de temps** : heures par jour, envoi (le manager est prévenu), validation ou refus motivé (le collaborateur est prévenu).
- **Connecteurs de pointeuses**, trois façons de brancher un système existant sans développement :
  1. **Envoi par API** : la pointeuse envoie ses pointages (JSON ou CSV) à une adresse de l'outil. Elle utilise une clé propre au connecteur, affichée une seule fois et renouvelable, et une **signature HMAC horodatée** (anti-rejeu 5 min).
  2. **Fichier déposé** (CSV ou Excel) : les colonnes sont configurables (date-heure ou date + heure, format de date, valeurs « entrée / sortie »). Une **simulation** montre ce qui serait intégré ou refusé avant l'intégration.
  3. **Interrogation planifiée** : l'outil interroge l'API REST du système toutes les N minutes, avec une authentification au choix (jeton, identifiant/mot de passe, clé d'en-tête ; secret chiffré). Il reprend à partir du dernier pointage reçu et propose un bouton « Tester la connexion ».

  Dans les trois cas :
  - les personnes sont reconnues par **badge** ou **matricule** ;
  - les doublons sont écartés ;
  - chaque ligne refusée a son motif ;
  - chaque réception est inscrite au journal du connecteur.

**762 tests automatisés** sont verts (739 avant).

### 2. Livrables

| Exigence | Réalisation | Vérification |
|---|---|---|
| **Horaires et planning d'équipe** | Modèles hebdomadaires, postes types, attribution à date, ajustements, retour à l'horaire | Unitaires + intégration + E2E |
| **Pointeuses externes (connecteurs)** | Envoi signé JSON / CSV, fichier avec simulation, API interrogée avec reprise ; badges et matricules | Unitaires + intégration (serveur de pointage local) + E2E |
| **Pointage dans l'application** | Activation, réseaux autorisés, anti-doublon, refus en mode feuille de temps | Unitaires + intégration |
| **Saisie et correction par le manager** | Saisie et annulation motivées, recalcul immédiat, traitement des anomalies | Intégration |
| **Feuille de temps déclarative** | Semaine, envoi, refus motivé, validation figée, reprise dans les journées | Intégration |
| **Anomalies** | Six anomalies, congés pris en compte, calcul quotidien et à la demande | Unitaires + intégration |
| **Droits** | DRH (tout), gestionnaire RH et manager (planning, présences et validations de leur périmètre), auditeur (lecture), salarié (sa présence) | Intégration (rôles système) |

### 3. Sécurité et intégrité

| Mesure | Détail |
|---|---|
| Authentification des pointeuses | La clé n'est jamais conservée (seule son empreinte l'est) et elle est renouvelable. La signature HMAC est vérifiée en temps constant sur le corps exact reçu ; l'horodatage doit dater de moins de 5 minutes. Toute anomalie répond 401 sans détail. La licence du module est vérifiée |
| Interrogation sortante | HTTPS seulement. L'adresse résolue n'est jamais interne (bouclage, réseau privé, lien local, service de métadonnées). Pas de redirection ; délai et taille bornés. Le secret est chiffré et jamais relu |
| Traçabilité | Un pointage n'est jamais modifié ni supprimé : on l'annule avec un motif, et la base le garantit (trigger). La source de chaque pointage est conservée : pointeuse, terminal, application avec adresse IP, ou manager avec motif. Chaque réception est inscrite au journal |
| Séparation des tâches | Personne ne corrige ses propres pointages ni ne valide sa propre feuille de temps ou son propre planning |
| Cohérence (base) | Plages valides, feuilles de temps commençant un lundi, feuille validée définitive, traitement d'anomalie motivé, un badge actif unique |
| Isolation | Aucune donnée d'un autre client. Le worker n'a aucun accès : interrogations et calculs tournent dans l'API. Aucune suppression, hors retour d'un jour à l'horaire. Module sous licence `time` |

### 4. Tests automatisés

| Package | Unitaires | Intégration | E2E |
|---|---|---|---|
| `@ghr/api` | 146 (+6 : fuseaux et changements d'heure, lecture des horodatages et des dates, correspondance des champs, adresses internes, réseaux autorisés) | 218 (+7 : horaires et planning, pointage dans l'application, journées et anomalies, feuilles de temps, envoi signé, fichier et API interrogée, isolation et licence) | — |
| `@ghr/contracts` | 59 (+8 : calcul d'une journée, congés, feuilles de temps, schémas) | — | — |
| `@ghr/database` | 29 | 135 (+1 : contrôles, suppressions interdites, accès du worker) | — |
| Autres packages | 126 | 8 | — |
| `@ghr/e2e` | — | — | 41 (+1 : horaire, planning, badge, connecteur, envoi signé depuis le navigateur) |
| **Total** | **360** | **361** | **41** |

Toutes les vérifications passent : lint, typecheck et build. L'OpenAPI est régénéré : 354 chemins (+32). La migration est appliquée sur Aiven ; la différence base / schéma est vide.

### 5. Incidents et corrections (transparence)

| Sujet | Constat | Correction |
|---|---|---|
| Feuille de temps refusée | Le réenregistrement après un refus était bloqué par la base : l'auteur et la date de la décision restaient renseignés | Retour au brouillon propre ; le motif du refus reste visible |
| Envoi JSON | Un horodatage illisible faisait refuser tout le lot | Refus ligne à ligne, avec son motif |
| Signature | La vérification exige le corps exact reçu | Corps brut conservé par le serveur (option standard de NestJS) |
| Périmètre « tout le client » | Le planning d'équipe restait vide pour un DRH ou un administrateur (périmètre sans restriction), alors que le manager voyait son équipe | Périmètre sans restriction traité explicitement ; ajouté au test d'intégration |
| Nouveau connecteur à envoi | L'option « Accepter aussi des envois CSV » était cochée d'office : les colonnes devenaient obligatoires et l'enregistrement impossible (trouvé par l'E2E) | Option décochée par défaut pour l'envoi par API |
| Guide d'intégration | Deux textes contenaient des chevrons, pris pour des balises par le format des messages | Textes reformulés dans les trois langues ; aucun autre texte concerné |

### 6. Écarts assumés et non encore intégré

| Élément | Prévu |
|---|---|
| Heures supplémentaires, compteurs, variables de paie | Non retenus à ce stade (votre choix) ; les minutes travaillées et planifiées sont déjà calculées chaque jour |
| Postes de nuit (plage sur deux jours) | Plus tard ; une plage tient aujourd'hui dans la journée |
| Dépôt automatique sur serveur SFTP | Non retenu (bibliothèque SSH native bloquée par Smart App Control) ; l'envoi CSV signé couvre l'automatisation |
| Roulements automatiques (2x8, 3x8) et échanges de postes | Plus tard ; les postes types et l'ajustement jour par jour sont en place |
| Géolocalisation du pointage mobile | Non prévue ; le contrôle par réseau autorisé est disponible |

### 7. À faire de votre côté

1. La migration est **appliquée sur Aiven**. **Redémarrez** votre `pnpm dev`.
2. Activez le module **Temps et présences** (`time`, qui requiert Congés) depuis l'espace SuperAdmin.
3. **Paramètres** : créez un horaire (et des postes types). Choisissez l'horaire par défaut et, si besoin, activez le pointage dans l'application et ses réseaux.
4. **Planning** : attribuez les horaires aux équipes.
5. **Connecteurs** : créez le connecteur de votre pointeuse, déclarez les badges (ou identifiez par matricule) et transmettez au fournisseur l'adresse, la clé et la règle de signature affichées.

### 8. Décision attendue

Validez-vous les temps et présences (6.17) ? Je proposerai ensuite le **recrutement** (ATS), puis les heures supplémentaires et leur lien avec la paie.

## Incrément 6.18 — Recrutement (demandes, offres et page carrière, candidats, entretiens, propositions, embauche)

> Date : 2026-11-16 — Statut : **soumis à validation**. Choix : **demande + validation** ; **page carrière publique + saisie RH** ; **pipeline + entretiens évalués** ; compléments : **proposition et promesse d'embauche, conversion en collaborateur, protection des données candidats, indicateurs** (ADR-072).

### 1. Synthèse

Le menu **Recrutement** affiche des onglets selon le rôle.

- **Demandes d'ouverture de poste** :
  - le manager (pour son équipe) ou les RH déposent une demande : intitulé, société, emploi, motif (création, remplacement, besoin temporaire), nombre de postes, type de contrat, fourchette de salaire, justification ;
  - la demande suit le circuit de validation « Ouverture de poste », que vous concevez dans les workflows ; le demandeur ne la valide jamais lui-même et peut la retirer tant qu'elle est en validation ;
  - sans circuit actif, la demande est refusée avec un message clair : rien n'est approuvé implicitement.
- **Offres** :
  - créées depuis une demande approuvée, avec les étapes du pipeline et la grille d'évaluation du paramétrage (copiées : modifier le paramétrage ne casse pas les offres en cours) ;
  - publiées sur la **page carrière publique** de votre espace ou gardées internes ; closes à la main ou automatiquement quand l'effectif demandé est embauché.
- **Page carrière** (`/careers/<identifiant de l'espace>`) :
  - offres publiées, sans aucune donnée interne (budget, demandeur…) ;
  - formulaire de candidature : consentement obligatoire, CV facultatif (PDF, JPEG ou PNG), message ;
  - accusé de réception envoyé par e-mail au candidat (désactivable).
- **CVthèque** : recherche, saisie d'un candidat par les RH (dédoublonnage par e-mail, cooptation par un collègue), dépôt du CV, positionnement sur une autre offre.
- **Pipeline (vue Kanban)** : une colonne par étape, la note moyenne et la proposition sur chaque carte ; changement d'étape commenté, refus motivé (motif interne, e-mail au candidat au choix).
- **Entretiens évalués** :
  - planification (date, durée, lieu ou lien, intervenants), intervenants prévenus ;
  - chaque intervenant note chaque critère de la grille de 1 à 5 et donne sa recommandation ; l'évaluation est définitive ;
  - un intervenant sans rôle de recrutement voit seulement les candidatures où il intervient (onglet « Mes entretiens »), jamais le salaire proposé.
- **Proposition d'embauche** : salaire (chiffré), date d'entrée, contrat, fin d'essai, conditions ; circuit « Proposition d'embauche » (un dépassement de la fourchette de la demande est signalé au circuit) ; **promesse d'embauche en PDF** ; acceptation ou refus du candidat.
- **Conversion en collaborateur** : un clic crée le dossier, l'emploi, l'affectation (unité et emploi de la demande) et le contrat (type et fin d'essai de la proposition), pourvoit le poste nominatif s'il est vacant, et invite le candidat à activer son compte si vous le souhaitez.
- **Protection des données** : consentement daté, durée de conservation paramétrable (24 mois par défaut), **anonymisation** sur demande ou automatique à échéance (chaque jour).
- **Indicateurs** : demandes ouvertes, offres publiées, candidatures par source, embauches, refus, délai moyen d'embauche, entonnoir par étape.

**776 tests automatisés** sont verts sur 778 (762 avant) ; deux échecs, sans lien avec le recrutement, sont expliqués au § 5.

### 2. Livrables

| Exigence | Réalisation | Vérification |
|---|---|---|
| **Demande + validation** | Demande par le manager ou les RH, circuit « Ouverture de poste », retrait, clôture, pourvue à l'effectif atteint | Intégration + E2E |
| **Page carrière publique + saisie RH** | Offres publiques ou internes, candidature en ligne avec consentement et CV, CVthèque dédoublonnée, cooptation | Intégration (doublures S3 / antivirus, e-mails .eml) + E2E |
| **Pipeline + entretiens évalués** | Étapes paramétrables, vue Kanban, refus motivé, entretiens à intervenants, grille notée, recommandations, moyenne | Unitaires + intégration |
| **Proposition et promesse d'embauche** | Salaire chiffré, circuit « Proposition d'embauche », dépassement signalé, PDF, réponse du candidat | Intégration + E2E |
| **Conversion en collaborateur** | Dossier, emploi, affectation et contrat pré-remplis en une transaction, demande pourvue, invitation du compte | Intégration + E2E |
| **Protection des données candidats** | Consentement, conservation paramétrable, anonymisation sur demande et à échéance, CV effacé du stockage | Intégration + base |
| **Indicateurs** | Volumes, sources, délai d'embauche, entonnoir | Unitaires + intégration |
| **Droits** | DRH (tout), gestionnaire RH (demandes et recrutement), nouveau rôle **Recruteur**, manager (demande pour son équipe, suivi en lecture), intervenant sans rôle (ses entretiens), auditeur (lecture des demandes et indicateurs) | Intégration (rôles système) |

### 3. Sécurité et intégrité

| Mesure | Détail |
|---|---|
| Candidature anonyme | Limite de débit, champ piège, consentement obligatoire. Un candidat déjà connu est repris par son e-mail sans qu'une requête anonyme puisse modifier ses données. Une candidature en double n'est pas révélée (réponse identique) |
| Dépôt du CV | Jeton aléatoire (256 bits) dont seule l'empreinte est conservée, valable 30 minutes, à usage unique. Type réel contrôlé, contenu actif refusé, antivirus (menace journalisée), stockage chiffré par la clé du client |
| Données sensibles | Salaire proposé chiffré, visible des seuls recruteurs ; CV téléchargeable par les recruteurs, le demandeur et les intervenants, chaque accès journalisé |
| Séparation des tâches | Le demandeur ne valide pas sa demande, l'auteur d'une proposition ne la valide pas ; seuls les intervenants évaluent, une fois ; l'embauche exige aussi le droit de gérer les dossiers dans le périmètre |
| Conservation | Anonymisation : identité remplacée, coordonnées, notes, lettres et CV effacés (fichier purgé), candidatures en cours retirées ; l'historique reste pour les indicateurs, sans donnée personnelle. Refusée pour un candidat embauché |
| Cohérence (base) | Effectif 1 à 50, fourchette cohérente, décisions datées, publication et clôture datées, refus motivé, embauche datée, une seule proposition en cours par candidature, candidat anonymisé sans coordonnées |
| Isolation | Aucune donnée d'un autre client ; la page carrière n'existe que pour un espace actif, sous licence et l'ayant activée. Aucune suppression ; historique et évaluations en ajout seul ; le worker n'a aucun accès. Module sous licence `recruitment` |

### 4. Tests automatisés

| Package | Unitaires | Intégration | E2E |
|---|---|---|---|
| `@ghr/api` | 146 | 225 (+7 : demande et circuit, offre et page carrière avec CV à jeton, CVthèque et entretiens évalués, proposition chiffrée, PDF et conversion, refus et seconde embauche, anonymisation et échéance, indicateurs, isolation et licence) — **2 échecs hors recrutement, § 5** | — |
| `@ghr/contracts` | 64 (+5 : pipeline, schémas, entonnoir, note moyenne) | — | — |
| `@ghr/database` | 29 | 136 (+1 : contrôles, suppressions interdites, historique en ajout seul, accès du worker) | — |
| Autres packages | 128 (+2 : libellés des notifications, règles du recrutement) | 8 | — |
| `@ghr/e2e` | — | — | 42 (+1 : demande, offre publiée, candidature anonyme avec CV, proposition, acceptation, embauche) |
| **Total** | **367** | **369 (dont 2 en échec)** | **42** |

Lint, typecheck et build passent. L'OpenAPI est régénéré : 388 chemins (+34). La migration est appliquée sur Aiven (38 migrations) ; la différence base / schéma est vide.

### 5. Incidents et corrections (transparence)

| Sujet | Constat | Correction |
|---|---|---|
| Code de permission | `recruitment.manage` ne respectait pas le format `module.ressource:action` exigé par la base : le chargement du catalogue échouait | Renommé `recruitment.process:manage` |
| Demande par un manager | La permission de demander n'était accordée que par un périmètre « tout le client » : un manager (périmètre équipe) était refusé | Permission accordée aussi par un périmètre restreint, comme les demandes de formation |
| Conversion sans proposition | Réponse « introuvable » au lieu de la règle métier | Règle « proposition non acceptée » renvoyée |
| Libellés des notifications | Six variables des notifications des talents et des temps (6.16, 6.17) n'avaient pas de libellé dans l'éditeur des textes | Libellés ajoutés dans les trois langues ; un test vérifie désormais chaque catégorie, événement et variable |
| **Deux tests d'intégration en échec, hors recrutement** | `create-app.ts` active désormais CORS et `session-cookies.ts` retire l'attribut `Secure` des cookies hors production. Ces modifications de votre copie de travail ne viennent pas de cet incrément ; les tests « en-têtes de sécurité » et « première connexion SuperAdmin » vérifient l'ancien comportement | **Rien n'a été changé** : à vous de décider (garder ces modifications et adapter les deux tests, ou les annuler) |

### 6. Écarts assumés et non encore intégré

| Élément | Prévu |
|---|---|
| Diffusion sur des sites d'emploi (multiposting) | Plus tard ; la source « site d'emploi » est déjà suivie |
| Agenda partagé et invitations de calendrier pour les entretiens | Plus tard ; les intervenants sont prévenus dans l'application et par e-mail |
| Signature électronique de la promesse d'embauche | Plus tard ; le PDF comporte les zones de signature |
| Questionnaires de présélection et tests en ligne | Plus tard |
| Lien de suivi pour le candidat (portail candidat) | Plus tard ; le candidat reçoit l'accusé de réception et la réponse négative |
| Entrée de menu pour un intervenant sans rôle | Il accède à ses entretiens par la notification ou l'adresse `/app/recruitment` ; le menu ne s'affiche qu'avec un droit de recrutement |
| Poste nominatif pourvu à l'embauche | Traité par le code ; le test d'intégration couvre le cas sans poste nominatif |

### 7. À faire de votre côté

1. La migration est **appliquée sur Aiven**. **Redémarrez** votre `pnpm dev`.
2. Activez le module **Recrutement** (`recruitment`) depuis l'espace SuperAdmin.
3. **Workflows** : créez et activez les circuits « Ouverture de poste » (objet `JOB_REQUISITION`) et « Proposition d'embauche » (objet `JOB_OFFER`) — par exemple validation par le DRH, avec une condition sur le salaire proposé ou le dépassement de la fourchette.
4. **Recrutement → Paramètres** : étapes, grille d'évaluation, durée de conservation, page carrière (présentation dans les trois langues) et e-mails aux candidats.
5. Attribuez le rôle **Recruteur** aux personnes concernées (la conversion en collaborateur demande aussi la gestion des dossiers : DRH ou gestionnaire RH).
6. Décidez du sort des deux modifications signalées au § 5 (CORS, cookies `Secure`).

### 8. Décision attendue

Validez-vous le recrutement (6.18) ? Je proposerai ensuite les **heures supplémentaires et leur lien avec la paie** (à partir des journées déjà calculées par les temps et présences).

## Refonte visuelle — style moderne inspiré d'Eldora UI et de Spectrum UI

> Date : 2026-11-16 — Statut : **soumis à validation**. Choix : couleur du client **dominante** ; effets **riches** (bibliothèque Motion) ; police **Inter** conservée ; **toute l'application** (ADR-073).

### 1. Synthèse

Le style des deux sites de référence a été analysé dans leurs dépôts publics (jetons de couleur, composants), puis réécrit pour nos jetons : rien n'est copié, et tout suit la couleur de chaque client.

- **Couleurs** : fonds, menu, bordures, champs et zones neutres légèrement teintés par la couleur du client ; deux teintes voisines dérivées automatiquement pour les dégradés ; halos de cette couleur en haut des pages ; mode sombre presque noir, teinté, aux bordures fines.
- **Composants** :
  - bouton principal en dégradé avec halo et reflet au survol ;
  - cartes à liseré lumineux, qui s'élèvent au survol quand elles sont cliquables ;
  - pastilles arrondies ;
  - champs à anneau de focus coloré ;
  - fenêtres à fond flouté et entrée animée ;
  - onglets en contrôle segmenté dont la pastille glisse ;
  - menu latéral et en-tête en verre dépoli, avec un indicateur de rubrique qui glisse d'une entrée à l'autre ;
  - titres soulignés d'un trait en dégradé.
- **Effets** :
  - apparition en fondu des pages et des blocs ;
  - compteurs animés ;
  - faisceau lumineux qui parcourt le formulaire de connexion et celui de la page carrière ;
  - halo qui suit le pointeur sur les cartes ;
  - halos flottants, quadrillage et points estompés sur les pages publiques.
- **Écrans retravaillés** :
  - connexion, activation et réinitialisation ;
  - accueil de l'espace client (bandeau aux couleurs du client) ;
  - tableau de bord SuperAdmin ;
  - accueil public ;
  - page carrière, qui affiche désormais la couleur et le logo du client.
- **Accessibilité** :
  - les animations sont neutralisées si l'utilisateur a demandé à réduire les animations ;
  - les décors sont ignorés par les lecteurs d'écran, et les compteurs leur donnent directement la valeur finale ;
  - la lisibilité des textes (contraste 4,5:1) est conservée.

### 2. Vérifications

| Vérification | Résultat |
|---|---|
| Typecheck, lint (web) | Verts |
| Tests unitaires web | 40 verts |
| E2E (navigateur) | **42 verts sur 42** (2e passage ; au 1er, la première compilation de la console a dépassé le délai d'attente) |
| Revue visuelle | Captures d'accueil (clair et sombre), connexion, identité visuelle, recrutement, page carrière, paie |
| Test adapté | « Identité visuelle » vérifiait la couleur exacte de l'ancien fond sombre ; il vérifie désormais la luminance rendue (fond teinté par la couleur du client) |

### 3. Dépendance ajoutée

`motion` 14.9.0 (licence MIT, JavaScript pur, compatible Smart App Control), version figée.

### 4. Écarts assumés

| Élément | Détail |
|---|---|
| Écrans métier internes | Ils bénéficient des nouveaux composants (boutons, cartes, onglets, tableaux, fenêtres) sans mise en page spécifique ; on peut en retravailler certains un par un |
| Composants spectaculaires des bibliothèques (globe, terminal, cartes 3D…) | Non repris : sans usage dans un SIRH |
| Police | Inter conservée (votre choix) |

### 5. Décision attendue

Validez-vous la refonte visuelle ? Dites-moi les écrans que vous souhaitez voir retravaillés en priorité, ou les effets à atténuer.
