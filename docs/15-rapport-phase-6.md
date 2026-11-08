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

> Date : 2026-11-08 — Statut : **soumis à validation**.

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

### 8. Décision attendue

Validez-vous l'incrément 6.7 ? Il clôt le module Congés et absences (T5-10). D'après le backlog (docs/09), les exigences P0 restantes de la Phase 6 sont la **Paie** (T5-15, avec le pack Maroc T5-17, jalon J5) ; viennent ensuite, en P1, le recrutement (T5-11), la formation (T5-12), la performance (T5-13), les talents (T5-14), la paie avancée (T5-16) et le temps (T5-18). Je vous proposerai le découpage de la paie avant de commencer.