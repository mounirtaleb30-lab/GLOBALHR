# Journal des versions

Chaque version publiée (étiquette `vX.Y.Z`) produit les images `ghr-api`, `ghr-worker`, `ghr-web`, `ghr-migrate` et `ghr-installer`, leur inventaire de composants (SBOM), un rapport de vulnérabilités et les scripts `install.sh` / `install.ps1` (workflow Release, ADR-080, ADR-081).

## Non publié

- Incrément 6.30 — Charte « sobre et professionnelle » : couleur du client en accent, bleu #1D4ED8 par défaut, plus d'animations permanentes ni de dégradés violet-rose, zones tactiles de 44 px et champs en 16 px sur mobile, textes d'au moins 12 px, barre de filtres du tableau de bord opaque (ADR-090)
- Nettoyage : édition Cloudflare retirée (payante), dossiers d'assistants IA sortis du dépôt, documentation périmée retirée, rapport d'audit archivé dans docs/, exports et dépendances inutilisés supprimés
- Correction : page blanche sur les navigateurs qui refusent la mémoire locale (ex. Samsung Internet en confidentialité stricte, navigation privée) à l'écran de connexion
- Démonstration pour les prospects sans hébergement : `pnpm demo` (base `ghr_demo`, build de production, tunnel ngrok gratuit, ADR-089)

## 0.2.1 — 2026-12-12

- Hébergements de démonstration (Vercel, Railway, Aiven, Upstash) retirés ; le code reste sur GitHub (ADR-088)
- Édition de test sur Cloudflare : un conteneur (site, API, traitements, Redis), base Neon, déploiement par GitHub Actions, commande `pnpm test-env` (ADR-088)
- CI : typage du test des contrats et dossiers d'agents (.agents, .claude, .aider-desk, .crush, .goose, .windsurf) exclus du contrôle de formatage
- Publication : action d'analyse Trivy fixée par empreinte (v0.36.0) ; l'étiquette 0.33.1 n'existait plus et bloquait toute la publication de la 0.2.0
- Sécurité des dépendances : cross-spawn 7.1.2 et unzipper 0.12.5 (via exceljs), failles publiées fin novembre 2026
- Tests : scénarios de congés et de tableau de bord indépendants du jour d'exécution (fin d'année, ancienneté d'un an)

Détail, tests et décisions : docs/15-rapport-phase-6.md, docs/adr/README.md.

## 0.2.0 — 2026-11-28

- Incrément 6.1 — Organisation à date (T5-01, T5-02 pour les structures)
- Incrément 6.2 — Dossier collaborateur (T5-03, T5-04, T3-07, T3-09)
- Incrément 6.3 — Contrats, mouvements, départs, délégations (T5-06, T5-07, T5-08, T3-11)
- Incrément 6.4 — Documents RH et photo (T5-09)
- Incrément 6.5 — Imports de masse (T5-05, EXF-10)
- Incrément 6.6 — Congés et absences, socle (T5-10)
- Incrément 6.7 — Congés et absences, suite (T5-10)
- Incrément 6.8 — Refonte visuelle et identité des clients (transverse)
- Incrément 6.9 — Paie, socle (T5-15 / T5-17)
- Incrément 6.10 — Paie réelle : périodes, calcul par lots, clôture (T5-15)
- Incrément 6.11 — Bulletins de paie PDF paramétrables, libre-service du collaborateur (T5-16)
- Incrément 6.12 — Coordonnées bancaires et moteur d'exports de paie (virements, comptabilité, déclarations)
- Incrément 6.13 — Notifications dans l'application et par e-mail (textes paramétrables, préférences, relances)
- Incrément 6.14 — Formation et compétences (catalogue, demandes, sessions, évaluations, plan et budget)
- Incrément 6.15 — Entretiens et performance (campagnes, grilles par population, objectifs, plan de développement)
- Incrément 6.16 — Carrière et talents (revues par comité, matrice 9 cases, postes clés et successions, viviers, mobilité, feedback 360°, vue 360°)
- Incrément 6.17 — Temps et présences (planning, pointages, connecteurs de pointeuses, anomalies)
- Incrément 6.18 — Recrutement (demandes, offres et page carrière, candidats, entretiens, propositions, embauche)
- Incrément 6.19 — Heures supplémentaires (détection, autorisation, validation, paie ou repos, contingent)
- Incrément 6.20 — Paie : rappels et corrections (rappels différentiels, bulletins rectificatifs, annulations, réouverture)
- Incrément 6.21 — Déclarations sociales et fiscales, attestations RH
- Incrément 6.22 — Tableau de bord RH : vision globale, comparatifs et filtres
- Incrément 6.23 — Rapports personnalisés
- Incrément 6.24 — Mise à niveau : éléments fixes, import complet, grille d'entretien, imports de formation
- Incrément 6.25 — Industrialisation
- Incrément 6.26 — Assistant d'installation et d'exploitation
- Incrément 6.27 — Serveur d'envoi propre à chaque client
- Incrément 6.28 — « Évaluation » et objectifs saisis par le collaborateur
- Incrément 6.29 — Processus d'évaluation en quatre étapes et entretien d'évaluation

### Ajouts

- Démo en ligne sur sa propre base `ghr_demo` (ADR-087), avec données fictives ; script `pnpm demo:db` (création, migrations, données de démonstration, compte SuperAdmin).
- Processus d'évaluation en quatre étapes (ADR-086) : le collaborateur saisit ses objectifs pondérés, le manager les valide ou les renvoie, l'auto-évaluation s'ouvre à la date choisie dans la campagne (réalisations et taux par objectif), puis le manager mène l'entretien d'évaluation (planification notifiée, compte rendu : date, modalité, durée, synthèse, points forts, axes de progrès, souhaits) et rend son évaluation. Option de campagne cochée par défaut ; campagnes existantes inchangées. Migration `20261129090000_evaluation_process`.
- Évaluation (ex-« Entretiens », ADR-085) : le collaborateur saisit lui-même ses objectifs de l'année, avec leur pondération, pendant son auto-évaluation ; le total ne peut jamais dépasser 100 % (l'écran affiche ce qui reste à répartir) et doit faire 100 % à l'envoi du manager. La partie « Entretiens » s'appelle désormais « Évaluation » partout à l'écran, dans les e-mails et les exports (français, anglais, arabe).
- Serveur d'envoi propre à chaque client (ADR-084) : l'administrateur du client règle son serveur SMTP (Notifications → Serveur d'envoi), envoie un e-mail de test, puis l'active ; ses e-mails partent alors par ce serveur, avec son adresse. Mot de passe chiffré par la clé du client, connexion chiffrée obligatoire, réseau interne refusé par défaut. Le SuperAdmin en voit l'état (onglet Messagerie de la fiche client). Migration `20261127090000_tenant_mail_servers`.
- Assistant d'installation et d'exploitation web (`apps/installer`, ADR-081) pour trois cibles : serveur Linux, poste Windows et poste de développeur. Il est disponible en français, en anglais et en arabe.
- Opérations couvertes : installation, mise à jour avec retour arrière automatique, sauvegarde et restauration, paramètres, comptes SuperAdmin, diagnostic, kit de récupération et désinstallation.
- Sauvegardes : modes ponctuels `--once`, `--list` et `--restore` dans `backup-loop.sh`.
- PostgreSQL du poste de développeur dans Docker : `pnpm dev:deps --db` (port 5433).

### Corrections

- Sonde de santé : une base migrée avant le déploiement du code (en avance) n'est plus signalée « Unavailable » ; elle reste servie, avec la mention « N ahead of this version ».
- Pile de référence : les sauvegardes attendent la fin des migrations, pour éviter une première sauvegarde vide et une fausse alerte de restauration.

Détail, tests et décisions : docs/15-rapport-phase-6.md, docs/adr/README.md.
