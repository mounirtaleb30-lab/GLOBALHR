# Guide Paie

> Public : **Responsable paie** et **Gestionnaire paie** (module *Paie* souscrit). Les données de paie (salaire, comptes bancaires, bulletins) sont **confidentielles (C3)** : leur affichage peut demander une confirmation d'identité, et chaque lecture sensible est journalisée.
> Retour au [sommaire](README.md).

---

## 1. Qui fait quoi

| Tâche | Responsable paie | Gestionnaire paie |
|---|---|---|
| Consulter les règles, simuler un bulletin | ✓ | ✓ |
| Modifier et publier les règles | ✓ | |
| **Valider** une version des règles (expert paie, autre personne que l'auteur) | ✓ | |
| Éléments de paie du dossier (salaire, personnes à charge, CIMR, éléments fixes) | ✓ | ✓ |
| Coordonnées bancaires : saisir | ✓ | ✓ |
| Coordonnées bancaires : **valider** (jamais sa propre saisie) | ✓ | |
| Périodes : variables, calcul | ✓ | ✓ |
| Périodes : **clôturer** (autre personne que celle qui a calculé) | ✓ | |
| Rappels, bulletins rectificatifs, annulations, réouverture | ✓ (décision par une seconde personne) | ✓ (préparation) |
| Modèles d'export ; produire virements et fichiers comptables | ✓ | |
| Déclarations sociales et fiscales | ✓ | ✓ |
| Modèles de bulletin | ✓ | ✓ |

> **Règle de séparation** : vous ne pouvez jamais modifier votre propre salaire, vos propres éléments de paie ni valider votre propre compte bancaire.

Menu **Paie**, onglets : *Périodes de paie*, *Règles de paie*, *Modèles de bulletin*, *Exports*, *Déclarations*, *Simulation*, *Rubriques*, *Constantes*, *Barèmes*, *Données d'entrée*, *Éléments fixes*.

## 2. Mise en place (une fois par pays)

1. **Règles de paie → installer le pack pays** (ex. Maroc : CNSS, AMO, allocations familiales, formation professionnelle, CIMR, frais professionnels, barème IR, charges de famille, ancienneté, heures supplémentaires, absences, avantages, avance). Le pack est livré **« à valider »** avec ses références légales. Pour un autre pays, **créez votre jeu de règles** (vide, copie ou import d'un fichier exporté).
2. Le contenu se lit dans les onglets **Rubriques**, **Constantes** (taux, plafonds), **Barèmes** (tranches), **Données d'entrée** (variables du mois, éléments récurrents, données du dossier).
3. **Cycle d'une version** : *brouillon* → **publier** (contrôle complet) → version **immuable** → **validation** (facultative selon votre organisation) par un expert paie distinct de l'auteur. Une mise à jour du pack crée un nouveau brouillon (**« Mettre à jour depuis le pack »**).
4. **Éléments fixes** (primes et retenues mensuelles : transport, panier…) : ajouter, modifier ou désactiver **sans formule** (nature, imposable, soumis à cotisations, prorata) ; chaque changement entre dans un brouillon à publier à la date d'effet choisie. **Saisie en masse des montants** : un élément, une société, une date d'effet, un montant par collaborateur (ou le même pour tous).
5. **Modèles de bulletin** : un par pays, ou par société (prioritaire) — langue, logo, bases et taux, lignes à zéro, cotisations patronales, cumuls, identifiants employeur (CNSS, ICE, IF, RC…), informations du collaborateur, rubriques masquées, mentions légales ; **aperçu** PDF (filigrane « EXEMPLE »).
6. **Profondeur des rappels** : de 1 à 36 mois (12 par défaut).

## 3. Dossier de paie d'un collaborateur

Fiche collaborateur → carte **« Éléments de paie »** :

| Élément | Remarque |
|---|---|
| Salaire de base, personnes à charge, taux CIMR | Datés par contrat ; salaire **chiffré**. |
| Éléments récurrents (primes, indemnités) | Montant à date ; arrêt à une date. |
| **Coordonnées bancaires** | IBAN contrôlé (ou autre numéro), affiché masqué (•••• 4921). Tout changement est une **demande** validée par une autre personne (jamais l'auteur, jamais l'intéressé) avant d'être utilisée ; refus motivé ; le numéro complet s'affiche à la demande (lecture journalisée). |
| Cumuls annuels | Brut, cotisations, impôt, net, coût employeur, par année. |

**Simulation** (onglet ou depuis la fiche) : bulletin calculé et **expliqué ligne à ligne** (assiette, plafond, tranche, taux) ; rien n'est enregistré.

## 4. Le cycle mensuel

**Périodes de paie** : une période par société et par mois.

1. **Ouvrir** la période du mois.
2. **Variables du mois** (heures, primes, avances…) : seules les variables prévues par les règles sont acceptées. Les **heures supplémentaires** validées dans *Temps et présences* s'envoient d'un clic (carte « Heures supplémentaires » : heures par catégorie et semaines encore à valider).
3. **Rappels des mois clôturés** : **« Rechercher les rappels »** repère les salariés dont un mois passé a changé (salaire, éléments, absences, contrat, règles, embauche antidatée) ; écart rubrique par rubrique ; **inclure** ou **écarter** avec motif. La clôture est refusée tant qu'un rappel attend une décision.
4. **Calculer** : calcul par lots en arrière-plan, suivi en direct ; un salarié en erreur (ex. sans salaire) n'arrête pas les autres. Données reprises automatiquement : salaire, personnes à charge, ancienneté, jours sous contrat, absences non payées validées — l'**origine** de chaque donnée est indiquée. La période signale **« à refaire »** si une donnée change après le calcul.
5. **Contrôler** les résultats ; **PDF** de chaque bulletin (filigrane **« PROVISOIRE »** avant clôture).
6. **Clôturer** (Responsable paie, autre personne que celle qui a lancé le calcul) : exige un dernier calcul complet, sans erreur et à jour. La période devient **immuable**, le modèle de bulletin est figé, les cumuls sont alimentés, chaque salarié est prévenu que son bulletin est disponible dans **Mes bulletins**.

## 5. Après la clôture

### 5.1 Fichiers de paie (virements, comptabilité)

Page d'une période **clôturée** → **Fichiers de paie** : choisir le modèle et la date de paiement → **Contrôler** → **Produire le fichier**. Toute anomalie (compte non validé, immatriculation manquante, écritures déséquilibrées, valeur trop longue) bloque la production. Chaque fichier est journalisé avec son empreinte.

**Exports → modèles** (Responsable paie) : CSV, largeur fixe ou XML ; en-tête, lignes, fin ; chaque champ est une formule ; mise en forme des montants et dates ; **schéma comptable** (débit / crédit par rubrique) ; **paramètres** (IBAN émetteur, n° d'affiliation…) ; **aperçu**. Bibliothèque pré-remplie **à vérifier** : virements CSV, SEPA, journal de paie (plan comptable marocain), bordereau CNSS indicatif.

### 5.2 Déclarations sociales et fiscales

Onglet **Déclarations** : échéancier de l'année (CNSS et IR mensuels, état 9421 annuel) avec état et retard.
1. **Préparer** : calcul à partir des paies clôturées (rectificatifs et rappels pris en compte).
2. **Contrôles** bloquants (affiliation CNSS, identifiant fiscal, immatriculations) et avertissements.
3. **Fichier** par le modèle d'export choisi (structures indicatives, modifiables).
4. **Préétabli CNSS** : import et rapprochement (entrants à déclarer, assurés non payés).
5. **Cycle** : préparée → contrôlée → **déposée** (référence, date) → **payée** (référence, montant). Une correction tardive propose une **rectificative**. Relances avant l'échéance et en cas de retard.

### 5.3 Corriger une paie clôturée

Une paie clôturée n'est jamais modifiée en place :

| Besoin | Démarche |
|---|---|
| Écart sur un mois passé | **Rappel** inclus dans la paie en cours (lignes « Rappel 09/2026 — … » avec les cotisations du mois d'origine). |
| Bulletin faux | **Bulletin rectificatif** : recalcul avec les données corrigées, approuvé par un valideur ; l'écart de net est régularisé sur la paie suivante ; le collaborateur voit l'original « remplacé » et télécharge le rectificatif. |
| Bulletin versé à tort | **Annulation** du bulletin (même circuit) ; le net est à récupérer sur la paie suivante. |
| Erreur de fond | **Réouverture** de la période, motivée, approuvée par une autre personne ; impossible si des fichiers ont été produits ou si un mois suivant est clôturé. |

La page Paie liste les corrections et réouvertures **à valider**.
