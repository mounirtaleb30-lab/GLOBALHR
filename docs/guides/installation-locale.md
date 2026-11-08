# Guide d'installation locale

> Public : développeurs et intégrateurs qui installent GLOBAL HR PLATFORM sur un poste ou un serveur local.
> Durée : ~10 minutes sur un poste disposant des prérequis.

---

## 1. Prérequis

| Outil | Version | Vérification |
|---|---|---|
| Node.js | 24 LTS recommandé (≥ 24) | `node -v` |
| pnpm | 12.16.1 | `pnpm -v` — installation : `npm install -g pnpm@12.16.1 --allow-scripts=pnpm` |
| PostgreSQL | 18 (16+ compatible) installé localement, **ou** Docker (profil `db`) | `psql --version` |
| Extensions PostgreSQL | `citext`, `pgcrypto`, `btree_gist`, `pg_trgm`, `unaccent` (fournies avec PostgreSQL) | — |
| Git | toute version récente | `git --version` |
| Docker Desktop | *optionnel* (exécution conteneurisée) | `docker version` |

> Sous Windows, `psql` est détecté automatiquement dans `C:\Program Files\PostgreSQL\<version>\bin`.

## 2. Installation pas à pas

### 2.1 Dépendances

```powershell
pnpm install
```

pnpm n'exécute que les scripts d'installation explicitement autorisés (`allowBuilds` dans `pnpm-workspace.yaml` : Prisma, esbuild, SWC, watcher). Le script de télémétrie `@scarf/scarf` est refusé.

### 2.2 Base de données : rôles, bases et fichier `.env`

Le script crée **quatre rôles** et **trois bases**, puis génère `.env` avec des mots de passe aléatoires. Le mot de passe du superutilisateur PostgreSQL n'est **jamais écrit sur disque** : il est lu dans `PGPASSWORD`.

**Windows (PowerShell)**

```powershell
$env:PGPASSWORD = '<mot de passe du superutilisateur postgres>'
.\infra\scripts\db-setup.ps1
Remove-Item Env:PGPASSWORD
```

**Linux / macOS**

```bash
PGPASSWORD='<mot de passe postgres>' ./infra/scripts/db-setup.sh
```

| Rôle créé | Usage | Particularités |
|---|---|---|
| `ghr_owner` | Migrations, seeds | Propriétaire des objets, **soumis à la RLS** (FORCE) |
| `ghr_app` | API | DML uniquement, soumis à la RLS |
| `ghr_worker` | Worker | Comme `ghr_app` + relais de la table `outbox_events` |
| `ghr_backup` | Sauvegardes | Lecture seule, `BYPASSRLS` |

| Base | Usage |
|---|---|
| `ghr_dev` | Développement |
| `ghr_test` | Tests automatisés (réinitialisée par les tests d'intégration) |
| `ghr_shadow` | Base temporaire de `prisma migrate dev` |

Le script est **idempotent** : relancé, il conserve `.env` et n'y ajoute que les variables nouvelles.

### 2.3 Schéma et données de démonstration

```powershell
pnpm db:generate   # client Prisma
pnpm db:migrate    # applique les migrations versionnées (RLS, contraintes, audit…)
pnpm db:seed       # référentiels ISO + 2 tenants de démonstration (« atlas », « beta »)
```

`SEED_DEMO=false pnpm db:seed` n'insère que les référentiels (langues, devises, pays, modules).

Le script `db-setup` génère aussi, s'ils manquent, les **secrets applicatifs** dans `.env` (`infra/scripts/generate-secrets.mjs`) : clé privée Ed25519 de signature des jetons (`AUTH_JWT_PRIVATE_KEY`) et clé AES-256 (`PLATFORM_ENCRYPTION_KEY`). Ils ne sont jamais remplacés automatiquement : changer `PLATFORM_ENCRYPTION_KEY` rend illisibles les secrets MFA déjà enregistrés.

**Rotation de la clé de signature des jetons** (recommandée périodiquement, et immédiatement en cas de suspicion de fuite) — aucune session n'est fermée :

```powershell
node infra/scripts/rotate-jwt-key.mjs          # nouvelle clé ; l'ancienne reste acceptée en vérification
# redémarrer l'API (toutes ses instances), puis après 10 minutes (durée de vie d'un jeton d'accès) :
node infra/scripts/rotate-jwt-key.mjs --prune  # retire les anciennes clés ; redémarrer l'API
```

**Journal d'audit scellé** : le worker scelle le journal de chaque tenant toutes les 5 minutes (`WORKER_AUDIT_SEAL_INTERVAL_MS`) ; l'intégrité se vérifie depuis la page *Journal d'audit* de l'application client. Les horloges des serveurs (API, worker, PostgreSQL) doivent être **synchronisées (NTP)** : un serveur applicatif en retard de plus de 5 minutes produirait de fausses alertes d'intégrité.

### 2.4 Compte SuperAdmin

Les comptes de l'éditeur se créent en ligne de commande (accès au serveur requis) :

```powershell
pnpm --filter @ghr/api build
pnpm --filter @ghr/api platform:user -- create --email admin@editeur.ma --name "Nom Prénom"
# Rôle lecture seule : ajouter --role SUPPORT
```

Le mot de passe temporaire n'est affiché **qu'une fois**. À la première connexion (http://localhost:3000/fr/platform), l'enrôlement de la double authentification (application TOTP) et le remplacement du mot de passe (≥ 14 caractères) sont obligatoires ; conservez les 10 codes de secours.

| Situation | Commande |
|---|---|
| Mot de passe oublié / compte verrouillé | `platform:user -- reset-password --email …` |
| Téléphone **et** codes de secours perdus | `platform:user -- reset-mfa --email …` |

Chaque commande est tracée dans le journal d'administration et révoque les sessions du compte.

**Premier utilisateur d'un client** : depuis la console SuperAdmin, provisionnez un tenant (ou, sur le tenant de démonstration `atlas`, onglet *Administrateurs* → *Inviter*). Le lien d'activation affiché une seule fois (pas encore d'envoi par e-mail) ouvre `/fr/activation` ; l'utilisateur choisit son mot de passe puis se connecte sur http://localhost:3000/fr/login avec l'identifiant de l'espace (ex. `atlas`). L'administrateur client étant un rôle privilégié, l'enrôlement de la double authentification lui est demandé à la première connexion.

**Utilisateur client ayant oublié son mot de passe** : un administrateur du client ouvre sa fiche (*Utilisateurs*) → *Lien de réinitialisation du mot de passe* ; le lien (24 h, usage unique, affiché une fois) ouvre `/fr/reset-password`. Les sessions de l'utilisateur sont fermées ; la double authentification reste demandée.

### 2.5 Démarrage

```powershell
pnpm dev
```

| URL | Contenu |
|---|---|
| http://localhost:3000 | Application web (redirige vers `/fr`, `/en` ou `/ar`) |
| http://localhost:3000/fr/login | Connexion des utilisateurs clients (application `/fr/app`) |
| http://localhost:3000/fr/platform | Console SuperAdmin (éditeur) |
| http://localhost:3000/api/health/ready | API relayée par le web (même origine) |
| http://localhost:4000/api/docs | Documentation Swagger (si `SWAGGER_ENABLED=true`) |
| http://localhost:4000/api/docs/openapi.json | Spécification OpenAPI |

`pnpm dev` compile les packages partagés puis lance en parallèle l'API (port 4000), le worker et le web (port 3000), avec rechargement à chaud.

## 3. Commandes usuelles

| Commande | Effet |
|---|---|
| `pnpm build` | Compile tout le monorepo |
| `pnpm lint` / `pnpm typecheck` / `pnpm format:check` | Qualité de code |
| `pnpm depcruise` | Vérifie les règles d'architecture (dépendances interdites, cycles) |
| `pnpm test` | Tests unitaires |
| `pnpm test:integration` | Tests d'intégration sur `ghr_test` (isolation multi-tenant, RLS, API, worker) |
| `pnpm test:e2e` | Tests de bout en bout Playwright (Chromium) : API et web démarrés automatiquement sur les ports 4400 / 3400, base `ghr_test`. Première fois : `pnpm --filter @ghr/e2e exec playwright install chromium` |
| `pnpm db:migrate:dev` | Crée une nouvelle migration (développeurs, cf. guide développeur) |
| `pnpm --filter @ghr/api openapi:export` | Régénère `docs/api/openapi.json` (après `pnpm build`) |

## 4. Variables d'environnement

Toutes les variables sont **validées au démarrage** : une valeur invalide empêche le lancement et le message liste les variables en cause (sans afficher leurs valeurs). Référence complète : [`.env.example`](../../.env.example).

| Variable | Utilisée par | Défaut | Rôle |
|---|---|---|---|
| `DATABASE_URL` | API | — | Connexion `ghr_app` |
| `PLATFORM_DATABASE_URL` | API (espace SuperAdmin) | — | Connexion `ghr_platform` |
| `AUTH_JWT_PRIVATE_KEY`, `PLATFORM_ENCRYPTION_KEY` | API | générés | Signature des jetons, chiffrement des secrets |
| `AUTH_ACCESS_TOKEN_TTL_SECONDS`, `AUTH_PLATFORM_SESSION_TTL_HOURS`, `AUTH_PLATFORM_IDLE_MINUTES` | API | `600`, `8`, `30` | Durées de vie des sessions |
| `AUTH_COOKIE_SECURE` | API | `true` | Cookies `Secure` (acceptés par les navigateurs sur `http://localhost`) |
| `AUTH_RATE_LIMIT_MAX` | API | `10` | Requêtes / minute / IP sur les routes d'authentification |
| `WORKER_DATABASE_URL` | Worker | — | Connexion `ghr_worker` |
| `DATABASE_MIGRATION_URL` / `DATABASE_SHADOW_URL` | Prisma CLI, seeds | — | Connexion `ghr_owner` |
| `TEST_DATABASE_URL`, `TEST_DATABASE_MIGRATION_URL`, `TEST_WORKER_DATABASE_URL` | Tests | — | Base `ghr_test` |
| `BACKUP_DATABASE_URL`, `BACKUP_DIR`, `BACKUP_RETENTION_DAYS` | Scripts de sauvegarde | `backups`, `14` | Rôle `ghr_backup` |
| `API_PORT`, `API_HOST` | API | `4000`, `0.0.0.0` | Écoute |
| `WEB_ORIGIN` | API | — | Origine du frontend |
| `API_INTERNAL_URL` | Web | `http://localhost:4000` | Cible du relais `/api` |
| `LOG_LEVEL`, `LOG_PRETTY` | API, worker | `info`, `false` | Journalisation JSON |
| `SWAGGER_ENABLED` | API | `false` | Documentation interactive (à désactiver en production) |
| `RATE_LIMIT_TTL_SECONDS`, `RATE_LIMIT_MAX` | API | `60`, `600` | Limitation de débit |
| `BODY_LIMIT` | API | `1mb` | Taille maximale d'un corps JSON |
| `WORKER_OUTBOX_*` | Worker | `2000` ms, lot `100`, `10` tentatives | Relais des événements |
| `REDIS_URL` | API | vide | Optionnel en Phase 2 (signalé « non configuré ») |

## 5. Sauvegarde et restauration

```powershell
# Sauvegarde (rôle ghr_backup) → backups\ghr_dev_AAAAMMJJ_HHMMSS.dump + .sha256, rotation 14 jours
.\infra\scripts\backup.ps1

# Restauration dans une NOUVELLE base (superutilisateur requis)
$env:PGPASSWORD = '<mot de passe postgres>'
.\infra\scripts\restore.ps1 -BackupFile .\backups\ghr_dev_20261105_213132.dump -TargetDatabase ghr_restore
```

- La restauration vérifie l'empreinte SHA-256, refuse d'écraser une base existante (sauf `-Force`), restaure propriétaires et privilèges, puis affiche un contrôle (tenants, sociétés, audit, dernière migration).
- Pour remettre en service la base restaurée, pointez `DATABASE_URL` / `WORKER_DATABASE_URL` / `DATABASE_MIGRATION_URL` vers elle.
- ⚠️ **Les sauvegardes ne sont pas chiffrées** (chiffrement intégré prévu en Phase 8) : conservez-les sur un volume chiffré à accès restreint. Elles contiennent des données personnelles.

Équivalents Linux/macOS : `infra/scripts/backup.sh` et `infra/scripts/restore.sh`.

## 6. Exécution conteneurisée (Docker)

> ⚠️ **Non testé à ce jour** : Docker n'était pas installé sur le poste de développement de la Phase 2. Seule l'étape `pnpm deploy` (paquet autonome de l'API) a été validée hors conteneur.

```powershell
# PostgreSQL installé sur la machine hôte (par défaut)
docker compose -f infra/compose/docker-compose.yml --env-file .env up --build

# PostgreSQL conteneurisé : renseigner POSTGRES_SUPERUSER_PASSWORD et COMPOSE_PG_HOST=postgres dans .env
docker compose -f infra/compose/docker-compose.yml --env-file .env --profile db up --build
```

Point d'entrée : `https://hr.localhost` (certificat local émis par la CA interne de Caddy). Le service `migrate` applique les migrations avant le démarrage de l'API et du worker. Les conteneurs applicatifs tournent en non-root, système de fichiers en lecture seule, sans capacités Linux.

En mode « PostgreSQL de l'hôte », PostgreSQL doit accepter les connexions venant du réseau Docker (`listen_addresses` et `pg_hba.conf`).

## 7. Dépannage

| Symptôme | Cause probable | Solution |
|---|---|---|
| `Invalid configuration: - DATABASE_URL…` au démarrage | `.env` absent ou incomplet | Relancer `db-setup` |
| `/api/health/ready` → `migrations: down` | Migrations non appliquées | `pnpm db:migrate` |
| La page affiche « API injoignable » | API arrêtée ou port 4000 occupé | Vérifier la console `pnpm dev`, `API_PORT` |
| `ERR_PNPM_IGNORED_BUILDS` | Nouvelle dépendance avec script d'installation | `pnpm approve-builds <paquet>` après vérification |
| Caractères accentués illisibles dans un script PowerShell | Fichier enregistré sans BOM (PowerShell 5.1) | Enregistrer les `.ps1` en UTF-8 avec BOM |
| Tests web, `next dev` ou `next build` bloqués à 100 % CPU | Windows Smart App Control bloque un binaire natif récent (journal *CodeIntegrity*) ; un repli WebAssembly tourne en boucle | Ne pas désactiver la protection : figer le paquet sur une version antérieure acceptée (cf. ADR-035, Tailwind 4.2.4) |
| Code de l'application d'authentification refusé | Horloge du PC ou du téléphone décalée de plus de 30 s | Synchroniser l'heure (Paramètres → Heure → Synchroniser) |
| Une requête ne renvoie aucune ligne | Contexte tenant absent : **comportement voulu** de la RLS | Passer par `TenantDatabase.run()` (API) ou `runInTenantContext()` |
