# Procédures d'exploitation (runbooks)

> ADR-080. Chaque alerte de Prometheus renvoie à une section de ce document. Pile de référence :
> `infra/compose/docker-compose.yml`. Les commandes sont données pour cette pile ; en
> production, les mêmes actions passent par l'outil de l'hébergeur.

## Sommaire

- [Démarrer, arrêter, mettre à jour la pile](#demarrer-arreter-mettre-a-jour)
- [Où regarder](#ou-regarder)
- Alertes :
  - disponibilité : [API](#api-indisponible), [worker](#worker-indisponible), [base de données](#base-indisponible), [Redis](#redis-indisponible) ;
  - qualité de service : [erreurs serveur](#erreurs-serveur), [latence](#latence-elevee), [connexions à la base](#connexions-saturees) ;
  - sécurité : [échecs de connexion](#echecs-de-connexion), [limites de débit](#limites-de-debit) ;
  - traitements : [file en retard](#file-en-retard), [travaux en échec](#travaux-en-echec) ;
  - sauvegardes : [sauvegarde absente](#sauvegarde-absente), [restauration échouée](#restauration-echouee).
- Procédures :
  - données et clés : [restaurer une sauvegarde](#restaurer-une-sauvegarde), [rotation de la clé maître](#rotation-de-la-cle-maitre), [rotation de la clé JWT](#rotation-de-la-cle-jwt), [coffre de secrets du poste](#coffre-de-secrets-du-poste) ;
  - capacité et livraison : [plusieurs instances de l'API](#plusieurs-instances), [test de charge](#test-de-charge), [publier une version](#publier-une-version) ;
  - assistant d'installation (ADR-081) : [installer et exploiter](#assistant-d-installation), [reprise après perte de la machine](#reprise-apres-perte), [poste de développeur](#poste-de-developpeur).

---

<a id="demarrer-arreter-mettre-a-jour"></a>

## Démarrer, arrêter, mettre à jour

```bash
node infra/scripts/compose-secrets.mjs                       # secrets de la pile (une fois)
docker compose -f infra/compose/docker-compose.yml up -d --build
docker compose -f infra/compose/docker-compose.yml ps        # état et santé des services
docker compose -f infra/compose/docker-compose.yml logs -f api
docker compose -f infra/compose/docker-compose.yml down      # arrêt (les volumes restent)
```

Une mise à jour reconstruit les images ; le service `migrate` applique les migrations et les
référentiels AVANT le démarrage de l'API et du worker. Une migration en échec bloque le
démarrage (l'ancienne version reste servie si elle tourne encore).

<a id="ou-regarder"></a>

## Où regarder

| Outil | Adresse | Usage |
|---|---|---|
| Grafana | http://127.0.0.1:3001 (admin, mot de passe : `infra/secrets/grafana_admin_password`) | Tableaux « GHR — API », « Files de traitement », « Sécurité », « Exploitation » ; journaux (Loki) ; traces (Tempo) |
| Prometheus | http://127.0.0.1:9090 | Métriques brutes, état des cibles (`Status → Targets`), alertes |
| Alertmanager | http://127.0.0.1:9093 | Alertes en cours, mises en silence |
| Mailpit | http://127.0.0.1:8025 | E-mails d'alerte et e-mails de l'application (pile locale) |

D'un journal à sa trace : dans Grafana → Explore → Loki, chaque ligne de l'API porte un
`trace_id` cliquable ; à l'inverse, une trace (Tempo) ouvre ses journaux.

---

<a id="api-indisponible"></a>

## API indisponible

**Signes** : `ApiIndisponible` ; le site répond 502 (Caddy).

1. `docker compose … ps api` : le conteneur redémarre-t-il en boucle ?
2. `docker compose … logs --tail=200 api` : erreur de configuration au démarrage
   (`Invalid configuration: …` cite la variable en cause, jamais sa valeur), base
   inaccessible, migration non appliquée ?
3. Configuration refusée en production (cookies non sécurisés, Swagger activé, REDIS_URL
   absent, antivirus désactivé) : corriger la variable, pas le contrôle.
4. Base indisponible → [Base indisponible](#base-indisponible).
5. Après correction : `docker compose … up -d api` ; vérifier `https://hr.localhost/api/health/ready`.

<a id="worker-indisponible"></a>

## Worker indisponible

Le relais des événements, le scellement du journal d'audit et le retrait des accès des
partants s'arrêtent ; l'application reste utilisable. Lire `logs worker`, corriger, relancer.
Les traitements reprennent là où ils s'étaient arrêtés (files PostgreSQL).

<a id="base-indisponible"></a>

## Base indisponible

1. `docker compose … ps postgres` et `logs postgres` (disque plein, arrêt brutal, mot de
   passe modifié ?).
2. Disque plein : libérer de l'espace (anciens journaux, images Docker inutilisées :
   `docker system df`), jamais les fichiers de `pgdata`.
3. Corruption : restaurer la dernière sauvegarde → [Restaurer](#restaurer-une-sauvegarde).

<a id="redis-indisponible"></a>

## Redis indisponible

Les limites de débit ne sont plus partagées : l'API **laisse passer** les requêtes (elle
reste disponible) et journalise `Rate limit store unavailable`. Relancer `redis`
(`docker compose … up -d redis`). Aucune donnée n'y est stockée durablement.

<a id="erreurs-serveur"></a>

## Erreurs serveur

`TauxErreursServeur` : plus de 5 % de réponses 5xx.

1. Grafana « GHR — API » → « Erreurs récentes » : quel message, quelle route ?
2. Ouvrir la trace d'une requête en erreur (lien `trace_id`) : quelle étape échoue (base,
   stockage, antivirus, Redis) ?
3. Dépendance externe en cause (MinIO, ClamAV, SMTP) : la relancer ; sinon, revenir à la
   version précédente de l'image (`GHR_VERSION=x.y.z docker compose … up -d`).

<a id="latence-elevee"></a>

## Latence élevée

`LatenceElevee` : 95e centile > 1 s pendant 10 min.

1. « Routes les plus lentes » : une route ou toutes ? Toutes : saturation (CPU, base) ;
   une : requête lente (trace → étape SQL la plus longue).
2. Base : « Base de données : durée des requêtes » ; connexions → [Connexions](#connexions-saturees).
3. Charge exceptionnelle (clôture de paie, import massif) : ajouter une instance →
   [Plusieurs instances](#plusieurs-instances).

<a id="connexions-saturees"></a>

## Connexions saturées

Plus de 80 % des connexions PostgreSQL utilisées. Chaque instance de l'API ouvre au plus
`DATABASE_POOL_MAX` connexions (10 par défaut) : instances × 10 + worker + exploitation doit
rester sous `max_connections`. Réduire le pool ou augmenter `max_connections` (redémarrage de
PostgreSQL), et rechercher une transaction longue (`pg_stat_activity`).

<a id="echecs-de-connexion"></a>

## Échecs de connexion

`EchecsDeConnexion` : plus de 30 échecs d'identifiants en 5 minutes.

1. Grafana « GHR — Sécurité » : pic ponctuel (oubli de mot de passe collectif) ou continu ?
2. Journal d'audit des clients (connexions refusées) : mêmes comptes ou mêmes adresses ?
3. Les verrouillages de compte et la limite stricte des routes d'authentification
   (`AUTH_RATE_LIMIT_MAX`) protègent déjà ; en cas d'attaque persistante, bloquer
   l'adresse en amont (pare-feu, WAF) et prévenir les clients concernés.

<a id="limites-de-debit"></a>

## Limites de débit

Beaucoup de réponses `RATE_LIMITED` : client trop actif (intégration mal réglée), robot, ou
limite trop basse. La limite par client (`TENANT_RATE_LIMIT_MAX`) protège les autres
clients ; ne la relever qu'après analyse (« Erreurs renvoyées par code »).

<a id="file-en-retard"></a>

## File en retard

`FileEnRetard` : travaux en attente (imports, paie) depuis 15 minutes.

1. Le traitement est-il activé sur une instance (`IMPORTS_RUNNER_ENABLED`,
   `PAYROLL_RUNNER_ENABLED`) ?
2. Un travail bloqué est repris automatiquement après expiration de son bail (1 minute) ;
   s'il échoue toujours, voir [Travaux en échec](#travaux-en-echec).

<a id="travaux-en-echec"></a>

## Travaux en échec

Import, calcul de paie ou e-mail en échec (`TravauxEnEchec`, label `queue`).

- Imports : le rapport d'anomalies de l'import indique la cause ; « Relancer » après correction.
- Paie : le détail du calcul indique le contrat en erreur ; corriger puis relancer le calcul.
- E-mails : serveur SMTP inaccessible ou refus du destinataire (journal des envois) ; les
  tentatives reprennent automatiquement (5 au plus).

<a id="sauvegarde-absente"></a>

## Sauvegarde absente

Aucune sauvegarde réussie depuis 26 heures.

1. `docker compose … logs --tail=100 backup` : erreur de connexion (rôle `ghr_backup`),
   disque plein, clé de chiffrement absente ?
2. Sauvegarde immédiate : `docker compose … restart backup` (une sauvegarde au démarrage).

<a id="restauration-echouee"></a>

## Restauration échouée

La dernière sauvegarde ne se restaure pas dans la base de test : la considérer comme
inutilisable. Lire les journaux du service `backup` (étape `pg_restore`), corriger, relancer
une sauvegarde ; vérifier qu'une sauvegarde plus ancienne se restaure.

---

<a id="restaurer-une-sauvegarde"></a>

## Restaurer une sauvegarde

Les sauvegardes sont chiffrées (AES-256) avec `infra/secrets/backup_encryption_key`
(**à conserver aussi hors de la machine** : sans elle, les sauvegardes sont illisibles).

```bash
# 1. Arrêter les écritures
docker compose … stop api worker
# 2. Choisir le fichier (volume backups) et vérifier son empreinte
docker compose … exec backup sh -c 'ls -l /backups && cd /backups && sha256sum -c ghr_dev_<date>.dump.enc.sha256'
# 3. Restaurer (remplace le contenu de la base)
docker compose … exec backup sh -c 'openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 \
  -pass file:/run/secrets/backup_encryption_key -in /backups/ghr_dev_<date>.dump.enc \
  | PGPASSWORD="$(cat /run/secrets/postgres_password)" pg_restore -h postgres -U postgres \
    -d ghr_dev --clean --if-exists --exit-on-error'
# 4. Redémarrer
docker compose … up -d api worker
```

Les données chiffrées (C3) restent lisibles tant que la clé maître de l'époque est
disponible (`PLATFORM_ENCRYPTION_KEY` ou `PLATFORM_ENCRYPTION_PREVIOUS_KEYS`).

<a id="rotation-de-la-cle-maitre"></a>

## Rotation de la clé maître

Clé `PLATFORM_ENCRYPTION_KEY` (chiffrement des données sensibles, secrets TOTP, contenus
d'e-mails, secrets des pointeuses).

- **Poste de développement** : `pnpm secrets:rotate-master-key -- --generate` (nouvelle clé
  dans le coffre, l'ancienne gardée en « précédente », puis rechiffrement), redémarrer.
- **Pile / production** :
  1. mettre la nouvelle clé dans `platform_encryption_key` et l'ancienne dans
     `PLATFORM_ENCRYPTION_PREVIOUS_KEYS` ;
  2. redémarrer toutes les instances ;
  3. lancer `node --enable-source-maps dist/cli/rotate-master-key.js` (conteneur API) ;
  4. `… --check` doit indiquer 0 partout ;
  5. retirer alors l'ancienne clé.

Le rechiffrement est reprenable et sans effet sur ce qui est déjà sous la nouvelle clé.

<a id="rotation-de-la-cle-jwt"></a>

## Rotation de la clé JWT

`node infra/scripts/rotate-jwt-key.mjs` (coffre ou .env), redémarrer l'API ; après 10 minutes
(durée des jetons d'accès) : `node infra/scripts/rotate-jwt-key.mjs --prune`. Aucune session
n'est fermée.

<a id="coffre-de-secrets-du-poste"></a>

## Coffre de secrets du poste

Les secrets du poste de développement ne sont plus dans `.env` mais dans
`.secrets/vault.json`, chiffré ; la clé est protégée par Windows (DPAPI, session de
l'utilisateur).

| Commande | Effet |
|---|---|
| `pnpm secrets list` | Noms des secrets |
| `pnpm secrets set NOM` | Enregistre (valeur lue sur l'entrée standard) |
| `pnpm secrets get NOM` | Affiche la valeur |
| `pnpm secrets remove NOM` | Retire le secret |
| `pnpm secrets migrate` | Déplace les secrets restés dans `.env` |

**Sauvegarde du coffre** : il n'est lisible que par votre session Windows sur ce poste.
Conservez une copie de `PLATFORM_ENCRYPTION_KEY` dans un gestionnaire de mots de passe :
sans elle, les données sensibles de la base de développement sont perdues.

Le hook de pré-commit (`pnpm hooks:install`) refuse tout commit contenant un secret.
`pnpm secrets:scan --all` analyse tout le dépôt (également fait par la CI).

<a id="plusieurs-instances"></a>

## Plusieurs instances

`docker compose … up -d --scale api=3` : Caddy répartit les requêtes (résolution DNS
dynamique), Prometheus découvre chaque instance, et les limites de débit restent communes
(Redis). Les traitements de fond (imports, paie, e-mails) se répartissent seuls : chaque
travail est pris sous bail par une seule instance.

<a id="test-de-charge"></a>

## Test de charge

1. Compte de test dédié, dans un client de test : lecture des dossiers, rapports, tableau de
   bord.
2. Relever les limites de débit le temps du test (une seule adresse IP émet tout le trafic) :
   `RATE_LIMIT_MAX=100000 AUTH_RATE_LIMIT_MAX=1000 docker compose … up -d api`.
3. Lancer le test :

   ```bash
   docker run --rm -i --network global-hr-platform_internal \
     -e GHR_BASE_URL=http://api:4000 -e GHR_TENANT=… -e GHR_EMAIL=… -e GHR_PASSWORD=… \
     -e GHR_PROFILE=charge grafana/k6:1.2.0 run - < infra/perf/k6/charge.js
   ```

4. Remettre les limites (`docker compose … up -d api`).

Profils : `charge` (20 utilisateurs), `pointe` (60), `endurance` (30 min). Le test échoue si
un objectif est dépassé. Les objectifs en CI (200 personnes) sont dans
`apps/api/test/performance.integration.test.ts`.

<a id="publier-une-version"></a>

## Publier une version

```bash
pnpm release:version 0.2.0      # numéros de version + CHANGELOG.md (à relire)
git commit -am "Version 0.2.0" && git tag v0.2.0 && git push && git push --tags
```

Le workflow « Release » :

1. construit les quatre images ;
2. produit leur inventaire de composants (SBOM SPDX) ;
3. les analyse (Trivy) : une vulnérabilité critique corrigeable bloque la publication ;
4. les publie sur GitHub Container Registry (`ghcr.io/<propriétaire>/ghr-*:0.2.0`) ;
5. crée la version GitHub (notes, SBOM).

Déploiement : `GHR_VERSION=0.2.0` et images de GHCR à la place de la construction locale.
La version GitHub porte aussi l'image `ghr-installer` et les scripts `install.sh` /
`install.ps1`, où la version et le registre sont déjà inscrits.

<a id="assistant-d-installation"></a>

## Installer et exploiter avec l'assistant

L'assistant (`apps/installer`) génère et pilote la pile Docker : même architecture que
`infra/compose/docker-compose.yml`, mais avec les images publiées, des secrets propres à
l'installation et aucun fichier de l'hôte monté. Son état (configuration, historique,
secrets en droits 600) est dans le volume Docker `ghr_installer_state` ; la pile est le projet
Compose `ghr`.

| Cible | Lancement | Accès |
|---|---|---|
| Serveur Linux | `sh install.sh` (option `--install-docker` si Docker manque) | `https://<serveur>:8443`, certificat éphémère : comparez son empreinte SHA-256 à celle affichée dans le terminal ; ouvrez le port 8443 le temps de l'opération |
| Poste Windows | `powershell -ExecutionPolicy Bypass -File install.ps1` | Le navigateur s'ouvre seul sur `http://127.0.0.1:8443` |
| Poste de développeur | `infra\installer\install.ps1 -Target dev` ou `pnpm installer:dev` | `http://127.0.0.1:8443` |

- **Accès** : code à usage unique affiché dans le terminal. Après 5 essais faux, un nouveau code
  s'affiche ; Entrée dans le terminal en donne un autre (session perdue). Session HttpOnly de
  8 h, fermée après 60 min d'inactivité.
- **Fin** : bouton « Terminer » (ou 60 min d'inactivité sur un serveur). La plateforme continue
  de tourner ; relancer le script pour toute opération.
- **Mise à jour** : onglet Mise à jour. Sauvegarde vérifiée → images de la nouvelle version →
  migrations → contrôle de santé. En cas d'échec, l'assistant remet l'ancienne version et
  restaure la sauvegarde prise juste avant.
- **Sauvegardes** : onglet Sauvegardes (`backup-loop.sh --once | --list | --restore NOM`).
  La restauration arrête l'API, le worker et le web, recharge la base, puis redémarre.
- **Kit de récupération** (onglet État) : clé maître, clé des sauvegardes et mot de passe
  Grafana. À conserver **hors de la machine**, dans un coffre-fort.
- **Diagnostic** : rapport JSON (versions, état, vérifications, historique, journaux des services
  en défaut), sans secret ni donnée de collaborateur.
- **Désinstaller** : conserve par défaut les données, les sauvegardes et les secrets. Sans
  conservation, tout est détruit (saisie de `ghr` obligatoire).
- **Grafana** sur un serveur : `ssh -L 3001:127.0.0.1:3001 <serveur>` puis
  `http://127.0.0.1:3001` (compte `admin`, mot de passe dans le kit de récupération).
- **Poste Windows** : boîte de test `https://mail.hr.localhost`. Pour supprimer l'avertissement
  du navigateur, téléchargez le certificat racine (onglet État), puis
  `certutil -user -addstore Root ghr-local-root.crt`.

Sans l'assistant, les mêmes commandes restent possibles :
`docker compose -p ghr -f <volume ghr_installer_state>/compose.json …`, avec les secrets en
variables `GHR_SECRET_*`. L'assistant les fournit à chaque commande.

<a id="reprise-apres-perte"></a>

## Reprise après perte de la machine

Il faut deux éléments : le **kit de récupération** de l'ancienne installation et un **fichier
de sauvegarde** (`*.dump.enc` et son `.sha256`), copiés hors de la machine.

1. Lancer l'assistant sur la nouvelle machine. À l'étape Configuration, ouvrir « Reprendre une
   installation perdue » et charger le kit : la clé maître et la clé des sauvegardes de
   l'ancienne installation sont reprises, les autres secrets sont générés.
2. Terminer l'installation (base vide, compte SuperAdmin temporaire).
3. Copier la sauvegarde dans le volume des sauvegardes :
   ```bash
   docker cp ghr_dev_<date>.dump.enc ghr-backup-1:/backups/
   docker cp ghr_dev_<date>.dump.enc.sha256 ghr-backup-1:/backups/
   ```
4. Onglet Sauvegardes : restaurer ce fichier. Les comptes, y compris les SuperAdmin, sont ceux de
   la sauvegarde.

<a id="poste-de-developpeur"></a>

## Poste de développeur

L'assistant enchaîne les étapes suivantes. Chacune vérifie d'abord l'existant et ne remplace
jamais une configuration en place.

1. Outils : Git, Node.js 24, pnpm 12 et Docker, installés par winget si besoin.
2. `pnpm install`.
3. `.env` créé depuis `.env.example`, clés générées, secrets rangés dans le coffre.
4. `pnpm dev:deps --configure`, avec `--db` pour un PostgreSQL dans Docker (port 5433 ; rôles
   et bases `ghr_dev`, `ghr_test`, `ghr_shadow` créés à l'initialisation).
5. `pnpm db:sync`.
6. Crochets Git.
7. `pnpm typecheck` et `pnpm secrets:scan`.

Ensuite : `pnpm dev`.
