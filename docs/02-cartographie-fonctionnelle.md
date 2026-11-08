# 02 — Cartographie fonctionnelle & matrice modules / fonctionnalités

> Statut : Proposition soumise à validation — v0.1

---

## 1. Cartographie des domaines

Les modules sont regroupés en **5 couches**. Une couche ne dépend que des couches situées en dessous d'elle.

```mermaid
flowchart TB
  subgraph L5["Couche 5 — Restitution"]
    BI["BI & Reporting"]
    PORT_E["Portail collaborateur"]
    PORT_M["Portail manager"]
  end

  subgraph L4["Couche 4 — Processus RH avancés"]
    PAY["Paie"]
    BEN["Avantages sociaux"]
    TAL["Carrière & talents"]
    PERF["Performance & évaluations"]
  end

  subgraph L3["Couche 3 — Processus RH cœur"]
    REC["Recrutement (ATS)"]
    TRN["Formation"]
    TIME["Temps & présences"]
    LEAVE["Congés & absences"]
    SKL["Compétences"]
  end

  subgraph L2["Couche 2 — Référentiels RH"]
    ORG["Organisation"]
    EMP["Administration du personnel"]
    CTR["Contrats & avenants"]
    MOV["Mouvements & départs"]
    DOC["Documents RH (GED)"]
  end

  subgraph L1["Couche 1 — Socle plateforme"]
    IAM["Identité, rôles, permissions"]
    TEN["Tenants, licences, modules"]
    WF["Moteur de workflow"]
    BLD["Builder no-code (métadonnées)"]
    NOTIF["Notifications"]
    AUD["Audit"]
    REF["Référentiels globaux<br/>(pays, devises, langues, calendriers)"]
    INT["Intégrations / Import-Export"]
    EXPR["Moteur d'expressions sécurisé"]
  end

  L5 --> L4 --> L3 --> L2 --> L1
```

---

## 2. Graphe de dépendances entre modules

```mermaid
flowchart LR
  TEN --> IAM
  REF --> ORG
  IAM --> ORG
  ORG --> EMP
  EMP --> CTR
  EMP --> MOV
  EMP --> DOC
  CTR --> MOV
  WF --> LEAVE
  WF --> REC
  WF --> TRN
  WF --> PERF
  WF --> MOV
  EMP --> LEAVE
  EMP --> TIME
  LEAVE --> TIME
  ORG --> REC
  REC -->|conversion candidat| EMP
  SKL --> TRN
  SKL --> PERF
  SKL --> TAL
  PERF --> TAL
  TRN --> TAL
  EMP --> PAY
  CTR --> PAY
  LEAVE --> PAY
  TIME --> PAY
  BEN --> PAY
  EXPR --> PAY
  EXPR --> WF
  EXPR --> BLD
  BLD --> EMP
  PAY --> BI
  TAL --> BI
  EMP --> BI
```

**Règle d'architecture associée** : les dépendances inverses (ex. Paie → Congés pour récupérer des absences) passent par des **interfaces publiques de module** (services exportés ou événements de domaine), jamais par un accès direct aux tables d'un autre module.

---

## 3. Matrice modules / fonctionnalités

Légende priorité : **M** = MVP (V1.0), **S** = V1.x, **C** = V2+.

### 3.1 Socle plateforme

| Module | Fonctionnalité | Prio | Remarques |
|---|---|---|---|
| **SuperAdmin** | Création / activation / suspension / archivage d'un client (tenant) | M | Provisioning transactionnel (tenant + admin + rôles par défaut) |
| | Licences (période, nombre de collaborateurs, modules) | M | Contrôle de quota côté API |
| | Catalogue des modules et activation par tenant | M | Feature flags par tenant |
| | Gestion des administrateurs clients | M | Invitation par e-mail + MFA imposé |
| | Paramètres globaux (politiques par défaut) | M | |
| | Journaux d'administration plateforme | M | Audit séparé (niveau plateforme) |
| | Gestion des versions applicatives / notes de version | S | |
| | Accès support « break-glass » à un tenant | S | Consentement client + durée limitée + audit renforcé |
| **IAM** | Connexion login / mot de passe (Argon2id) | M | |
| | MFA TOTP + codes de secours | M | Obligatoire pour rôles privilégiés |
| | Sessions, refresh tokens rotatifs, déconnexion globale | M | |
| | Politique de mot de passe configurable par tenant | M | |
| | Rôles, permissions, périmètres (RBAC + ABAC) | M | |
| | Délégations temporaires de droits | S | Absence d'un manager |
| | SSO OIDC / SAML, Entra ID, LDAP | C | Interfaces prêtes en V1 |
| **Workflow** | Définition visuelle (étapes, conditions, validateurs) | M | |
| | Versionnement + instances figées sur leur version | M | |
| | Délégation, relances, escalade, délais (SLA) | M | Jobs planifiés |
| | Validation conditionnelle / parallèle | S | |
| **Builder** | Champs personnalisés sur entités standard | M | |
| | Form Builder (glisser-déposer, conditions, validations) | M | |
| | Menu Builder | M | Limité aux pages autorisées |
| | Table Builder contrôlé (entités métier personnalisées) | S | Métadonnées uniquement, pas de DDL libre |
| | Interface / Page Builder (cartes, listes, onglets) | S | |
| | Query Builder & rapports | S | Couche sémantique |
| **Notifications** | In-app, e-mail, modèles multilingues | M | |
| | Préférences utilisateur | S | |
| **Audit** | Journal des actions et des accès sensibles | M | Append-only, chaîné par hash |
| **Intégrations** | Import CSV/Excel (collaborateurs, organisation, soldes) | M | Mode simulation + rapport d'erreurs |
| | Exports CSV/Excel | M | |
| | API publique + clés API / OAuth2 client credentials | S | |
| | Webhooks signés (HMAC) | S | |
| | Connecteurs (ERP, banque, pointeuses, job boards) | C | |

### 3.2 Référentiels RH

| Module | Fonctionnalité | Prio | Remarques |
|---|---|---|---|
| **Organisation** | Pays, sociétés (entités légales), établissements | M | |
| | Unités organisationnelles hiérarchiques (direction → équipe) | M | Types d'unités paramétrables |
| | Centres de coûts | M | |
| | Emplois, fonctions, postes (budgétés / pourvus) | M | |
| | Grades, classifications, catégories professionnelles | M | |
| | Historisation à date d'effet + vue « organisation au JJ/MM/AAAA » | M | |
| | Organigramme interactif (structures et personnes) | M | Généré depuis les affectations |
| | Réorganisation planifiée (date future) | S | |
| **Administration du personnel** | Dossier collaborateur complet (perso, pro, admin, urgence) | M | Champs sensibles chiffrés |
| | Matricule automatique paramétrable par société | M | |
| | Affectations historisées (poste, unité, manager, CC) | M | |
| | Ancienneté calculée (règles par pays) | M | |
| | Multi-emplois / mobilité internationale | S | Un collaborateur, plusieurs emplois |
| | Contacts d'urgence, personnes à charge | M | Personnes à charge utiles à la paie |
| **Contrats** | Types paramétrables (CDI, CDD, stage, intérim, alternance…) | M | |
| | Création, renouvellement, avenants, historique | M | |
| | Alertes d'échéance (fin CDD, période d'essai) | M | Job quotidien |
| | Workflow de validation | M | |
| | Génération documentaire (modèles + fusion) | M | DOCX/PDF |
| | Signature électronique | C | |
| **Mouvements** | Embauche, mutation, promotion, changement de poste/manager/rémunération, suspension, réintégration | M | Chaque mouvement = événement daté |
| | Départs (démission, retraite, fin de contrat, licenciement, rupture conventionnelle selon pays) | M | Motifs paramétrables par pays |
| | Checklist de départ (matériel, accès, solde de tout compte) | M | Désactivation automatique de l'accès à la date de sortie |
| **Documents RH** | GED collaborateur (types, confidentialité, expiration) | M | Stockage objet (MinIO) |
| | Analyse antivirus des uploads | M | ClamAV |
| | Politique de conservation par type et pays | S | Purge planifiée |

### 3.3 Processus RH cœur

| Module | Fonctionnalité | Prio | Remarques |
|---|---|---|---|
| **Congés & absences** | Types de congés paramétrables par pays / société | M | |
| | Demande, annulation, modification | M | |
| | Soldes, acquisition des droits, reports, expirations | M | Règles d'acquisition configurables |
| | Calendriers de travail et jours fériés par pays / établissement | M | |
| | Workflow paramétrable (multi-niveaux, délégation, refus motivé) | M | |
| | Calendrier d'équipe | M | |
| | Absences maladie avec justificatifs | M | Document classé « santé » (C3) |
| **Temps & présences** | Horaires, cycles, plannings | S | |
| | Pointage (saisie web / import pointeuse) | S | |
| | Retards, absences injustifiées, heures supplémentaires | S | Alimente les variables de paie |
| | Récupérations | S | |
| **Recrutement (ATS)** | Plan de recrutement, demande d'ouverture de poste, validation budgétaire | M | |
| | Offres (création, publication page carrière interne) | M | |
| | Candidats, CVthèque, pièces jointes, consentement RGPD/09-08 | M | |
| | Pipeline paramétrable (étapes par client) | M | Vue Kanban |
| | Entretiens, grilles d'évaluation, tests | M | |
| | Comparaison des candidatures | S | |
| | Proposition salariale, promesse d'embauche | M | |
| | Conversion candidat → collaborateur | M | Pré-remplissage du dossier |
| | Indicateurs (délai, coût, sources, taux de transformation) | S | |
| **Formation** | Catalogue, domaines, organismes, formateurs | M | |
| | Sessions, inscriptions, présences | M | |
| | Demandes (origines multiples) + motif obligatoire configurable | M | |
| | Plan annuel, budget, coûts | M | |
| | Évaluation à chaud / à froid | S | Via Form Builder |
| | Attestations, heures, compétences acquises | M | |
| **Compétences** | Référentiel (techniques, comportementales), niveaux | M | |
| | Compétences requises par emploi / poste | M | |
| | Compétences du collaborateur (déclarées, évaluées, certifiées) | M | |

### 3.4 Processus RH avancés

| Module | Fonctionnalité | Prio | Remarques |
|---|---|---|---|
| **Performance** | Campagnes (annuelle, intermédiaire), populations ciblées | M | |
| | Objectifs, sous-objectifs, pondération, indicateurs | M | |
| | Auto-évaluation, évaluation manager, RH | M | |
| | Formulaires personnalisés par population / fonction / campagne | M | Form Builder |
| | Potentiel / performance, PDI, besoins de formation | M | Génère des demandes de formation |
| **Carrière & talents** | Matrice des compétences, cartographie (9-box) | S | |
| | Hauts potentiels, postes critiques, plans de succession | S | |
| | Plans de carrière, mobilité interne | S | |
| | Vue 360° du collaborateur (parcours, compétences, formations, évaluations) | M | |
| **Paie** | Rubriques (gains, retenues, cotisations, impôts, charges) | M | Paramétrage, pas de code |
| | Moteur de règles versionnées (pays, société, régime, catégorie, contrat, convention) | M | Package indépendant |
| | Barèmes progressifs, plafonds, assiettes | M | |
| | Variables de paie (import / saisie / issues du temps et des absences) | M | |
| | Simulation, calcul, contrôle, validation, clôture | M | Job asynchrone |
| | Explicabilité ligne à ligne (assiette, taux, plafond, formule, résultat) | M | |
| | Bulletins PDF | M | |
| | Rétroactivité, rappels, régularisations, annulations contrôlées | S | |
| | Export comptable, virement bancaire, déclarations | S | Formats paramétrables |
| | Pack Maroc (CNSS, AMO, IR, CIMR…) | M | Statut « à valider par expert paie Maroc » |
| **Avantages sociaux** | Catalogue d'avantages, éligibilité, adhésions | C | Mutuelle, prévoyance, véhicule… |

### 3.5 Restitution

| Module | Fonctionnalité | Prio | Remarques |
|---|---|---|---|
| **BI & Reporting** | Dashboards par espace (global, RH, manager, collaborateur) | M | |
| | Indicateurs standard (effectifs, turnover, absentéisme, masse salariale) | M | |
| | Rapports personnalisés (Query Builder), exports Excel/CSV | S | |
| | Rapports programmés | S | |
| **Portail collaborateur** | Mon dossier, demandes, documents, bulletins, formations, évaluation | M | Mobile first |
| **Portail manager** | Mon équipe, validations, calendrier, évaluations, demandes | M | |

---

## 4. Processus métier de bout en bout (exemple : Recrutement → Embauche)

```mermaid
sequenceDiagram
  autonumber
  actor MGR as Manager
  actor RH as Recruteur / RH
  participant ATS as Module ATS
  participant WF as Moteur workflow
  participant ORG as Organisation
  participant EMP as Administration du personnel
  participant IAM as IAM

  MGR->>ATS: Demande d'ouverture de poste
  ATS->>ORG: Vérifie poste budgété disponible
  ATS->>WF: Démarre workflow "Validation budgétaire" (version figée)
  WF-->>RH: Tâche de validation (centre de tâches)
  RH->>WF: Approuve
  WF-->>ATS: Événement RequestApproved
  RH->>ATS: Crée et publie l'offre
  ATS->>ATS: Candidatures → pipeline (étapes paramétrées)
  RH->>ATS: Proposition salariale + promesse d'embauche
  ATS->>WF: Workflow "Validation recrutement"
  WF-->>ATS: Approuvé
  RH->>ATS: Convertir candidat en collaborateur
  ATS->>EMP: Commande CreateHire (données pré-remplies)
  EMP->>EMP: Collaborateur + emploi + contrat + affectation (transaction)
  EMP->>ORG: Poste marqué « pourvu » à date d'effet
  EMP->>IAM: Création du compte (activation à la date d'entrée)
  EMP-->>ATS: Événement EmployeeHired
```

## 5. Exemple : demande de congé à workflow paramétrable

```mermaid
stateDiagram-v2
  state "Brouillon" as Draft
  state "Soumise" as Submitted
  state "En validation" as InReview
  state "Approuvée" as Approved
  state "Refusée" as Rejected
  state "Annulée" as Cancelled
  state "Annulation demandée" as CancelRequested
  state "Intégrée en paie" as InPayroll

  [*] --> Draft
  Draft --> Submitted: soumettre (contrôle solde + chevauchement)
  Submitted --> InReview: démarrage workflow (version N)
  InReview --> InReview: étape suivante (ex. durée > 5 j → RH)
  InReview --> Approved: dernière étape approuvée
  InReview --> Rejected: refus (motif obligatoire)
  InReview --> Cancelled: retrait par le demandeur
  Approved --> CancelRequested: demande d'annulation
  CancelRequested --> Cancelled: approuvée
  Approved --> InPayroll: période de paie clôturée
  Rejected --> [*]
  Cancelled --> [*]
  InPayroll --> [*]
```
