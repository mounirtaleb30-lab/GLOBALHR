# Pack paie Maroc — dossier de validation pour l'expert paie

> **Statut : PRÉ-REMPLI, À VÉRIFIER.** Ce pack (`MA@2025.3`) reprend les règles connues pour
> 2025 (loi de finances 2025). La validation dans l'application est **facultative** (choix du
> client, 2026-11-10) : la vérification par un expert reste vivement recommandée avant une paie
> réelle. Les changements de la loi de finances 2026 n'y sont **pas** intégrés : ils sont à vérifier.

Ce document vous permet de :

1. vérifier chaque paramètre du pack et sa référence légale (§ 2) ;
2. vérifier le calcul pas à pas sur 7 cas de référence (§ 3) ; les mêmes cas sont des tests
   automatisés (`packages/payroll-engine/src/engine.test.ts`), donc le logiciel donne
   exactement ces résultats ;
3. trancher les points d'attention listés (§ 4) ;
4. valider la version dans l'application (§ 5).

---

## 1. Périmètre

| Inclus | Exclu de cette version (à traiter ou à paramétrer) |
|---|---|
| Salariés du secteur privé non agricole, paie **mensuelle** | SMIG / SMAG (contrôle du minimum légal) |
| Salaire de base, absence non rémunérée, heures supplémentaires (25 / 50 / 100 %) | Indemnités exonérées (transport, représentation, panier…) |
| Prime d'ancienneté, prime exceptionnelle, avantages en nature | Rappels sur périodes clôturées |
| Prorata des entrées / sorties en cours de mois (jours calendaires) ; absences non payées validées dans le module Congés | — |
| CNSS (prestations sociales, allocations familiales), TFP, AMO, CIMR | Régularisation annuelle de l'IR, rappels, régimes spéciaux |
| IR mensuel (frais professionnels, barème, charges de famille) | Saisies sur salaire, prêts (hors avance simple) |
| Avance sur salaire | Taxe de formation : exonérations particulières |

## 2. Paramètres à vérifier

Valeurs modifiables dans **Paie → Règles de paie → Version → Constantes / Barèmes** (sur un
brouillon). Chaque valeur porte sa référence dans l'application.

### 2.1 Constantes

| Code | Valeur | Signification | Référence indiquée | Vérifié |
|---|---|---|---|---|
| `MONTHLY_LEGAL_HOURS` | 191 | Heures mensuelles (taux horaire = salaire / 191) | Code du travail, art. 184 | ☐ |
| `WORKING_DAYS_PER_MONTH` | 26 | Salaire journalier = salaire / 26 | Usage | ☐ |
| `OT_RATE_25` / `_50` / `_100` | 0,25 / 0,50 / 1,00 | Majorations des heures supplémentaires | Code du travail, art. 201 | ☐ |
| `CNSS_CEILING` | 6 000 | Plafond mensuel CNSS | Dahir 1-72-184 | ☐ |
| `CNSS_RATE_EMPLOYEE` | 4,48 % | CNSS prestations sociales, salarié | Dahir 1-72-184 | ☐ |
| `CNSS_RATE_EMPLOYER` | 8,98 % | CNSS prestations sociales, employeur | Dahir 1-72-184 | ☐ |
| `AF_RATE` | 6,40 % | Allocations familiales (employeur, sans plafond) | Dahir 1-72-184 | ☐ |
| `TFP_RATE` | 1,60 % | Taxe de formation professionnelle (employeur) | — | ☐ |
| `AMO_RATE_EMPLOYEE` | 2,26 % | AMO salarié (sans plafond) | Loi 65-00 | ☐ |
| `AMO_RATE_EMPLOYER` | 2,26 % | AMO employeur | Loi 65-00 | ☐ |
| `AMO_PARTICIPATION_RATE` | 1,85 % | Contribution de solidarité AMO (employeur) | Loi 65-00 | ☐ |
| `CIMR_EMPLOYER_FACTOR` | 1,3 | Part patronale CIMR = taux salarial × 1,3 | Contrat d'adhésion de l'employeur | ☐ |
| `FP_MONTHLY_THRESHOLD` | 6 500 | Seuil des frais professionnels (78 000 / 12) | CGI, art. 59 | ☐ |
| `FP_RATE_LOW` / `FP_RATE_HIGH` | 35 % / 25 % | Taux des frais professionnels sous / au-delà du seuil | CGI, art. 59 | ☐ |
| `FP_MONTHLY_CAP` | 2 916,67 | Plafond mensuel (35 000 / 12) | CGI, art. 59 | ☐ |
| `FAMILY_CHARGE_MONTHLY` | 41,67 | Réduction par personne à charge (500 / 12) | CGI, art. 74 | ☐ |
| `FAMILY_MAX_DEPENDENTS` | 6 | Nombre maximal de personnes à charge | CGI, art. 74 | ☐ |

### 2.2 Barèmes

**IR mensuel** (`IR_MONTHLY`, barème « avec somme à déduire » : IR = SNI × taux − somme à déduire,
tranche retenue = la dernière dont la borne est atteinte) — CGI, art. 73-I :

| Salaire net imposable mensuel à partir de | Taux | Somme à déduire | Vérifié |
|---|---|---|---|
| 0 | 0 % | 0 | ☐ |
| 3 333,33 | 10 % | 333,33 | ☐ |
| 5 000 | 20 % | 833,33 | ☐ |
| 6 666,67 | 30 % | 1 500 | ☐ |
| 8 333,33 | 34 % | 1 833,33 | ☐ |
| 15 000 | 37 % | 2 283,33 | ☐ |

**Prime d'ancienneté** (`SENIORITY_RATES`, taux selon les années révolues) — Code du travail,
art. 350 : 0 % avant 2 ans, 5 % dès 2 ans, 10 % dès 5 ans, 15 % dès 12 ans, 20 % dès 20 ans,
25 % dès 25 ans. ☐

### 2.3 Règles de calcul (rubriques)

| Ordre | Rubrique | Calcul |
|---|---|---|
| 10 | Salaire de base | = salaire mensuel du dossier × jours calendaires sous contrat / jours du mois |
| 20 | Absence non rémunérée | = − salaire / 26 × (jours saisis + jours de congé non payé validés) |
| 30 | Heures supplémentaires | taux horaire (salaire / 191, **arrondi au centime**) × (h25 × 1,25 + h50 × 1,5 + h100 × 2) |
| 40 | Prime d'ancienneté | (salaire de base + absence + heures sup.) × taux du barème d'ancienneté |
| 50 | Prime exceptionnelle | = montant saisi |
| 60 | Avantages en nature | = montant saisi (imposable, soumis, **non versé**) |
| 70–77 | Transport, panier, déplacement, représentation | montant de la fiche × jours sous contrat / jours du mois ; part exonérée = min(montant, plafond), excédent imposable et soumis |
| 100 | CNSS | assiette = brut soumis plafonné à 6 000 ; 4,48 % / 8,98 % |
| 110 | AMO | assiette = brut soumis ; 2,26 % / 4,11 % |
| 120 | Allocations familiales | assiette = brut soumis ; 6,40 % employeur |
| 130 | Formation professionnelle | assiette = brut soumis ; 1,60 % employeur |
| 140 | CIMR | si taux > 0 : assiette = brut soumis ; taux salarial / taux × 1,3 |
| 200 | Frais professionnels | min(brut imposable × (35 % si brut imposable ≤ 6 500, sinon 25 %) ; 2 916,67) |
| 210 | Salaire net imposable | max(0 ; brut imposable − frais pro − CNSS − AMO − CIMR) |
| 220 | IR brut | barème IR mensuel appliqué au net imposable |
| 230 | Charges de famille | min(IR brut ; min(personnes ; 6) × 41,67) |
| 300 | IR | max(0 ; IR brut − charges de famille) |
| 400 | Avance sur salaire | = montant saisi |

**Totaux** : brut = gains + avantages ; net à payer = gains versés − cotisations salariales − IR −
retenues ; coût employeur = brut + cotisations patronales.

**Arrondi** : chaque assiette et chaque montant de ligne est arrondi au centime, au plus proche
(0,005 → 0,01). Les taux ne sont pas arrondis.

---

## 3. Cas de référence (calculs pas à pas)

Pour refaire un cas dans l'application : **Paie → Simulation**, version à valider, données
« Saisie libre », puis les valeurs indiquées.

### Cas 1 — 8 000 MAD, 6 ans d'ancienneté, 2 personnes à charge

| Étape | Calcul | Résultat |
|---|---|---|
| Salaire de base | | 8 000,00 |
| Ancienneté | 6 ans → 10 % × 8 000 | 800,00 |
| **Brut** (imposable = soumis) | 8 000 + 800 | **8 800,00** |
| CNSS salarié | min(8 800 ; 6 000) = 6 000 × 4,48 % | 268,80 |
| AMO salarié | 8 800 × 2,26 % | 198,88 |
| Frais professionnels | 8 800 > 6 500 → 25 % × 8 800 = 2 200 (< 2 916,67) | 2 200,00 |
| Net imposable | 8 800 − 2 200 − 268,80 − 198,88 | 6 132,32 |
| IR brut | tranche 5 000 : 6 132,32 × 20 % − 833,33 = 393,134 | 393,13 |
| Charges de famille | 2 × 41,67 | 83,34 |
| **IR** | 393,13 − 83,34 | **309,79** |
| **Net à payer** | 8 800 − 268,80 − 198,88 − 309,79 | **8 022,53** |
| Patronal | CNSS 538,80 + AMO 361,68 (8 800 × 4,11 %) + AF 563,20 + TFP 140,80 | 1 604,48 |
| **Coût employeur** | 8 800 + 1 604,48 | **10 404,48** |

### Cas 2 — 3 500 MAD, 1 an, aucune personne à charge

| Étape | Calcul | Résultat |
|---|---|---|
| Brut | ancienneté 0 % (< 2 ans) | 3 500,00 |
| CNSS / AMO salarié | 3 500 × 4,48 % ; 3 500 × 2,26 % | 156,80 ; 79,10 |
| Frais professionnels | 3 500 ≤ 6 500 → 35 % | 1 225,00 |
| Net imposable | 3 500 − 1 225 − 156,80 − 79,10 | 2 039,10 |
| IR | < 3 333,33 → 0 % | 0,00 |
| **Net à payer** | 3 500 − 156,80 − 79,10 | **3 264,10** |
| Patronal | CNSS 314,30 + AMO 143,85 + AF 224,00 + TFP 56,00 | 738,15 |
| **Coût employeur** | | **4 238,15** |

### Cas 3 — 30 000 MAD, 22 ans, 8 personnes à charge, CIMR 6 %, variables du mois

Variables : 10 h supplémentaires à 25 %, prime exceptionnelle 2 000, avantages en nature 500,
avance 1 000.

| Étape | Calcul | Résultat |
|---|---|---|
| Salaire de base | | 30 000,00 |
| Heures sup. | taux horaire 30 000 / 191 = 157,068… → 157,07 ; × 10 × 1,25 = 1 963,375 | 1 963,38 |
| Ancienneté | 22 ans → 20 % × (30 000 + 1 963,38) = 6 392,676 | 6 392,68 |
| Prime exceptionnelle | | 2 000,00 |
| Avantages en nature | (non versés) | 500,00 |
| **Brut** | | **40 856,06** |
| CNSS | plafond 6 000 → 268,80 / patronal 538,80 | 268,80 |
| AMO | 40 856,06 × 2,26 % / × 4,11 % | 923,35 / 1 679,18 |
| AF / TFP (patronal) | × 6,40 % ; × 1,60 % | 2 614,79 ; 653,70 |
| CIMR | × 6 % / × 7,8 % (6 % × 1,3) | 2 451,36 / 3 186,77 |
| Frais professionnels | 25 % × 40 856,06 = 10 214,02 → plafond | 2 916,67 |
| Net imposable | 40 856,06 − 2 916,67 − 268,80 − 923,35 − 2 451,36 | 34 295,88 |
| IR brut | 34 295,88 × 37 % − 2 283,33 = 10 406,1456 | 10 406,15 |
| Charges de famille | min(8 ; 6) = 6 × 41,67 | 250,02 |
| **IR** | | **10 156,13** |
| Avance | | 1 000,00 |
| **Net à payer** | gains versés 40 356,06 − cotisations 3 643,51 − IR 10 156,13 − avance 1 000 | **25 556,42** |
| Patronal | 538,80 + 1 679,18 + 2 614,79 + 653,70 + 3 186,77 | 8 673,24 |
| **Coût employeur** | 40 856,06 + 8 673,24 | **49 529,30** |

### Cas 4 — 7 800 MAD, 2 jours d'absence non rémunérée, 3 ans, 1 personne à charge

| Étape | Calcul | Résultat |
|---|---|---|
| Salaire de base | | 7 800,00 |
| Absence | − 7 800 / 26 × 2 | − 600,00 |
| Ancienneté | 5 % × (7 800 − 600) | 360,00 |
| **Brut** | | **7 560,00** |
| CNSS / AMO | 268,80 ; 7 560 × 2,26 % = 170,856 | 268,80 ; 170,86 |
| Frais professionnels | 25 % × 7 560 | 1 890,00 |
| Net imposable | 7 560 − 1 890 − 268,80 − 170,86 | 5 230,34 |
| IR brut | 5 230,34 × 20 % − 833,33 = 212,738 | 212,74 |
| **IR** | 212,74 − 41,67 | **171,07** |
| **Net à payer** | 7 560 − 268,80 − 170,86 − 171,07 | **6 949,27** |

### Cas 5 — 8 000 MAD, moins de 2 ans, 2 personnes à charge (scénario de recette de l'interface)

| Étape | Calcul | Résultat |
|---|---|---|
| Brut | ancienneté 0 % | 8 000,00 |
| CNSS / AMO | 268,80 ; 180,80 | |
| Frais professionnels | 25 % × 8 000 | 2 000,00 |
| Net imposable | 8 000 − 2 000 − 268,80 − 180,80 | 5 550,40 |
| IR brut | 5 550,40 × 20 % − 833,33 | 276,75 |
| **IR** | 276,75 − 83,34 | **193,41** |
| **Net à payer** | 8 000 − 268,80 − 180,80 − 193,41 | **7 356,99** |
| **Coût employeur** | 8 000 + 538,80 + 328,80 + 512,00 + 128,00 | **9 507,60** |

### Cas 6 — 9 000 MAD, entrée le 16 d'un mois de 30 jours, 1 jour de congé sans solde validé

Données fournies par la plateforme : jours du mois 30, jours sous contrat 15 (du 16 au 30),
1 jour d'absence non payée repris du module Congés.

| Étape | Calcul | Résultat |
|---|---|---|
| Salaire de base | 9 000 × 15 / 30 | 4 500,00 |
| Absence non rémunérée | − 9 000 / 26 × 1 = − 346,1538 | − 346,15 |
| **Brut** | ancienneté 0 % | **4 153,85** |
| CNSS / AMO | 4 153,85 × 4,48 % = 186,092 ; × 2,26 % = 93,877 | 186,09 ; 93,88 |
| Frais professionnels | 4 153,85 ≤ 6 500 → 35 % | 1 453,85 |
| Net imposable | 4 153,85 − 1 453,85 − 186,09 − 93,88 | 2 420,03 (IR 0) |
| **Net à payer** | 4 153,85 − 186,09 − 93,88 | **3 873,88** |

### Cas 7 — cas 1 + prime de transport 600 et prime de panier 1 000 (éléments de la fiche)

| Étape | Calcul | Résultat |
|---|---|---|
| Transport exonéré / imposable | min(600 ; 500) ; 600 − 500 | 500,00 ; 100,00 |
| Panier exonéré / imposable | plafond 34,20 × 26 = 889,20 ; 1 000 − 889,20 | 889,20 ; 110,80 |
| **Brut** | 8 800 + 500 + 100 + 889,20 + 110,80 | **10 400,00** |
| Brut imposable = brut soumis | 8 800 + 100 + 110,80 | 9 010,80 |
| CNSS / AMO | 268,80 ; 9 010,80 × 2,26 % = 203,644 | 268,80 ; 203,64 |
| Frais professionnels | 25 % × 9 010,80 | 2 252,70 |
| Net imposable | 9 010,80 − 2 252,70 − 268,80 − 203,64 | 6 285,66 |
| IR brut | 6 285,66 × 20 % − 833,33 = 423,802 | 423,80 |
| **IR** | 423,80 − 83,34 | **340,46** |
| **Net à payer** | 10 400 − 268,80 − 203,64 − 340,46 | **9 587,10** |

---

## 4. Points d'attention à trancher

Chaque point peut être corrigé **sans développement**, dans un brouillon (constantes, barèmes,
formules des rubriques), puis republié et validé.

1. **Assiette de la prime d'ancienneté** : salaire de base + heures supplémentaires − absences.
   L'art. 350 du Code du travail exclut certains éléments ; à confirmer pour vos primes.
2. **Frais professionnels** : seuil apprécié sur le brut imposable **du mois** × 12 (6 500 / mois),
   assiette incluant les avantages en nature. À confirmer.
3. **Charges de famille** : 41,67 × n par mois (2 personnes = 83,34) au lieu de 500 × n / 12
   (= 83,33). Écart d'un centime possible ; à trancher (sinon : constante annuelle + formule).
4. **Taux horaire arrondi au centime** avant multiplication par les heures supplémentaires.
5. **Barème IR mensuel** : bornes et sommes à déduire = barème annuel / 12 arrondi au centime.
6. **AMO** : sans plafond ; part patronale 2,26 % + 1,85 %. À confirmer.
7. **CIMR** : part patronale = taux salarial × 1,3 ; dépend du contrat d'adhésion.
8. **Loi de finances 2026** : barème IR, frais professionnels, charges de famille à vérifier ; le
   cas échéant, créer une **nouvelle version** au 1er janvier 2026.
9. **SMIG** : non contrôlé par ce pack.
10. **Prorata des entrées / sorties** (2025.2) : jours **calendaires** sous contrat / jours du
    mois. Autres usages possibles : base 26 jours ou 191 heures. À trancher.
11. **Plafond CNSS** non proratisé en cas d'entrée ou de sortie en cours de mois. À confirmer.
12. **Congés non payés** : le nombre de jours repris est celui calculé par le module Congés selon
    la méthode du type (jours ouvrés ou calendaires) ; la retenue utilise le salaire / 26.
    Vérifier la cohérence avec vos types de congé « non payé ».
13. **Primes propres au collaborateur** (2025.3) — plafonds d'exonération pré-remplis, **à valider** :
    prime de transport 500 MAD/mois (750 hors périmètre urbain ?) ; prime de panier 2 × SMIG
    horaire par jour × 26 jours (34,20 / jour, SMIG horaire à vérifier) ; indemnité de
    déplacement : plafond à **0** (entièrement imposable) tant que vous ne l'avez pas renseigné ;
    prime de représentation : 10 % du salaire de base. La partie exonérée est aussi exclue des
    cotisations : à confirmer.
14. **Prorata des primes** : le montant mensuel de la fiche est proratisé aux jours sous contrat ;
    le plafond de la prime de panier ne l'est pas. À trancher (ex. panier au nombre de jours
    réellement travaillés, via une variable du mois).

## 5. Validation dans l'application (facultative)

Depuis le 2026-11-10, à la demande du client, la validation par un expert est **facultative** :
une version publiée s'applique dès sa date d'effet, et une période peut être clôturée sans
validation. La validation reste disponible comme **attestation** tracée :

1. Un utilisateur avec la permission **« Valider les règles de paie (expert paie) »**
   (`payroll.rules:validate`) ouvre **Paie → Règles de paie**, puis la version publiée « Non validée ».
2. Il vérifie les onglets Rubriques, Constantes, Barèmes et Données d'entrée, et refait les cas
   du § 3 dans **Simulation** (saisie libre).
3. Il clique **Valider (expert paie)** et rédige son attestation (périmètre vérifié, références).
   Une authentification récente est exigée.
4. Séparation des tâches, contrôlée par l'application **et** par la base de données : l'expert ne
   peut valider ni une version qu'il a publiée, ni une version dont il a modifié le contenu.
   Toute correction passe par un nouveau brouillon, publié puis validé.

Une version validée ne peut plus être modifiée. Une nouvelle version à la même date d'effet la
remplace (l'ancienne est conservée, « Remplacée », pour la traçabilité).
