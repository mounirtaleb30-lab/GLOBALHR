# Déploiement de l'API et du worker sur Northflank (offre gratuite)

Alternative gratuite à Render. Le site reste sur Vercel et la base sur Aiven (`ghr_dev`, comptes restreints).

| Élément | Hébergement |
|---|---|
| Site web | Vercel : https://globalhr-wheat.vercel.app |
| API | Northflank, service `ghr-api` (cible `api` de `infra/deploy/Dockerfile`) |
| Worker | Northflank, service `ghr-worker` (cible `worker`) |
| Base | Aiven, `ghr_dev` |

**Offre gratuite « Developer Sandbox »** : 2 services (exactement l'API et le worker) qui ne s'endorment pas. Northflank peut demander une carte bancaire pour vérifier le compte, sans débit. Vérifiez les conditions du moment sur https://northflank.com/pricing.

## 1. Préparer les secrets (sur le poste)

```
node infra/scripts/render-env.mjs
```

Le fichier `.env.render` produit sert aussi pour Northflank. Il contient les 6 valeurs secrètes, n'est jamais versionné et ne s'affiche pas.

## 2. Créer le compte et le projet

1. https://northflank.com → **Sign up** avec GitHub, puis autorisez l'accès au dépôt `mounirtaleb30-lab/GLOBALHR`.
2. **Create project** → nom `globalhr`, région européenne si elle est proposée, plan **Developer Sandbox** (gratuit).

## 3. Service `ghr-api`

1. Dans le projet : **Create new → Service → Combined service** (build et déploiement).
2. **Repository** : `GLOBALHR`, branche `main`.
3. **Build type** : **Dockerfile**.
   - Dockerfile location : `/infra/deploy/Dockerfile`
   - Build context : `/`
   - **Advanced build settings → Target** : `api`
4. **Networking → Ports** : port `10000`, protocole **HTTP**, **Publicly expose** coché.
5. **Resources** : le plan gratuit proposé.
6. **Health checks** (facultatif) : HTTP, chemin `/api/health/live`, port `10000`.
7. **Environment variables**. Valeurs fixes :

   | Nom | Valeur |
   |---|---|
   | `WEB_ORIGIN` | `https://globalhr-wheat.vercel.app` |
   | `TRUST_PROXY` | `uniquelocal` |
   | `AUTH_COOKIE_SECURE` | `true` |
   | `SWAGGER_ENABLED` | `false` |
   | `LOG_LEVEL` | `info` |
   | `ANTIVIRUS_MODE` | `clamav` |

   Valeurs secrètes, à copier depuis `.env.render` (mode « secret ») : `DATABASE_CA_CERT_BASE64`, `DATABASE_URL`, `PLATFORM_DATABASE_URL`, `AUTH_JWT_PRIVATE_KEY`, `PLATFORM_ENCRYPTION_KEY`.

   `NODE_ENV`, `API_HOST` et `API_PORT` sont déjà fixés par l'image.
8. **Create service**, puis suivez le build (10 minutes environ la première fois).
9. Notez l'adresse publique du service (onglet **Ports & DNS**, du type `https://p01--ghr-api--xxxx.code.run`).
10. Vérifiez : `<adresse>/api/health/ready` doit répondre, avec `database: up` et `migrations: up`.

## 4. Service `ghr-worker`

1. **Create new → Service → Combined service**, même dépôt et même branche.
2. Build **Dockerfile** : même fichier `/infra/deploy/Dockerfile`, contexte `/`, **Target** : `worker`.
3. **Aucun port** (supprimez le port proposé s'il y en a un).
4. Variables secrètes, depuis `.env.render` : `DATABASE_CA_CERT_BASE64` et `WORKER_DATABASE_URL`. Valeur fixe : `LOG_LEVEL=info`.
5. **Create service**.

## 5. Brancher le site Vercel

1. Vercel → **Settings → Environment Variables** : `API_INTERNAL_URL` = l'adresse publique de `ghr-api` (étape 3.9).
2. **Redéployez** : la valeur est lue pendant le build.
3. Vérifiez `https://globalhr-wheat.vercel.app/api/health/ready` : vous devez obtenir la même réponse que l'API, ce qui prouve que Vercel la joint.

Les autres réglages Vercel (Root Directory `apps/web`, `ENABLE_EXPERIMENTAL_COREPACK=1`…) sont décrits dans `docs/deploiement-vercel-render.md`, étape 3.

## Mises à jour

- Chaque `git push` sur `main` reconstruit et redéploie automatiquement les deux services Northflank, ainsi que le site Vercel.
- Migrations de la base : depuis le poste, `pnpm db:sync`.

## En cas de problème

| Symptôme | Cause probable | Correction |
|---|---|---|
| Le build échoue sur la cible | Target non renseignée | Advanced build settings → Target : `api` ou `worker` |
| `DATABASE_CA_CERT_BASE64 est requis` dans les journaux | Variable manquante | La copier depuis `.env.render` |
| Le service redémarre en boucle (« OOM », mémoire) | Mémoire du plan gratuit insuffisante | Voir les journaux ; augmenter la ressource (payant) ou passer à l'option Oracle Cloud |
| Le site Vercel affiche les pages, mais la connexion échoue | `API_INTERNAL_URL` incorrecte ou site non redéployé | Corriger, puis redéployer Vercel |
| Dépôt de fichiers refusé | Pas de stockage S3 ni d'antivirus | Limite connue (voir `docs/deploiement-vercel-render.md`) |
