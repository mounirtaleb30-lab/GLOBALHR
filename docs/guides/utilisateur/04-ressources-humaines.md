# Guide Ressources humaines

> Public : **Direction RH** et **Gestionnaire RH**. Toutes les listes portent sur le **périmètre** de votre rôle (société, pays, établissement, unité…).
> La paie, la formation et le recrutement ont leurs propres guides : [Paie](05-paie.md), [Formation](06-formation.md), [Recrutement](07-recrutement.md).
> Retour au [sommaire](README.md).

---

## 1. Qui fait quoi

| Tâche | Direction RH | Gestionnaire RH |
|---|---|---|
| Dossiers, embauches, mouvements, départs, documents | ✓ | ✓ |
| Données confidentielles (C2/C3) des dossiers | ✓ | ✓ |
| Imports de masse | ✓ | ✓ |
| Référentiels du personnel (types de contrat, motifs de départ) | ✓ | |
| Congés : gestion de l'équipe et saisie RH | ✓ | ✓ |
| Congés : paramétrage (types, horaires, jours fériés, acquisition) | ✓ | |
| Attestations : délivrer, traiter les demandes | ✓ | ✓ |
| Attestations : modèles | ✓ | |
| Temps : planning, présences, feuilles de temps, heures supplémentaires | ✓ | ✓ |
| Temps : paramètres, connecteurs de pointeuses | ✓ | |
| Évaluation : revue RH | ✓ | ✓ |
| Évaluation : campagnes et grilles | ✓ | |
| Talents : revues, postes clés, viviers | ✓ | |
| Talents : vue 360°, feedback 360° | ✓ | ✓ |
| Recrutement : demandes, offres, candidats | ✓ | ✓ |
| Recrutement : paramètres | ✓ | |
| Tableau de bord RH | ✓ (+ objectifs et alertes) | ✓ |
| Rapports personnalisés | ✓ | ✓ |
| Journal d'audit | ✓ | |

## 2. Sociétés et organisation

**Sociétés** : raison sociale, pays, devise, fuseau, identifiants (CNSS, ICE…), **établissements** et **centres de coûts** ; ouverture, fermeture et réouverture **datées**.

**Organisation** :
1. Choisissez la société et la **date de consultation** (passée, présente ou future).
2. L'**organigramme** est interactif (zoom, déplacement, sélection) ; l'**arborescence** est accessible au clavier. Chaque unité affiche ses personnes.
3. Créer une unité, la renommer, la rattacher ailleurs, la fermer : chaque changement prend une **date d'effet** ; l'historique est conservé.
4. Un rattachement qui créerait une boucle, même plus tard dans le temps, est refusé.

## 3. Collaborateurs

### 3.1 La liste

**Collaborateurs** : recherche, filtres, et en tête **« Échéances des N prochains jours »** : fins de CDD, fins de période d'essai, documents arrivant à expiration (titre de séjour, visite médicale…).

### 3.2 Embaucher

**« Embaucher »** (**« Nouvelle embauche »**) : identité, société, date d'entrée, unité, établissement, manager, emploi, temps de travail. La personne, son emploi (le **matricule est attribué automatiquement**) et sa première affectation sont créés en une fois.

### 3.3 La fiche collaborateur

| Carte | Contenu et actions |
|---|---|
| Identité | Nom, naissance, nationalité, coordonnées ; **« Changement d'identité daté »**. |
| Emploi et affectation | Unité, établissement, manager, centre de coûts, intitulé de poste, temps de travail ; **« Changement d'affectation daté »**. |
| **Contrats** | **« Nouveau contrat »**, **avenant**, **renouvellement**, annulation ; les avenants sont conservés à vie. |
| **Mouvements** | **« Demande de mouvement »** (mutation, promotion, changement de manager) à une date : appliqué à l'approbation si le circuit « Mouvement de collaborateur » est actif. |
| **Départ** | **« Départ du collaborateur »** : motif, dernier jour, tâches de départ ; à la date de sortie, l'emploi se termine et **l'accès est retiré automatiquement** ; annulable tant qu'il n'a pas pris effet. |
| **Pièces d'identité** | Numéros **chiffrés**, affichés masqués ; l'affichage complet demande une confirmation d'identité et est journalisé. |
| **Documents** | PDF, JPEG, PNG contrôlés par l'antivirus, avec un niveau de confidentialité (C1, C2, C3) et une date d'expiration facultative ; téléchargement C3 après confirmation d'identité. **Photo** de profil. |
| Informations complémentaires | Champs personnalisés de votre organisation. |
| **Compte utilisateur** | Rattacher le dossier à un compte : le collaborateur obtient son libre-service. |
| Congés | Soldes, historique, demandes. |
| Éléments de paie | Pour les profils paie : voir [Paie](05-paie.md). |
| Compétences | Niveaux et leurs origines (auto-déclarée, évaluée, acquise en formation). |
| Vue 360° | Depuis la fiche : parcours, compétences, évaluations, formations, mobilité, feedbacks ([§ 9](#9-carrière-et-talents)). |

### 3.4 Référentiels du personnel

**Collaborateurs → Référentiels du personnel** (Direction RH) : **types de contrat** (durée déterminée ou non, période d'essai) et **motifs de départ** proposés dans les dossiers.

## 4. Imports de masse

Menu **Imports** :

| Famille | Imports disponibles |
|---|---|
| Ressources humaines | Collaborateurs (embauches) ; **Dossier complet du collaborateur** (création ou mise à jour par matricule : identité, emploi, contrat, paie, éléments fixes, coordonnées bancaires, pièce d'identité, champs personnalisés) ; Changements d'affectation datés ; Structure (unités) ; Intitulés de poste ; Types de contrat ; Motifs de départ ; Types de document ; Soldes de congés (reprise) |
| Formation et compétences | voir [Formation](06-formation.md#7-imports) |

Parcours d'un import :
1. **Télécharger le modèle** (il contient vos propres colonnes : éléments fixes, champs personnalisés).
2. **Déposer** le fichier CSV ou Excel (5 000 lignes au plus) : un fichier mal formé est refusé en bloc, avec les colonnes en cause.
3. **Simulation** : chaque ligne passe par les vraies règles ; rien n'est enregistré. Vous êtes prévenu à la fin.
4. **Exécuter** les lignes valides : enregistrées avec **vos droits**, comme une saisie à l'écran.
5. **Suivi** : anomalies ligne par ligne, rapport téléchargeable, relance des lignes corrigées, annulation.

> Les coordonnées bancaires importées arrivent **en attente de validation** par une autre personne ([Paie § 3](05-paie.md#3-dossier-de-paie-dun-collaborateur)).

## 5. Congés et absences

**Congés → onglet « Équipe »** :
- **Calendrier d'équipe** du mois (le type d'absence n'est visible que des gestionnaires).
- **Saisie RH** d'une absence pour un collaborateur (validée aussitôt ; jamais pour soi) ; annulation d'une absence.
- Arrêts maladie : le **justificatif** (C3) est déposé par le collaborateur ou par vous ; le manager voit seulement qu'il est fourni.

**Congés → Paramétrage des congés** (Direction RH) :

| Rubrique | Contenu |
|---|---|
| Types de congé | Caractéristiques du type (payé ou non, **justificatif** exigé…) ; **Acquisition et report** : acquisition mensuelle (prorata) ou annuelle au 1er janvier, bonus d'ancienneté par paliers, report plafonné, expiration du report (ex. fin mars). Un type mal paramétré est signalé. |
| Horaires de travail | Jours travaillés de la semaine. |
| Jours fériés | Calendriers par pays ou par établissement. |
| Établissements | Horaire et calendrier de chaque établissement. |
| Calcul des droits | Exécuté automatiquement chaque heure ; bouton pour le lancer à la demande. Un mois n'est jamais crédité deux fois. |

La durée d'une absence est **calculée par le serveur** (horaire, jours fériés) et deux absences ne peuvent jamais se chevaucher.

## 6. Attestations

Menu **Attestations** :

| Onglet | Actions |
|---|---|
| **Délivrer** | Choisir un collaborateur et un modèle → PDF avec code de vérification. |
| **Demandes** | Traiter les demandes des collaborateurs (délivrer ou refuser avec motif). |
| **Registre** | Tous les documents délivrés (date, modèle, bénéficiaire, code). |
| **Modèles** (Direction RH) | Modèles standard prêts : attestation de travail, de salaire, domiciliation de salaire, certificat de travail, revenus annuels ; texte, variables du dossier, signataire, mode (libre-service ou sur demande). |

Un document citant une donnée confidentielle (salaire, compte, revenus, CIN) n'est délivré qu'avec la lecture restreinte du dossier ; si la donnée manque, il est refusé plutôt que faux. Le destinataire vérifie l'authenticité sur la [page publique](11-pages-publiques.md#2-vérifier-une-attestation).

## 7. Temps et présences

Menu **Temps et présences** :

| Onglet | Actions |
|---|---|
| **Planning** | Attribuer un horaire à date ; grille de la semaine (un clic ajuste un jour : poste type, plage, repos) ; congés validés affichés. |
| **Présences et anomalies** | Anomalies recalculées après chaque changement et chaque nuit : absence non justifiée, retard, départ anticipé, pointage manquant, travail hors planning, feuille non validée. Saisir ou annuler un pointage avec motif ; justifier ou accepter une anomalie. |
| **Feuilles de temps** | Valider ou refuser (motif) les feuilles déclaratives. |
| **Heures supplémentaires** | *À valider*, *Demandes*, *Historique*, *Compteurs* : retenir les heures, choisir **paiement** ou **repos compensateur**, contingent annuel, export CSV. |
| **Connecteurs** (Direction RH) | Pointeuses : envoi par API signé, fichier déposé (avec simulation), interrogation planifiée d'une API ; personnes reconnues par badge ou matricule ; journal de chaque réception. |
| **Paramètres** (Direction RH) | Modèles d'horaires, mode de saisie (pointage ou feuille de temps), pointage depuis l'application (et réseaux autorisés), seuil hebdomadaire et majorations des heures supplémentaires, contrôles de durée et de repos. |

## 8. Évaluation et performance

Menu **Évaluation** :

1. **Grilles** (Direction RH) : assistant en trois étapes (informations, sections et questions par glisser-déposer, aperçu) ; sections : objectifs de l'année, objectifs suivants, compétences, questions, plan de développement, appréciation globale. **Dupliquer** une grille en un clic ; une grille ayant servi est figée.
2. **Campagnes** (Direction RH) : type, sociétés, date d'embauche limite, échéance, **processus « objectifs fixés par le collaborateur »** (coché par défaut, avec la **date d'ouverture de l'auto-évaluation**), étapes (auto-évaluation, revue RH, signature), grille par défaut et règles « population → grille » ; **prévisualiser** (personnes, grille de chacun, évaluateurs manquants) puis **lancer** : une évaluation par personne, évaluateur = manager N+1.
3. **Suivi** : avancement par étape ; ouvrir une évaluation.
4. **Revue RH** : valider ou renvoyer au manager.
5. **Clôture de campagne** : les évaluations non terminées sont annulées.

**Processus d'évaluation** (campagne avec « objectifs fixés par le collaborateur ») :

| Étape | Qui | Ce qui se passe |
|---|---|---|
| 1. Objectifs à saisir | Collaborateur | Il saisit ses objectifs de l'année et leur pondération (100 % au plus), puis les soumet. |
| 2. Objectifs à valider | Manager (ou RH) | Il ajuste, puis **valide** (total exactement 100 %) ou **renvoie** avec un commentaire (retour à l'étape 1). Collaborateur sans compte : le manager saisit et valide lui-même. |
| Objectifs validés | — | Attente de la date d'ouverture choisie dans la campagne ; à cette date, l'auto-évaluation s'ouvre seule et chacun est prévenu. |
| 3. Auto-évaluation | Collaborateur | Pour chaque objectif : ses **réalisations** et son **taux de réalisation**, tous deux obligatoires. |
| 4. Évaluation du manager | Manager | Il **planifie l'entretien d'évaluation** (le collaborateur est prévenu), le mène, note le taux retenu par objectif (il peut encore ajuster les objectifs, total 100 %), et remplit le **compte rendu** : date, modalité, durée, synthèse (obligatoires : date, modalité, synthèse), points forts, axes de progrès, souhaits du collaborateur. |

Puis revue RH et signatures selon la campagne ; le collaborateur lit le compte rendu à la signature. Sans ce processus (case décochée), le collaborateur saisit ses objectifs pendant son auto-évaluation et le manager les ajuste pendant la sienne. Les objectifs de l'année suivante et le plan de développement restent fixés par le manager.

À la fin d'une évaluation, une action de développement « formation » devient une **demande de formation** soumise au circuit.

## 9. Carrière et talents

Menu **Carrière et talents** :

| Onglet | Actions |
|---|---|
| **Revues des talents** (Direction RH) | Préparer (sociétés, unité, comité, échéance) → lancer (le manager N+1 propose ; la performance vient de la dernière évaluation) → calibrer en comité → clôturer. **Matrice 9 cases** (performance × potentiel) : un clic sur une case filtre la liste. |
| **Postes clés** (Direction RH) | Poste nominatif, titulaire, motif ; plan de succession (successeurs, maturité, rang) ; **carte des risques**. |
| **Viviers** (Direction RH) | Membres datés ; suggestions des hauts potentiels de la dernière revue. |
| **Mobilité** | Souhaits des collaborateurs ; avis RH. |
| **Feedback 360°** | Lancer avec des répondants nommés ; résultats regroupés et **anonymisés** sous le seuil (3 par défaut), restitués à la clôture. |
| **Paramètres** | Critères de potentiel, seuil d'anonymat. |

**Vue 360°** d'un collaborateur : parcours, compétences, évaluations, formations, mobilité, feedbacks. Les données confidentielles (matrice, risque de départ, successions, viviers) ne sont jamais montrées à la personne elle-même.

## 10. Tableau de bord RH

Menu **Tableau de bord RH** :

- **Vue d'ensemble** : une tuile par module avec ses trois indicateurs clés ; un clic ouvre l'onglet.
- **Un onglet par module** : *Effectifs et mouvements*, *Absences*, *Paie*, *Temps et présences*, *Formation*, *Recrutement*, *Entretiens*, *Talents* — 57 indicateurs et 36 analyses (pyramide des âges, turnover, départs par motif, entonnoir de recrutement, matrice 9 cases…).
- **Période** (mois en cours… année dernière, ou de mois à mois) et **comparaison** (N-1 ou période précédente).
- **Filtres** : société, pays, établissement, unité, emploi, type de contrat, genre, tranche d'âge, ancienneté ; **vues enregistrées**.
- **Détail au clic** : chaque chiffre ouvre la liste des dossiers comptés.
- **Comparatif** entre entités ou populations ; **exports** Excel et PDF.
- **Objectifs et alertes** (Direction RH) : plafond ou plancher, seuils de vigilance et d'alerte, notification mensuelle.

Un indicateur n'est calculé que sur les dossiers que vous pouvez consulter ; le genre et l'âge exigent la lecture des données sensibles.

## 11. Rapports personnalisés

Menu **Rapports** :
- **Mes rapports** et **Bibliothèque de modèles** (14 modèles : liste du personnel, fins de contrat à 60 jours, anniversaires, absences du mois, soldes de congés, masse salariale…) : un clic crée une copie modifiable.
- **Concepteur** avec aperçu immédiat : source (collaborateurs, absences, soldes, heures supplémentaires, paie, formations, entretiens, talents, candidatures), présentation (**Liste**, **Synthèse** avec regroupements et graphique, **Tableau croisé**), filtres (dont « dans les N prochains jours »).
- **Partager** avec des rôles (chacun voit le rapport avec ses propres droits), **envoi programmé** (un lien, jamais de données par e-mail), **export Excel**.
