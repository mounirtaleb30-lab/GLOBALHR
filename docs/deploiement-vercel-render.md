# Déploiement : site sur Vercel, API et worker sur Render, base Aiven

| Élément | Hébergement | Adresse |
|---|---|---|
| Site web (Next.js) | Vercel | https://globalhr-wheat.vercel.app |
| API (NestJS) | Render, service `ghr-api` | https://ghr-api.onrender.com (à confirmer à la création) |
| Worker (traitements de fond) | Render, service `ghr-worker` | — |
| Base de données | Aiven, base `ghr_dev` | Comptes restreints `ghr_app`, `ghr_platform`, `ghr_worker` |

Le navigateur ne parle qu'au site Vercel. Celui-ci relaie `/api/*` vers l'API Render : même origine, cookies et protection CSRF inchangés.

## Règles de sécurité

- **Jamais le compte `avnadmin`** ni la base `defaultdb` pour l'application. Un administrateur PostgreSQL ignore l'isolation entre clients (RLS). Le script de préparation refuse d'ailleurs tout compte administrateur.
- **Le fichier `.env` ne s'importe nulle part.** Il sert au poste de développement.
- Les secrets se saisissent dans Render, jamais dans Git. `.env.render` et `.env.vercel` ne sont pas versionnés.
- Connexion à la base en `verify-full` : chiffrée, et serveur Aiven authentifié par son certificat d'autorité.

## 1. Préparer les secrets (sur le poste)

```bash
node infra/scripts/render-env.mjs
```

Le script écrit `.env.render` à partir de votre `.env`, sans rien afficher. Il produit :
- les URL des trois comptes restreints vers `ghr_dev` ;
- le certificat Aiven encodé en base64 ;
- les clés JWT et de chiffrement, les mêmes que sur le poste, pour que les données chiffrées restent lisibles.

## 2. Créer l'API et le worker sur Render

1. Render → **New** → **Blueprint** → choisissez le dépôt GitHub `GLOBALHR`. Render lit `render.yaml`.
2. Render demande les valeurs secrètes : copiez-les depuis `.env.render`.
   - `ghr-api` : `DATABASE_CA_CERT_BASE64`, `DATABASE_URL`, `PLATFORM_DATABASE_URL`, `AUTH_JWT_PRIVATE_KEY`, `PLATFORM_ENCRYPTION_KEY` ;
   - `ghr-worker` : `DATABASE_CA_CERT_BASE64`, `WORKER_DATABASE_URL`.
3. Créez les services, puis attendez la fin du premier déploiement.
4. Vérifiez : `https://ghr-api.onrender.com/api/health/ready` doit répondre, avec `database: up` et `migrations: up`.

**Offres.** L'API est en offre gratuite : elle s'endort après 15 minutes sans visite et le premier appel la réveille en une minute environ. Pour un usage réel, passez-la en offre « Starter ». Le worker n'existe qu'en offre payante. Sans lui, les tâches suivantes ne tournent pas :
- les messages internes (outbox) ;
- le scellement du journal d'audit ;
- la mise à jour de l'organigramme ;
- les départs ;
- les acquisitions de congés.

## 3. Configurer le site sur Vercel

1. **Settings → Build and Deployment → Root Directory = `apps/web`**. Laissez activée l'option « Include files outside the root directory ».
   - Les commandes d'installation et de build sont dans `apps/web/vercel.json`.
2. **Settings → Environment Variables** :
   - supprimez toutes les variables importées depuis `.env` ;
   - importez `.env.vercel` : `ENABLE_EXPERIMENTAL_COREPACK=1` et `API_INTERNAL_URL=https://ghr-api.onrender.com`.
3. Redéployez. `API_INTERNAL_URL` est lu pendant le build : il faut redéployer après chaque changement.

## 4. Évolutions de la base

Les migrations s'appliquent depuis le poste, comme aujourd'hui (`pnpm db:sync`, ou automatiquement par `pnpm dev`). La base est partagée : le poste et Render voient les mêmes données.

## Limites connues

| Limite | Effet | Solution |
|---|---|---|
| Pas de stockage S3 ni d'antivirus | Dépôts de documents, de CV et de logos refusés ; le reste fonctionne | Ajouter un stockage S3 (MinIO, Cloudflare R2…) et un service ClamAV, puis renseigner `STORAGE_S3_*` et `CLAMAV_HOST` |
| E-mails | Aucun envoi tant que `MAIL_*` n'est pas configuré (liens d'activation affichés à l'administrateur) | Renseigner un serveur SMTP (`docs/synthese-6.18-actions-et-tests.md` § 6) |
| Limite de débit des connexions | L'API voit l'adresse du relais Vercel : la limite des tentatives de connexion est partagée entre visiteurs passant par le même relais | Acceptable en test ; à revoir avant une mise en production réelle |
| Base de développement partagée | Le poste (`pnpm dev`) et Render utilisent `ghr_dev` | Créer une base `ghr_prod` dédiée avant une ouverture aux utilisateurs |
