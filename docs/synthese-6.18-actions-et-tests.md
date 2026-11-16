# Synthèse — Incrément 6.18 Recrutement : actions réalisées et tests

> Date : 2026-11-16 — Statut : **soumis à validation**
>
> Références : rapport détaillé `docs/15-rapport-phase-6.md` (section 6.18), décision `docs/adr/README.md` (ADR-072).

## 1. Résultat en bref

| Indicateur | Valeur |
|---|---|
| Tests automatisés | **778**, dont **776 verts** (762 avant l'incrément) |
| Tests en échec | 2, sans lien avec le recrutement (voir § 7) |
| Tests ajoutés | 16 (5 contrats, 7 intégration API, 1 intégrité base, 2 messages, 1 E2E) |
| Lint, typecheck, build | Verts (17 tâches de lint sur 17) |
| OpenAPI | 388 chemins (+34) |
| Base Aiven | 38 migrations appliquées, catalogue des permissions à jour |
| Commit | Aucun (non demandé) |

## 2. Choix fonctionnels appliqués

| Question | Votre choix |
|---|---|
| Ouverture de poste | Demande + validation par circuit |
| Source des candidats | Page carrière publique + saisie RH |
| Suivi des candidatures | Pipeline + entretiens évalués |
| Compléments | Proposition et promesse d'embauche, conversion en collaborateur, protection des données candidats, indicateurs |

## 3. Actions réalisées, dans l'ordre

### 3.1 Contrats partagés (`packages/contracts`)

- Module `recruitment` : statuts, sources, règles métier (20 codes), schémas de saisie et de réponse, pipeline et grille par défaut.
- Fonctions partagées et testées : `pipelineIssues` (contrôle des étapes), `funnel` (entonnoir), `averageScore` (note moyenne).
- Catalogue :
  - 4 permissions : `recruitment.requisition:create`, `recruitment.requisition:read`, `recruitment.process:manage`, `recruitment.settings:manage` ;
  - nouveau rôle système **Recruteur** ; droits ajoutés au DRH, au gestionnaire RH, au manager et à l'auditeur ;
  - sujets de workflow `JOB_REQUISITION` et `JOB_OFFER` ;
  - catégorie de notifications `RECRUITMENT` (5 événements, dont 2 e-mails aux candidats) ;
  - entrée de menu « Recrutement » ; code d'erreur `RECRUITMENT_VIOLATION`.

### 3.2 Base de données (`packages/database`)

- Schéma `recruitment.prisma` : 9 tables (paramètres, demandes, offres, candidats, candidatures, historique, entretiens, évaluations, propositions).
- Migration `20261114190000_recruitment` :
  - contrôles de cohérence (effectif, fourchette de salaire, dates de décision, publication, clôture, refus, embauche, durée d'entretien, candidat anonymisé sans coordonnées) ;
  - une seule proposition en cours par candidature (index partiel) ;
  - sécurité : RLS, aucun accès du worker, aucune suppression, historique et évaluations en ajout seul.
- Appliquée sur la base de test (différence schéma / base vide) puis sur Aiven.

### 3.3 Socle de l'API (modifications partagées)

- Stockage des fichiers : client lu dans le contexte de la requête (dépôt public du CV) et nouveau type de fichier `CANDIDATE_CV`.
- Notifications : envoi d'un e-mail à une personne sans compte (`emailExternal`), pour les candidats.
- Module IAM : service des utilisateurs exporté (invitation du compte à la conversion).
- Configuration : `RECRUITMENT_RUNNER_ENABLED` (anonymisation quotidienne ; désactivée dans les tests).

### 3.4 Module API `apps/api/src/modules/recruitment`

| Fichier | Rôle |
|---|---|
| `requisitions.service.ts` | Demandes d'ouverture, circuit de validation, retrait, clôture |
| `openings.service.ts` | Offres, publication, pipeline, page carrière publique |
| `candidates.service.ts` | CVthèque, candidature en ligne, CV à jeton, anonymisation |
| `applications.service.ts` | Étapes, refus, entretiens, évaluations, « mes entretiens » |
| `offers.service.ts` | Propositions chiffrées, circuit, réponse, conversion en collaborateur |
| `offer-pdf.ts` | Promesse d'embauche en PDF |
| `recruitment-settings.service.ts` | Paramètres, indicateurs, listes de choix (intervenants, types de contrat) |
| `recruitment-runner.ts` | Anonymisation quotidienne à échéance de conservation |
| `index.ts` | Contrôleurs (recrutement authentifié, page carrière publique) et module |

### 3.5 Interface web (`apps/web`)

- Écrans `features/recruitment` : demandes, offres (vue Kanban), candidature (entretiens, évaluation, proposition, conversion), CVthèque, mes entretiens, indicateurs, paramètres.
- Pages : `/app/recruitment`, `/app/recruitment/openings/[id]`, `/app/recruitment/applications/[id]`.
- Pages publiques : `/careers/[espace]` et `/careers/[espace]/[offre]` (formulaire de candidature).
- Icône du menu, messages d'erreur métier, textes en français, anglais et arabe (parité vérifiée).

### 3.6 Documentation et livraison

- OpenAPI régénéré (`docs/api/openapi.json`).
- Rapport 6.18 ajouté à `docs/15-rapport-phase-6.md` ; ADR-072 ajouté au registre.
- Vérification d'Aiven : migration présente, catalogue des permissions corrigé.

## 4. Tests réalisés

### 4.1 Par suite

| Suite | Unitaires | Intégration | E2E |
|---|---|---|---|
| `@ghr/api` | 146 | 225 (223 verts) | — |
| `@ghr/contracts` | 64 | — | — |
| `@ghr/database` | 29 | 136 | — |
| `@ghr/web` | 40 | — | — |
| Autres packages (moteurs, server-kit, worker) | 88 | 8 | — |
| `@ghr/e2e` | — | — | 42 |
| **Total** | **367** | **369** | **42** |

### 4.2 Nouveaux tests du recrutement

**Intégration API** (`apps/api/test/recruitment.integration.test.ts`), avec les rôles système (DRH, Recruteur, Manager, Auditeur, intervenant sans rôle), un stockage S3 et un antivirus simulés, et l'écriture des e-mails en fichiers :

| # | Scénario | Points vérifiés |
|---|---|---|
| 1 | Demande d'ouverture | Refus sans circuit actif ; fourchette inversée refusée ; auditeur sans droit de demande ; validation par le DRH, jamais par le demandeur ; retrait ; notification ; lecture selon le rôle |
| 2 | Offre et page carrière | Création seulement depuis une demande approuvée ; page désactivée par défaut ; aucune donnée interne exposée ; consentement et champ piège ; candidature en double non révélée ; CV : contenu actif et virus refusés, jeton à usage unique ; accusé de réception envoyé ; CV chiffré dans le stockage |
| 3 | CVthèque et entretiens | Consentement exigé ; dédoublonnage par e-mail ; étape « embauche » réservée à la conversion ; intervenant : aucun accès avant d'être convié, puis lecture sans salaire et CV ; grille complète exigée ; évaluation unique ; entretien « évalué » quand tous ont répondu ; note moyenne |
| 4 | Proposition et conversion | Proposition unique en cours ; salaire chiffré en base ; dépassement de fourchette signalé ; salaire invisible pour le manager ; PDF après approbation ; acceptation ; le recruteur ne peut pas embaucher, le DRH oui ; dossier, contrat et date d'entrée pré-remplis ; embauché non anonymisable |
| 5 | Refus et seconde embauche | Refus motivé avec e-mail au candidat ; candidature close ; cooptation ; embauche par l'administrateur avec invitation du compte ; demande pourvue, offres closes |
| 6 | Protection des données | Anonymisation sur demande (coordonnées, notes et CV effacés, fichier supprimé du stockage) ; anonymisation à échéance une seule fois par jour ; historique conservé sans donnée personnelle |
| 7 | Indicateurs, droits, isolation | Volumes, sources, entonnoir ; listes de choix réservées ; aucune donnée d'un autre client ; module sans licence refusé ; page carrière introuvable |

**Autres tests ajoutés :**

- Contrats : contrôle du pipeline, schémas, entonnoir, note moyenne (5 tests).
- Base (`integrity.integration.test.ts`) : effectif borné, candidat anonymisé sans coordonnées, aucune suppression, historique et évaluations non modifiables, worker sans accès.
- Menu : la page « Recrutement » apparaît à sa place.
- Messages : chaque catégorie, événement et variable de notification est traduit ; chaque règle du recrutement est traduite.
- E2E (navigateur) : circuit, paramètres, demande approuvée, offre publiée, **candidature anonyme sur la page carrière avec CV**, pipeline, proposition, acceptation, conversion, ouverture du dossier du nouveau collaborateur.

### 4.3 Commandes utilisées

| Vérification | Commande |
|---|---|
| Unitaires (tous les packages) | `pnpm test` |
| Intégration API | `pnpm --filter @ghr/api test:integration` |
| Intégrité de la base | `pnpm --filter @ghr/database test:integration` |
| E2E | `pnpm --filter @ghr/e2e test:e2e` (ports 3400 / 4400) |
| Lint | `pnpm lint` |
| OpenAPI | `pnpm --filter @ghr/api openapi:export` |
| Aiven | `pnpm db:sync` |

## 5. Corrections faites pendant l'incrément

| Constat | Correction |
|---|---|
| Le code `recruitment.manage` ne respectait pas le format exigé par la base : le catalogue ne se chargeait pas | Renommé `recruitment.process:manage` |
| Un manager (périmètre équipe) ne pouvait pas déposer de demande | Permission accordée aussi par un périmètre restreint |
| Conversion sans proposition : réponse « introuvable » | Règle « proposition non acceptée » renvoyée |
| Six variables de notifications des talents et des temps (6.16, 6.17) sans libellé | Libellés ajoutés en fr / en / ar, avec un test de non-régression |
| Le recruteur ne pouvait pas lister les intervenants ni les types de contrat (pas de droit sur les utilisateurs ni les dossiers) | Deux listes de choix dédiées, limitées au nom affiché et aux types de contrat actifs |

## 6. Paramétrage de la messagerie

Les e-mails se règlent à quatre niveaux :

| Niveau | Où | Qui | Ce qu'on règle |
|---|---|---|---|
| Serveur | Fichier `.env` de l'installation | Exploitant technique | Mode d'envoi, serveur SMTP, expéditeur, file d'envoi |
| Espace client | **Notifications** (`/app/notifications`) | Titulaire de `notification.settings:manage` | Textes des messages, relances des validations, journal des envois |
| Utilisateur | **Mon compte → Notifications** | Chaque utilisateur | E-mail ou non, par catégorie |
| Recrutement | **Recrutement → Paramètres** | Titulaire de `recruitment.settings:manage` | E-mails aux candidats (accusé de réception, réponse négative) |

### 6.1 Serveur : mode d'envoi

| Mode (`MAIL_TRANSPORT`) | Effet | Usage |
|---|---|---|
| `smtp` | Envoi réel par le serveur SMTP configuré | Recette, production |
| `file` | Chaque e-mail est écrit en fichier `.eml` dans `MAIL_FILE_DIR` (dossier `.mail` à la racine, non versionné) ; rien n'est envoyé | Développement : ouvrez les fichiers avec votre messagerie |
| `disabled` | Aucun e-mail ; seules les notifications dans l'application fonctionnent. Les liens d'activation et de réinitialisation sont affichés à l'administrateur pour être transmis | Tests automatisés, installation sans messagerie |

Sans valeur, le mode vaut `file` en développement et `disabled` ailleurs. Le mode `file` est refusé en production.

**Situation actuelle de votre poste :** votre `.env` ne définit aucune variable `MAIL_*`. En développement, les e-mails sont donc écrits dans le dossier `.mail`. Les tests d'intégration et l'E2E forcent leur propre mode : `disabled`, ou `file` dans un dossier temporaire pour vérifier les e-mails envoyés.

### 6.2 Serveur : variables

| Variable | Défaut | Rôle |
|---|---|---|
| `MAIL_TRANSPORT` | `file` (développement), `disabled` sinon | Mode d'envoi (§ 6.1) |
| `MAIL_FILE_DIR` | `.mail` | Dossier des fichiers `.eml` (mode `file`) |
| `MAIL_FROM` | `no-reply@localhost.localdomain` | Adresse d'expédition |
| `MAIL_FROM_NAME` | `GLOBAL HR PLATFORM` | Nom d'expéditeur ; le nom du client le remplace dans ses e-mails |
| `MAIL_SMTP_HOST` | — | Serveur SMTP (obligatoire en mode `smtp`) |
| `MAIL_SMTP_PORT` | `587` | Port : 587 (STARTTLS) ou 465 (TLS direct) |
| `MAIL_SMTP_SECURE` | `false` | `true` : TLS dès la connexion (port 465) |
| `MAIL_SMTP_REQUIRE_TLS` | `true` | Refuse tout envoi en clair (STARTTLS obligatoire) |
| `MAIL_SMTP_USER` / `MAIL_SMTP_PASSWORD` | — | Compte d'envoi |
| `MAIL_RUNNER_ENABLED` | `true` | Envoi de la file d'attente par cette instance |
| `MAIL_POLL_INTERVAL_MS` | `10000` | Fréquence de lecture de la file (ms) |
| `MAIL_MAX_ATTEMPTS` | `5` | Tentatives avant de marquer l'e-mail « en échec » |
| `MAIL_LOG_RETENTION_DAYS` | `90` | Conservation du journal des envois |

Exemple pour un serveur SMTP avec STARTTLS (valeurs à adapter) :

```env
MAIL_TRANSPORT=smtp
MAIL_FROM=rh@votre-domaine.ma
MAIL_FROM_NAME=Service RH
MAIL_SMTP_HOST=smtp.votre-domaine.ma
MAIL_SMTP_PORT=587
MAIL_SMTP_SECURE=false
MAIL_SMTP_REQUIRE_TLS=true
MAIL_SMTP_USER=rh@votre-domaine.ma
MAIL_SMTP_PASSWORD=********
```

Le mot de passe SMTP ne doit figurer que dans `.env`, qui n'est jamais versionné. Redémarrez l'API après toute modification.

### 6.3 Espace client : page Notifications

- **Mode d'envoi** : rappel du mode de l'installation (SMTP, fichiers ou désactivé), en lecture seule.
- **Textes** :
  - chaque notification a un texte standard en français, anglais et arabe ; le client peut l'adapter ; le titre sert d'objet à l'e-mail ;
  - seules des variables contrôlées peuvent être insérées (candidat, offre, date…). Montants, salaires, coordonnées bancaires et motifs ne sont jamais proposés ;
  - les deux e-mails aux candidats (« accusé de réception », « candidature non retenue ») portent la mention « E-mail seulement » : le candidat n'a pas de compte.
- **Relances des validations** : première relance après 2 jours sans décision, puis tous les 2 jours, 3 fois au plus (valeurs par défaut). La valeur 0 jour désactive les relances. Le validateur et ses délégataires du moment sont relancés.
- **Journal des envois** : destinataire, événement, statut (en file, envoyé, échec, annulé). Les e-mails en échec peuvent être relancés.

### 6.4 Utilisateur : préférences

Les notifications s'affichent toujours dans l'application (cloche). Chaque utilisateur choisit, par catégorie (validations, demandes, formation, recrutement…), s'il reçoit aussi un e-mail. Les e-mails de sécurité du compte (activation, mot de passe, double authentification) sont toujours envoyés.

### 6.5 Recrutement : e-mails aux candidats

- **Recrutement → Paramètres** : la case « Envoyer aux candidats l'accusé de réception et la réponse négative par e-mail » est cochée par défaut.
- Au refus d'une candidature, la case « Prévenir le candidat par e-mail » permet d'éviter l'envoi au cas par cas. Le motif du refus reste interne et n'est jamais envoyé.
- Les intervenants, les demandeurs et les auteurs des propositions reçoivent leurs notifications selon leurs préférences (catégorie « Recrutement »).

### 6.6 Garanties

| Mesure | Détail |
|---|---|
| Confidentialité | Le contenu d'un e-mail en attente est chiffré par la clé du client, puis effacé une fois l'e-mail envoyé ; le journal ne garde que les métadonnées |
| Fiabilité | File d'attente en base, partagée par les instances de l'API ; tentatives répétées, puis statut « échec » visible au journal |
| Transport | STARTTLS ou TLS ; envoi en clair refusé par défaut |
| Pas de doublon | Chaque e-mail a une clé d'unicité (ex. une seule réponse négative par candidature) |

### 6.7 Mise en service

1. Renseignez les variables `MAIL_*` du § 6.2 dans `.env`, puis redémarrez l'API.
2. Ouvrez **Notifications** : le mode affiché doit être « SMTP ».
3. Testez avec un compte de test : invitation ou lien de réinitialisation du mot de passe. L'e-mail doit arriver et apparaître « envoyé » au journal.
4. Adaptez au besoin les textes et les relances, puis les e-mails aux candidats dans **Recrutement → Paramètres**.

## 7. Points ouverts

| Point | Détail | Décision attendue |
|---|---|---|
| 2 tests d'intégration en échec | `apps/api/src/bootstrap/create-app.ts` active CORS et `apps/api/src/core/security/session-cookies.ts` retire l'attribut `Secure` des cookies hors production. Ces changements de la copie de travail ne viennent pas du recrutement ; les tests « en-têtes de sécurité » et « première connexion SuperAdmin » attendent l'ancien comportement | Garder ces changements et adapter les tests, ou les annuler |
| Poste nominatif pourvu à la conversion | Prévu dans le code, non couvert par un test | — |
| Menu pour un intervenant sans rôle | Accès par la notification ou `/app/recruitment` | — |
| Hors périmètre | Multidiffusion sur les sites d'emploi, invitations d'agenda, signature électronique, portail candidat | Incréments ultérieurs |

## 8. Historique des tests de la phase 6

| Incrément | Tests au total |
|---|---|
| 6.1 Organisation | 420 |
| 6.2 Dossier collaborateur | 446 |
| 6.3 Contrats, mouvements, départs | 477 |
| 6.4 Documents (GED) | 514 |
| 6.5 Imports | 535 |
| 6.6 Congés (socle) | 559 |
| 6.7 Acquisitions de congés, libre-service | 588 |
| 6.8 Identité visuelle | 598 |
| 6.9 Paie (socle) | 637 |
| 6.10 Paie (périodes, calculs, rubriques) | 656 |
| 6.11 Bulletins PDF | 661 |
| 6.12 Exports de paie | 678 |
| 6.13 Notifications | 698 |
| 6.14 Formation et compétences | 709 |
| 6.15 Entretiens | 715 |
| Mot de passe provisoire | 723 |
| 6.16 Carrière et talents | 739 |
| 6.17 Temps et présences | 762 |
| **6.18 Recrutement** | **778** (776 verts) |
