# 01 — Vision produit & cahier des charges fonctionnel (synthèse)

> **Projet** : GLOBAL HR PLATFORM (nom provisoire)
> **Phase** : 1 — Architecture & conception
> **Statut** : Proposition soumise à validation
> **Version** : 0.1

---

## 1. Énoncé de vision

> *Offrir aux groupes multinationaux un SIRH unique, sécurisé et paramétrable, qui couvre tout le cycle de vie du collaborateur — du besoin de recrutement jusqu'au départ — tout en restant aussi simple à utiliser qu'un outil grand public.*

### 1.1 Problèmes adressés

| Problème constaté dans les grands groupes | Réponse de la plateforme |
|---|---|
| SIRH fragmentés (un outil par pays / filiale / processus) | Plateforme unique multi-pays, multi-sociétés, multi-devises |
| Données collaborateur dupliquées et incohérentes | Référentiel collaborateur unique, historisé à date d'effet |
| Processus figés, dépendants de l'IT pour chaque évolution | Builder no-code : formulaires, workflows, menus, rapports |
| Paie spécifique à chaque pays, codée en dur et opaque | Moteur de paie à règles versionnées, explicable ligne par ligne |
| Risques de fuite de données sensibles (salaire, santé, identité) | Zero Trust, RLS PostgreSQL, ABAC, chiffrement applicatif, audit infalsifiable |
| Reporting consolidé groupe difficile | Couche sémantique de reporting avec droits appliqués à chaque requête |
| Ergonomie complexe → faible adoption | UX « Linear/Notion » : peu de clics, recherche globale, centre de tâches |

### 1.2 Cibles

| Segment | Taille | Enjeux principaux |
|---|---|---|
| Groupe multinational | 5 000 – 100 000 collaborateurs, 5 – 50 pays | Consolidation, conformité locale, gouvernance des accès |
| Grande entreprise nationale multi-sites | 1 000 – 10 000 | Paie, temps, workflow, paramétrage |
| ETI en croissance internationale | 300 – 2 000 | Rapidité de mise en œuvre, modules activables progressivement |

### 1.3 Personas

| Persona | Objectif principal | Fréquence | Espace |
|---|---|---|---|
| **Éditeur — SuperAdmin plateforme** | Créer/activer les clients, licences, modules, versions | Hebdomadaire | SuperAdmin |
| **Administrateur client (Groupe)** | Paramétrer l'organisation, les rôles, les workflows, le Builder | Quotidienne | Admin client |
| **DRH Groupe / Pays** | Piloter les effectifs, la masse salariale, les talents | Quotidienne | RH + BI |
| **Gestionnaire RH** | Gérer dossiers, contrats, mouvements, absences | Intensive | RH |
| **Responsable paie** | Préparer, contrôler, clôturer la paie | Mensuelle intensive | Paie |
| **Responsable formation** | Catalogue, plan, sessions, budget | Quotidienne | Formation |
| **Recruteur** | Pipeline candidats, entretiens, offres | Intensive | ATS |
| **Manager** | Valider, évaluer, demander (formation, recrutement) | Hebdomadaire | Portail manager |
| **Collaborateur** | Consulter, demander (congés, documents), s'évaluer | Mensuelle | Portail collaborateur |
| **Auditeur** | Contrôler la conformité, consulter les journaux | Ponctuelle | Lecture seule + audit |

---

## 2. Principes produit (non négociables)

1. **Une seule vérité par donnée** : chaque information RH a un propriétaire, une date d'effet et un historique.
2. **Sécurité par défaut** : tout accès est refusé sauf autorisation explicite (*deny by default*), contrôlée côté serveur et en base.
3. **Paramétrer plutôt que développer** : les spécificités client passent par la configuration (métadonnées), jamais par un fork du code.
4. **Explicabilité** : tout calcul (paie, solde de congés, ancienneté, score d'évaluation) est traçable et justifiable.
5. **Local d'abord, cloud ensuite** : la V1 tourne intégralement en local (Docker), sans service cloud obligatoire.
6. **Simplicité perçue** : la richesse fonctionnelle est révélée progressivement (*progressive disclosure*), jamais imposée.
7. **Honnêteté fonctionnelle** : aucune fonctionnalité simulée n'est présentée comme opérationnelle ; aucun pack réglementaire n'est déclaré « conforme » sans validation par un expert du pays.

---

## 3. Périmètre fonctionnel (cahier des charges synthétique)

Le détail des fonctionnalités par module figure dans [02-cartographie-fonctionnelle.md](02-cartographie-fonctionnelle.md). Ce chapitre fixe les exigences transverses.

### 3.1 Exigences transverses fonctionnelles

| ID | Exigence | Priorité |
|---|---|---|
| EXF-01 | Multi-tenant strict : un client = un espace de données isolé | Must |
| EXF-02 | Multi-pays, multi-sociétés, multi-établissements, multi-devises | Must |
| EXF-03 | Multilingue (FR, EN, AR avec RTL en V1 ; extensible) | Must |
| EXF-04 | Historisation à date d'effet des données RH (consultation « à date ») | Must |
| EXF-05 | Workflows paramétrables par client (niveaux, conditions, délégations, relances) | Must |
| EXF-06 | Champs et formulaires personnalisés sans développement | Must |
| EXF-07 | Recherche globale (collaborateurs, postes, documents, demandes) respectant les droits | Must |
| EXF-08 | Centre de tâches unifié (toutes les validations en attente) | Must |
| EXF-09 | Notifications in-app + e-mail (SMTP local en V1) | Must |
| EXF-10 | Imports / exports CSV et Excel avec rapport d'erreurs | Must |
| EXF-11 | Vues sauvegardées, favoris, historique de navigation | Should |
| EXF-12 | Aide contextuelle par écran | Should |
| EXF-13 | Rapports programmés envoyés par e-mail | Should |
| EXF-14 | API publique documentée + webhooks | Should (V1.x) |
| EXF-15 | SSO (OIDC/SAML), Entra ID, LDAP | Could (V2), architecture prête en V1 |

### 3.2 Exigences non fonctionnelles

| ID | Catégorie | Exigence | Cible V1 (à mesurer en Phase 8) |
|---|---|---|---|
| ENF-01 | Volumétrie | Collaborateurs par tenant | 50 000 actifs + 10 ans d'historique |
| ENF-02 | Concurrence | Utilisateurs simultanés | 500 sur un nœud API standard, scalable horizontalement |
| ENF-03 | Performance | Temps de réponse API (p95) lecture | < 300 ms |
| ENF-04 | Performance | Liste paginée 50 lignes avec filtres | < 500 ms p95 |
| ENF-05 | Traitement de masse | Calcul de paie | 10 000 bulletins < 15 min (job asynchrone, reprise sur incident) |
| ENF-06 | Disponibilité | Objectif de service (hors local) | 99,5 % puis 99,9 % |
| ENF-07 | Sauvegarde | RPO / RTO | RPO 24 h (dump) → 15 min (WAL archiving) ; RTO 4 h |
| ENF-08 | Sécurité | Référentiel | OWASP ASVS 4.0 niveau 2 (niveau 3 pour auth, paie, audit) |
| ENF-09 | Accessibilité | Référentiel | WCAG 2.1 AA |
| ENF-10 | Compatibilité | Navigateurs | 2 dernières versions Chrome, Edge, Firefox, Safari |
| ENF-11 | Responsive | Supports | Desktop (prioritaire), tablette, mobile (portails collaborateur/manager) |
| ENF-12 | Observabilité | Logs | JSON structurés, corrélation `requestId`/`tenantId`, sans donnée sensible |

### 3.3 Hors périmètre V1 (assumé et documenté)

| Élément | Raison | Cible |
|---|---|---|
| Signature électronique réelle | Intégration tierce (DocuSign, Yousign…) | V2 — interface `SignatureProvider` prête |
| SSO SAML / Entra ID / LDAP | Dépend de l'environnement client | V2 — interface `IdentityProvider` prête |
| Publication sur job boards | API tierces | V2 — connecteurs |
| Application mobile native | PWA responsive suffisante en V1 | V3 |
| Déclarations sociales télé-transmises | Formats officiels par pays + homologation | V2+ (génération de fichiers en V1) |
| BI externe (Power BI…) | Export / API en V1 | V2 — connecteur OData/SQL lecture |
| IA (matching CV, suggestions) | Hors besoin initial | V3 — à cadrer (RGPD / loi 09-08) |

---

## 4. Proposition de valeur par espace

```mermaid
mindmap
  root((GLOBAL HR<br/>PLATFORM))
    SuperAdmin
      Clients & licences
      Modules & versions
      Supervision technique
    Admin client
      Organisation
      Rôles & périmètres
      Builder no-code
      Paramètres métier
    RH
      Dossiers collaborateurs
      Contrats & mouvements
      Temps & absences
      Recrutement
      Formation
      Talents
      Paie
    Manager
      Mon équipe
      Validations
      Évaluations
      Demandes
    Collaborateur
      Mon dossier
      Mes congés
      Mes documents
      Mes formations
      Mon évaluation
```

---

## 5. Indicateurs de succès produit

| KPI | Cible 12 mois après mise en production |
|---|---|
| Taux d'adoption portail collaborateur | > 80 % des collaborateurs connectés au moins 1×/trimestre |
| Délai moyen de validation d'une demande de congé | < 48 h |
| Part des évolutions client réalisées par paramétrage (sans dev) | > 90 % |
| Incidents de sécurité inter-tenant | **0** (exigence absolue) |
| Écarts de paie détectés après clôture | < 0,5 % des bulletins |
| Satisfaction utilisateurs (SUS) | > 75 |
