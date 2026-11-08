# 10 — Stratégie de tests & critères d'acceptation

> Statut : Proposition soumise à validation — v0.1
> Règle : **aucune fonctionnalité critique n'est terminée sans tests automatisés verts en CI.**

---

## 1. Pyramide de tests

```mermaid
flowchart TB
  E2E["E2E — Playwright<br/>parcours critiques par espace<br/>(~5 %)"]
  API["API — Supertest + base réelle<br/>contrats, permissions, isolation<br/>(~20 %)"]
  INT["Intégration — Testcontainers PostgreSQL<br/>repositories, RLS, contraintes, transactions<br/>(~25 %)"]
  UNIT["Unitaires — Vitest<br/>domaine, moteurs (paie, workflow, expressions)<br/>(~50 %)"]
  E2E --- API --- INT --- UNIT
```

| Type | Outil | Exécution | Base de données |
|---|---|---|---|
| Unitaires | Vitest | Chaque commit | Aucune (domaine pur) |
| Intégration | Vitest + Testcontainers | Chaque PR | PostgreSQL réel (même version qu'en prod), migrations appliquées |
| API | Supertest | Chaque PR | Idem, données de fixtures par test (transaction rollback ou tenant jetable) |
| Sécurité | Suites ISO-*, PERM-*, OWASP ZAP baseline | Chaque PR (ZAP : nightly) | Idem |
| E2E | Playwright | Nightly + avant release | Stack Docker complète |
| Charge | k6 | Avant chaque jalon | Jeu volumineux généré (50 000 collaborateurs) |
| Paie — non-régression | Vitest « golden files » | Chaque PR touchant la paie | Aucune (moteur pur) |

## 2. Couverture minimale exigée

| Périmètre | Lignes | Branches |
|---|---|---|
| `packages/payroll-engine`, `expression-engine`, `workflow-engine` | 95 % | 90 % |
| `apps/api/src/core/` (auth, authorization, tenancy, crypto, audit) | 90 % | 85 % |
| Modules métier (`domain/` + `application/`) | 80 % | 75 % |
| Frontend (composants critiques, formulaires) | 60 % | — |

La couverture n'est qu'un plancher : chaque règle métier documentée doit avoir **au moins un test nommé** qui la décrit.

## 3. Tests spécifiques

### 3.1 Isolation multi-tenant
Cf. [04-architecture-multi-tenant.md §8](04-architecture-multi-tenant.md) — tests ISO-01 à ISO-12, **bloquants** en CI.

### 3.2 Permissions
Cf. [05-roles-permissions.md §6](05-roles-permissions.md) — tests PERM-01 à PERM-10, plus une **matrice générée** : pour chaque (rôle système × endpoint), le résultat attendu (200/403/404) est déclaré dans un fichier de référence ; toute divergence échoue.

### 3.3 Moteur de paie

| ID | Scénario | Critère |
|---|---|---|
| PAY-01 | Cas de référence pays (golden files) : contexte + variables → bulletin attendu ligne à ligne | Égalité exacte au centime (decimal) |
| PAY-02 | Plafonds : assiette sous / égale / au-dessus du plafond | Base retenue correcte |
| PAY-03 | Barème progressif : valeurs aux bornes de chaque tranche | Pas d'erreur de borne |
| PAY-04 | Arrondis : règles d'arrondi par rubrique | Conformes au paramétrage |
| PAY-05 | Dépendances circulaires entre rubriques | Rejet à la publication du jeu de règles |
| PAY-06 | Version de règle : période avant / après une date d'effet | Bonne version appliquée |
| PAY-07 | Entrée/sortie en cours de mois, absence non payée | Proratisation correcte |
| PAY-08 | Rétroactivité : augmentation rétroactive de 2 mois | Rappels = delta exact, périodes clôturées inchangées |
| PAY-09 | Explication | Chaque ligne a base, taux, plafond, formule, valeurs intermédiaires |
| PAY-10 | Déterminisme | Deux exécutions identiques → résultats et hash identiques |
| PAY-11 | Reprise | Interruption du job au lot N → reprise sans doublon |
| PAY-12 | Immuabilité | Modification d'un run `CLOSED` → rejet base |
| PAY-13 | Propriété (property-based, `fast-check`) | Net = Brut − retenues salariales, pour tout contexte valide |

> Les golden files du pack Maroc seront **construits et signés par un expert paie Maroc** ; tant qu'ils ne le sont pas, le pack reste `TO_VALIDATE` et ne peut pas être utilisé pour une période `REGULAR` en production (contrôle applicatif).

### 3.4 Workflow

| ID | Scénario | Critère |
|---|---|---|
| WF-01 | Circuit linéaire Collaborateur → Manager → RH → Paie | États et tâches attendus à chaque étape |
| WF-02 | Condition (durée > 5 j → étape RH) | Étape incluse/exclue selon la condition |
| WF-03 | Validation parallèle (tous / un parmi N) | Join correct |
| WF-04 | Délégation active | Tâche assignée au délégataire, trace du délégant |
| WF-05 | Validateur absent / inexistant | Escalade selon configuration |
| WF-06 | Relance et SLA dépassé | Notification à J+n, escalade |
| WF-07 | Refus sans motif | Rejet (motif obligatoire) |
| WF-08 | Publication d'une v2 pendant une instance v1 | L'instance termine en v1 |
| WF-09 | Auto-validation | Interdite (SoD) |

### 3.5 Moteur d'expressions (sécurité)

Tentatives d'accès à `constructor`, `__proto__`, `process`, fonctions non déclarées, récursion profonde, expressions géantes → **toutes rejetées** ; temps d'évaluation borné.

## 4. Critères d'acceptation par module (synthèse)

| Module | Critères d'acceptation clés |
|---|---|
| **SuperAdmin** | Un tenant créé est utilisable immédiatement (admin invité, rôles, politique) ; un tenant suspendu bloque toute connexion et tout job en < 1 min ; quota de licence appliqué |
| **Auth** | Verrouillage après N échecs ; rejeu de refresh token → famille révoquée ; MFA obligatoire pour rôles privilégiés ; déconnexion globale effective |
| **Organisation** | Arbre « au 31/12/N-1 » exact après réorganisation ; cycle hiérarchique impossible ; organigramme reflète les affectations du jour |
| **Collaborateur** | Chevauchement d'affectations impossible ; timeline complète ; champs C3 invisibles sans droit ; matricule unique par société |
| **Contrats** | Alerte J-30 avant fin de CDD / période d'essai ; renouvellement crée un nouveau contrat lié ; document généré conforme au modèle |
| **Mouvements/départs** | Un mouvement validé crée les nouvelles lignes historisées à la date d'effet ; accès désactivé le lendemain de la sortie |
| **Congés** | Durée calculée selon calendrier et jours fériés de l'établissement ; solde = somme du ledger ; aucune demande chevauchante ; annulation recrédite |
| **Recrutement** | Étapes du pipeline paramétrables par client ; conversion candidat → collaborateur sans ressaisie ; données candidat purgées à échéance du consentement |
| **Formation** | Motif obligatoire si configuré ; participation → heures et compétences mises à jour ; budget consommé = somme des coûts |
| **Performance** | Somme des pondérations = 100 % ; formulaire appliqué selon population ; PDI génère des demandes de formation |
| **Paie** | PAY-01 à PAY-13 ; clôture impossible par le préparateur ; bulletin PDF identique au résultat calculé |
| **Builder** | Un champ personnalisé publié apparaît dans le formulaire, l'API, l'export et le reporting avec sa classe de sensibilité ; aucune définition ne peut produire de SQL |
| **Reporting** | Un rapport renvoie uniquement les données du périmètre de l'utilisateur qui l'exécute ; champs C3 exclus sans droit |

## 5. Données de test

- **Fixtures** construites par *factories* typées (pas de dumps), un **tenant jetable par test d'intégration** pour l'isolation et le parallélisme.
- **Jeu volumineux** généré de manière déterministe (seed) pour la charge.
- Aucune donnée personnelle réelle dans les tests ou les dépôts.
