# Modèles d'export pré-remplis — points à vérifier

> Incrément 6.12 (ADR-065). Ces modèles sont des **points de départ**. Installés, ils deviennent des modèles de votre espace, modifiables dans **Paie → Exports**. Faites vérifier chacun par l'interlocuteur concerné **avant tout usage réel** : banque, comptable, organisme social.

## 1. Virements de salaires — CSV générique (`GENERIC_TRANSFER_CSV`)

- Une ligne par collaborateur dont le net à payer est positif.
- Colonnes : Matricule ; Bénéficiaire ; Compte (IBAN, sinon numéro national) ; BIC ; Montant (virgule décimale) ; Devise ; Libellé « Salaire AAAA-MM ».
- Séparateur `;`, UTF-8 avec BOM, fin de ligne CRLF, ligne d'en-tête.
- **À vérifier avec la banque** : colonnes attendues, ordre, séparateur, encodage, en-tête et ligne de total éventuels.

## 2. Virements SEPA — pain.001.001.03 (`SEPA_PAIN_001`)

- Un lot unique (`PmtInf`), une transaction par collaborateur payé, code de catégorie `SALA`.
- Le compte du bénéficiaire est identifié par son seul IBAN (sans BIC).
- Paramètres à saisir : IBAN et BIC du compte émetteur.
- **À vérifier** :
  - zone SEPA et euros uniquement (non applicable au dirham ni au franc CFA) ;
  - version du schéma attendue par la banque (`.03` ou `.09`) ;
  - options (`BtchBookg`, frais `SLEV`) ;
  - la banque peut exiger une validation XSD de son côté.

## 3. Journal de paie — plan comptable marocain (`ACCOUNTING_MA_JOURNAL`)

Écritures cumulées par compte, une ligne par compte et par sens :

| Rubrique ou total | Part | Sens | Compte |
|---|---|---|---|
| Brut (GROSS) | — | Débit | 6171 Rémunérations du personnel |
| Net à payer (NET_PAY) | — | Crédit | 4432 Rémunérations dues au personnel |
| CNSS, AMO | salariale | Crédit | 4441 |
| CIMR | salariale | Crédit | 4443 |
| Impôt sur le revenu | — | Crédit | 4452 |
| Avances | — | Crédit | 3431 |
| Cotisations patronales (total) | — | Débit | 6174 Charges sociales |
| CNSS, AMO, allocations familiales, taxe de formation professionnelle | patronale | Crédit | 4441 |
| CIMR | patronale | Crédit | 4443 |

- Une rubrique ajoutée à vos règles et non imputée rend les écritures déséquilibrées. Le fichier est alors **bloqué** et le déséquilibre signalé.
- **À vérifier avec le comptable** :
  - numéros de comptes (subdivisions propres à l'entreprise) ;
  - libellés ;
  - colonnes et format attendus par le logiciel comptable ;
  - code du journal.

## 4. CNSS Maroc — bordereau de déclaration des salaires (`CNSS_MA_BDS`) — STRUCTURE INDICATIVE

Le cahier des charges e-BDS de la CNSS n'est pas public. La structure ci-dessous est **indicative**. Elle doit être comparée au cahier des charges en vigueur, à obtenir auprès de la CNSS ou du portail Damancom. Le dépôt sur Damancom part en principe du **fichier préétabli** fourni par la CNSS.

Format retenu : largeur fixe de 260 caractères par enregistrement, Latin-1, CRLF, majuscules sans accents. Nom du fichier : `DS_<affiliation>_<AAAAMM>.txt`.

| Enregistrement | Positions (1 = premier caractère) |
|---|---|
| B00 (en-tête) | 1-3 type ; 4-10 n° d'affiliation ; 11-16 période AAAAMM ; 17-260 zone réservée |
| B01 (employeur) | 1-16 comme B00 ; 17-56 raison sociale ; 57-62 nombre de salariés ; 63-75 masse salariale (centimes) ; reste réservé |
| B02 (salarié) | 1-16 comme B00 ; 17-25 n° d'immatriculation ; 26-85 nom et prénom ; 86-87 enfants ; 88-89 jours déclarés ; 90-102 salaire réel (centimes) ; 103-115 salaire plafonné (centimes) ; reste réservé |
| B03 (totaux) | 1-16 comme B00 ; 17-22 nombre de salariés ; 23-37 total des salaires réels (centimes) ; reste réservé |

Points à trancher :

1. Types et ordre des enregistrements. Le fichier officiel compterait des enregistrements B00 à B06, dont certains servent aux entrants et aux sortants.
2. Positions, largeurs, cadrage et remplissage de chaque zone.
3. Jours déclarés : modèle à 26 jours pour un mois complet, au prorata des jours sous contrat.
4. Plafond du salaire déclaré : 6 000 MAD dans le modèle, à confirmer.
5. Salariés sans immatriculation. Le fichier est bloqué ; leur n° de sécurité sociale se saisit dans le dossier, pièce d'identité « Sécurité sociale ».
6. Le n° d'affiliation de l'employeur est repris de la fiche société (champ « N° de sécurité sociale »).

## 5. IR Maroc — état mensuel des retenues (`IR_MA_MONTHLY_STATEMENT`)

Document de travail (CSV) : une ligne par salarié (matricule, nom, CIN, brut imposable, net imposable, IR retenu). Le versement de l'IR se fait sur SIMPL-IR ; ce fichier sert au contrôle et à l'archivage.

- **À vérifier** : rubriques `NET_TAXABLE` et `INCOME_TAX` du pack Maroc (à adapter si vos règles utilisent d'autres codes) ; colonnes attendues par votre déclarant.

## 6. IR Maroc — état 9421 des traitements et salaires (`IR_MA_9421`) — STRUCTURE INDICATIVE

Déclaration annuelle (XML) produite à partir des cumuls de l'année : identifiant fiscal, année, nombre de salariés, totaux, puis une entrée par salarié (nom, prénom, CIN, n° CNSS, date d'entrée, brut, brut imposable, frais professionnels, cotisations, net imposable, IR retenu).

- **À vérifier contre le schéma XSD officiel de la DGI (SIMPL-IR, version en vigueur)** : noms et ordre des balises, rubriques et totaux attendus, encodage.
- Non couverts : personnel occasionnel, stagiaires, rémunérations exonérées, indemnités spécifiques.
