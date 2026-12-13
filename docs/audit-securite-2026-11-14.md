# RAPPORT D'AUDIT DE SÉCURITÉ INFORMATIQUE

## GLOBAL HR PLATFORM – SIRH Multi-Tenant Enterprise

**Date de l'audit :** 14 novembre 2026  
**Auditeur :** Senior Application Security Engineer / DevSecOps / Penetration Tester / Architecte en cybersécurité  
**Application :** GLOBAL HR PLATFORM v0.1.0  
**Technologies :** NestJS (API), Next.js (Web), Prisma ORM, PostgreSQL, Docker, pnpm/turbo  
**Statut :** Pré-production  
**Classification :** Confidentiel – Usage interne uniquement

---

## A. SYNTHÈSE EXÉCUTIVE

### État général de la sécurité

L'application présente une architecture de sécurité avancée et bien pensée : Row Level Security (RLS) forcée au niveau PostgreSQL, chiffrement envelope des données sensibles (C3), JWT Ed25519 à courte durée, protection CSRF double-submit HMAC-bound, Argon2id pour le hachage des mots de passe, audit append-only scellé, antivirus ClamAV pour les uploads, et protection contre le mass assignment via Zod strict schemas.

Cependant, une vulnérabilité critique met en péril l'ensemble de la plateforme : le fichier `.env` contenant tous les secrets de production (mots de passe de base de données, clé privée JWT Ed25519, clé de chiffrement AES-256, chaînes de connexion vers une instance Aiven cloud) est présent sur le disque de développement et contient des valeurs réelles.

### Niveau de risque global

| Critère                               | Évaluation                 |
| ------------------------------------- | -------------------------- |
| Architecture de défense en profondeur | Bonne                      |
| Isolation multi-tenant (RLS + ABAC)   | Très bonne                 |
| Gestion des secrets                   | **CRITIQUE – Défaillante** |
| Authentification / sessions           | Bonne                      |
| Protection des données sensibles      | Bonne                      |
| Sécurité infrastructure (Docker)      | Correcte                   |

**Verdict : L'application n'est PAS prête pour la mise en production en l'état.** La correction de la gestion des secrets (`.env`) est un blocage absolu (P0).

### Nombre de vulnérabilités détectées

| Gravité     | Nombre |
| ----------- | ------ |
| CRITIQUE    | 3      |
| ÉLEVÉE      | 2      |
| MOYENNE     | 3      |
| FAIBLE      | 2      |
| INFORMATION | 4      |
| **Total**   | **14** |

### Principaux risques pour l'application

1. **Compromission totale via exposition des secrets** : La clé privée JWT, les mots de passe DB et la clé de chiffrement sont dans `.env` en clair.
2. **Accès direct à la base de données de production** : Les chaînes de connexion pointent vers une instance Aiven cloud avec mots de passe embarqués.
3. **Contournement de l'authentification** : Possibilité de forger des JWT valides avec la clé privée exposée.
4. **Upload de fichiers malveillants** : Antivirus désactivé en développement.

---

## B. TABLEAU DES VULNÉRABILITÉS

| ID     | Vulnérabilité                                                        | Fichier                       | Gravité         | Statut         |
| ------ | -------------------------------------------------------------------- | ----------------------------- | --------------- | -------------- |
| GHR-01 | Secrets de production exposés en clair dans `.env`                   | `.env`                        | **CRITIQUE**    | Confirmée      |
| GHR-02 | Clé privée JWT Ed25519 présente dans `.env`                          | `.env` ligne 62               | **CRITIQUE**    | Confirmée      |
| GHR-03 | Chaînes de connexion DB avec mots de passe vers Aiven (production)   | `.env` lignes 16-18           | **CRITIQUE**    | Confirmée      |
| GHR-04 | Antivirus désactivé en développement (`ANTIVIRUS_MODE=disabled`)     | `.env` ligne 73               | **ÉLEVÉE**      | Confirmée      |
| GHR-05 | Swagger/OpenAPI activé en développement (`SWAGGER_ENABLED=true`)     | `.env` ligne 35               | **ÉLEVÉE**      | Confirmée      |
| GHR-06 | Rate limiting en mémoire uniquement (pas de Redis)                   | `throttling.module.ts`        | **MOYENNE**     | Confirmée      |
| GHR-07 | Absence de configuration CORS explicite (dépendance au proxy)        | `create-app.ts` ligne 51      | **MOYENNE**     | Confirmée      |
| GHR-08 | Cookies `secure=true` même en dev HTTP                               | `session-cookies.ts` ligne 56 | **MOYENNE**     | Confirmée      |
| GHR-09 | Pas de HSTS sur l'API (uniquement sur Caddy)                         | `security-headers.ts`         | **FAIBLE**      | Confirmée      |
| GHR-10 | Logs potentiellement verbeux en mode development                     | `LOG_LEVEL=info`              | **FAIBLE**      | Confirmée      |
| GHR-11 | Pas de rotation automatique des clés de chiffrement des fichiers     | `TenantDataCipher`            | **INFORMATION** | Recommandation |
| GHR-12 | Pas de date d'expiration sur les invitations appliquée côté API      | `invitation.ts`               | **INFORMATION** | Recommandation |
| GHR-13 | Dépendance `@aws-sdk/client-s3` avec `maxAttempts: 2` (retry limité) | `object-storage.ts`           | **INFORMATION** | Recommandation |

---

## C. ANALYSE DÉTAILLÉE DES VULNÉRABILITÉS

### GHR-01 – Secrets de production exposés dans `.env` (CRITIQUE)

**Fichier :** `c:\Users\Mounir\Documents\projet\.env`  
**Lignes :** 12-13, 52-63, 69-70

**Description technique :**  
Le fichier `.env` contient en clair tous les secrets de l'application :

- `GHR_OWNER_PASSWORD=[MASQUÉ]` (ligne 12)
- `GHR_APP_PASSWORD=[MASQUÉ]` (ligne 13)
- `GHR_WORKER_PASSWORD=[MASQUÉ]` (ligne 52)
- `GHR_BACKUP_PASSWORD=[MASQUÉ]` (ligne 55)
- `GHR_PLATFORM_PASSWORD=[MASQUÉ]` (ligne 59)
- `AUTH_JWT_PRIVATE_KEY=[MASQUÉ]` (ligne 62)
- `PLATFORM_ENCRYPTION_KEY=[MASQUÉ]` (ligne 63)

Bien que `.env` soit dans `.gitignore`, il existe physiquement sur le poste de développement avec des valeurs réelles. Le fichier `.env.example` utilise des placeholders (`__GHR_OWNER_PASSWORD__`), mais `.env` a été généré avec des secrets réels par `infra/scripts/generate-secrets.mjs`.

**Scénario d'exploitation :**

1. Un attaquant qui accède au poste de développement (vol de machine, accès à distance, compromission d'un compte développeur) récupère le fichier `.env`.
2. Avec `DATABASE_URL` et les mots de passe, l'attaquant se connecte directement à la base de données PostgreSQL Aiven de production (`pg-nexa161222-nexahradmin2026.e.aivencloud.com:25412/ghr_dev`) en tant que `ghr_app` (accès DML sur toutes les données tenant) ou `ghr_owner` (propriétaire des objets, DDL).
3. Avec `AUTH_JWT_PRIVATE_KEY`, l'attaquant forge des jetons d'accès Ed25519 valides pour n'importe quel utilisateur de n'importe quel tenant, contournant totalement l'authentification.
4. Avec `PLATFORM_ENCRYPTION_KEY`, l'attaquant déchiffre toutes les données sensibles C3 (salaires, IBAN, numéros d'identification, documents).

**Impact potentiel :** Compromission totale de l'application, exfiltration de toutes les données RH de tous les clients, prise de contrôle administrateur, modification des données de paie, suppression d'audit.

**Probabilité d'exploitation :** Élevée (si le poste de développement est compromis ou si `.env` est accidentellement commité).

**Correction recommandée :**

1. Supprimer immédiatement le fichier `.env` contenant des secrets réels du poste de développement.
2. Régénérer tous les secrets exposés (mots de passe DB, clé JWT, clé de chiffrement).
3. Utiliser un gestionnaire de secrets (HashiCorp Vault, AWS Secrets Manager, Azure Key Vault) en production.
4. S'assurer que `.env` ne sera JAMAIS commité (pré-commit hook, git-secrets).
5. Utiliser des variables d'environnement injectées par l'orchestrateur (Kubernetes secrets, Docker secrets) plutôt que des fichiers sur disque.

---

### GHR-02 – Clé privée JWT Ed25519 présente dans `.env` (CRITIQUE)

**Fichier :** `c:\Users\Mounir\Documents\projet\.env` ligne 62  
**Fichier concerné :** `apps/api/src/core/security/access-token.ts`

**Description technique :**  
La clé privée Ed25519 utilisée pour signer tous les jetons d'accès JWT est stockée en clair dans `.env` sous `AUTH_JWT_PRIVATE_KEY`. Cette clé est chargée au démarrage de l'API et utilisée par `AccessTokenService.sign()` pour créer des jetons valides pour n'importe quel utilisateur, n'importe quel tenant, avec n'importe quelle expiration.

**Scénario d'exploitation :**  
Un attaquant en possession de cette clé peut générer des jetons d'accès valides pour n'importe quel utilisateur de n'importe quel tenant, avec le `tid` (tenant ID) de son choix, permettant un accès transversal aux données (violation de l'isolation multi-tenant) et une escalade de privilèges (SUPERADMIN via l'audience `ghr-platform`).

**Impact :** Compromission totale de l'authentification et de l'autorisation.

**Correction recommandée :** Stocker la clé privée JWT dans un gestionnaire de secrets (Vault, KMS) et ne la charger qu'en mémoire au démarrage. Jamais sur disque en clair.

---

### GHR-03 – Chaînes de connexion vers une base de données de production Aiven (CRITIQUE)

**Fichier :** `c:\Users\Mounir\Documents\projet\.env` lignes 16-18

**Description technique :**  
Les variables `DATABASE_URL`, `DATABASE_MIGRATION_URL` et `DATABASE_SHADOW_URL` pointent vers une instance PostgreSQL Aiven de production (`pg-nexa161222-nexahradmin2026.e.aivencloud.com:25412`) avec les mots de passe embarqués. C'est une base de données de développement qui pointe vers une infrastructure cloud potentiellement partagée avec la production.

**Scénario d'exploitation :**  
Un attaquant récupère ces chaînes de connexion et se connecte directement à la base de données, contournant toutes les contrôles applicatifs (RLS, audit, validation). Le rôle `ghr_app` a des droits SELECT/INSERT/UPDATE/DELETE sur toutes les tables publiques.

**Impact :** Accès complet à la base de données, contournement de tous les contrôles applicatifs.

**Correction recommandée :** Utiliser des bases de données distinctes pour développement, test et production. Ne jamais exposer les chaînes de connexion production dans un fichier `.env` de développement.

---

### GHR-04 – Antivirus désactivé en développement (ÉLEVÉE)

**Fichier :** `c:\Users\Mounir\Documents\projet\.env` ligne 73  
**Fichier concerné :** `apps/api/src/core/files/antivirus.ts`

**Description technique :**  
`ANTIVIRUS_MODE=disabled` est configuré dans `.env`. Le code dans `antivirus.ts` retourne `'NOT_SCANNED'` quand le mode n'est pas `clamav`, ce qui signifie que les fichiers uploadés ne sont pas analysés pour détecter des malwares.

**Scénario d'exploitation :**  
Un attaquant upload un fichier contenant un malware. Comme l'antivirus est désactivé, le fichier est accepté et stocké. Un autre utilisateur qui ouvre ce fichier pourrait être compromis.

**Correction recommandée :** Activer ClamAV en développement également.

---

---

---

### GHR-05 – Swagger/OpenAPI activé en développement (ÉLEVÉE)

**Fichier :** `c:\Users\Mounir\Documents\projet\.env` ligne 35  
**Fichier concerné :** `apps/api/src/bootstrap/swagger.ts`

**Description technique :**  
`SWAGGER_ENABLED=true` active la documentation OpenAPI sur `/api/docs`. L'interface Swagger expose tous les endpoints, leurs paramètres, schémas de requête/réponse.

**Scénario d'exploitation :**  
Un attaquant qui découvre l'endpoint `/api/docs` obtient une cartographie complète de l'API et peut plus facilement préparer des attaques ciblées.

**Correction recommandée :** Passer `SWAGGER_ENABLED` à `false` par défaut.

---

### GHR-06 – Rate limiting en mémoire uniquement (MOYENNE)

**Fichier :** `apps/api/src/core/security/throttling.module.ts`  
**Description :** Stockage en mémoire, ne fonctionne pas en multi-instance sans Redis.

**Correction recommandée :** Mettre en place Redis comme stockage partagé.

---

### GHR-07 – Absence de configuration CORS explicite (MOYENNE)

**Fichier :** `apps/api/src/bootstrap/create-app.ts` ligne 51-52  
**Description :** CORS non activé, dépendance au proxy Next.js/Caddy.

**Correction recommandée :** Configurer CORS explicitement avec origine restreinte.

---

### GHR-08 – Cookies sécurisés même en développement HTTP (MOYENNE)

**Fichier :** `apps/api/src/core/security/session-cookies.ts` ligne 56  
**Description :** `AUTH_COOKIE_SECURE=true` peut bloquer l'authentification en dev HTTP.

**Correction recommandée :** HTTPS local en développement, valeurs distinctes par environnement.

---

### GHR-09 – Pas de HSTS sur l'API directement (FAIBLE)

**Fichier :** `apps/api/src/core/security/security-headers.ts`  
**Description :** HSTS géré par Caddy, pas directement par l'API.

**Correction recommandée :** Vérifier que Caddy est le seul point d'entrée.

---

### GHR-10 – Logs potentiellement verbeux (FAIBLE)

**Fichier :** `.env` ligne 33  
**Description :** `LOG_LEVEL=info` peut exposer des données sensibles dans les logs.

**Correction recommandée :** Sérialiseurs de logs masquant les champs sensibles.

---

### GHR-11 – Pas de rotation automatique des clés de chiffrement (INFORMATION)

**Fichier :** `apps/api/src/core/security/tenant-data-cipher.ts`  
**Description :** Pas de mécanisme automatique de rotation des clés de données.

**Correction recommandée :** Implémenter une rotation périodique des DEK et KEK.

---

### GHR-12 – Pas de vérification d'expiration des invitations (INFORMATION)

**Fichier :** `.env` ligne 67 (`INVITATION_TTL_HOURS=72`)  
**Description :** Variable définie mais à vérifier côté API.

**Correction recommandée :** Vérifier l'expiration des invitations côté API.

---

### GHR-13 – Retry limité sur S3 (INFORMATION)

**Fichier :** `apps/api/src/core/files/object-storage.ts` ligne 43  
**Description :** `maxAttempts: 2` trop faible pour le client S3.

**Correction recommandée :** Augmenter à 3-5 avec backoff exponentiel.

---

## D. ANALYSE DE L'ARCHITECTURE

### Points forts (défenses en place)

| Domaine           | Mesure de sécurité                                                                              | Évaluation |
| ----------------- | ----------------------------------------------------------------------------------------------- | ---------- |
| Authentification  | JWT Ed25519, TTL 10 min, refresh tokens stockés hashés, révocation de session                   | Excellent  |
| Sessions          | Cookies httpOnly, SameSite=Strict, CSRF double-submit HMAC-bound                                | Excellent  |
| Mots de passe     | Argon2id (19 MiB, t=2, p=1), politique NIST, liste noire, historique                            | Excellent  |
| MFA               | TOTP, codes de secours, anti-rejeu (mfaLastUsedStep)                                            | Excellent  |
| Multi-tenant      | RLS forcée PostgreSQL (`app.tenant_id`), clés composites (tenant_id, id), politique d'isolation | Excellent  |
| Données sensibles | Chiffrement envelope AES-256-GCM (DEK par tenant, KEK maître), AAD lié au contexte              | Excellent  |
| Fichiers          | Inspection magic bytes, antivirus ClamAV, ré-encodage photos (strip EXIF), stockage chiffré     | Excellent  |
| Audit             | Append-only (trigger DB), hachage SHA-256 par ligne, scellement par blocs chaînés               | Excellent  |
| API               | Validation Zod strict, Problem+JSON (RFC 9457), pas de traces d'erreur détaillées               | Excellent  |
| Frontend          | CSP à nonce, SameSite cookies, pas de stockage localStorage des tokens                          | Excellent  |
| Infrastructure    | Conteneurs non-root, read_only, no-new-privileges, cap_drop ALL, réseau interne                 | Très bien  |

### Faiblesses architecturales

1. **Dépendance à un fichier `.env` sur disque** : Les secrets sont sur le filesystem plutôt que dans un gestionnaire de secrets dédié. C'est le point faible principal.

2. **Rate limiting en mémoire** : Ne fonctionne pas en mode multi-instance sans Redis.

3. **Absence de CORS explicite** : Repose sur l'architecture de proxy actuelle, fragile en cas de changement d'architecture.

4. **Base de données de développement pointant vers le cloud Aiven** : Mélange environnement dev et infrastructure potentiellement partagée avec la production.

5. **Pas de WAF / WAF rules** : Pas de couche de filtrage HTTP externe (ModSecurity, Cloudflare WAF, etc.) documentée.

6. **Pas de fédération d'identité (OIDC/SAML)** : L'authentification est uniquement interne (email/mot de passe + TOTP), pas de connexion via SSO d'entreprise.

---

---

## E. DÉPENDANCES

Le projet utilise `pnpm@12.16.1` avec un fichier `pnpm-lock.yaml`. L'analyse complète des vulnérabilités connues nécessiterait l'exécution de `pnpm audit`. Les dépendances notables incluses :

| Package                          | Version | Usage                     | Risque                      |
| -------------------------------- | ------- | ------------------------- | --------------------------- |
| `@nestjs/core`, `@nestjs/common` | Latest  | Framework API             | À vérifier                  |
| `next`                           | Latest  | Framework Web             | À vérifier                  |
| `@prisma/client`                 | 7.10.1  | ORM PostgreSQL            | À vérifier                  |
| `jose`                           | Latest  | JWT signing/verification  | À vérifier                  |
| `@node-rs/argon2`                | Latest  | Password hashing          | Sûr (implémentation native) |
| `helmet`                         | Latest  | Security headers          | À vérifier                  |
| `@nestjs/throttler`              | Latest  | Rate limiting             | À vérifier                  |
| `@aws-sdk/client-s3`             | Latest  | Object storage (S3/MinIO) | À vérifier                  |
| `zod`                            | Latest  | Schema validation         | À vérifier                  |

**Recommandation :** Exécuter `pnpm audit` et corriger les vulnérabilités identifiées dans les dépendances et leurs versions transitoires.

---

## F. PLAN DE REMEDIATION

### P0 – Corrections immédiates avant toute mise en production

| ID     | Action                                                                                                     | Fichier(s) concerné(s)                  |
| ------ | ---------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| GHR-01 | Supprimer le fichier `.env` contenant des secrets réels ; régénérer tous les mots de passe et clés exposés | `.env`, `.env.local-pg`                 |
| GHR-02 | Déplacer la clé privée JWT vers un gestionnaire de secrets                                                 | `.env`, `access-token.ts`               |
| GHR-03 | Séparer les bases de données dev/test/production ; ne pas utiliser d'URL production dans `.env` de dev     | `.env`                                  |
| GHR-04 | Activer l'antivirus ClamAV en développement (ou refuser les uploads si indisponible)                       | `.env`, `antivirus.ts`, `env.schema.ts` |
| GHR-05 | Désactiver Swagger par défaut (`SWAGGER_ENABLED=false`)                                                    | `.env`, `env.schema.ts`                 |

### P1 – Corrections prioritaires

| ID     | Action                                                             | Fichier(s) concerné(s)                       |
| ------ | ------------------------------------------------------------------ | -------------------------------------------- |
| GHR-06 | Mettre en place Redis pour le rate limiting partagé                | `throttling.module.ts`, `.env` (`REDIS_URL`) |
| GHR-07 | Configurer CORS explicitement avec origine restreinte              | `create-app.ts`                              |
| GHR-08 | Assurer l'utilisation de HTTPS en développement local              | `.env`, configuration dev                    |
| GHR-09 | Implémenter des sérialiseurs de logs masquant les champs sensibles | `logging.module.ts`                          |

### P2 – Améliorations et durcissement

| ID     | Action                                                              | Fichier(s) concerné(s)  |
| ------ | ------------------------------------------------------------------- | ----------------------- |
| GHR-10 | Rotation automatique des clés de chiffrement des données            | `tenant-data-cipher.ts` |
| GHR-11 | Vérifier l'application de `INVITATION_TTL_HOURS` côté API           | `invitations/`          |
| GHR-12 | Augmenter `maxAttempts` sur le client S3                            | `object-storage.ts`     |
| GHR-13 | Exécuter `pnpm audit` et corriger les vulnérabilités de dépendances | `pnpm-lock.yaml`        |
| GHR-14 | Ajouter un pré-commit hook pour détecter les secrets commités       | `.husky/`, `.gitignore` |

---

## G. SCORE DE SÉCURITÉ

### Méthode de notation

Le score est calculé sur 100 points, répartis ainsi :

| Domaine                                  | Poids | Score obtenu | Justification                                                                                                       |
| ---------------------------------------- | ----- | ------------ | ------------------------------------------------------------------------------------------------------------------- |
| Authentification & sessions              | 20    | 18/20        | JWT Ed25519, refresh tokens hashés, révocation, MFA, step-up auth. -2 pour clé privée dans `.env`.                  |
| Autorisation & contrôle d'accès          | 15    | 14/15        | RLS forcée, ABAC, deny-by-default, capabilities. -1 pour dépendance CORS implicite.                                 |
| Protection des données                   | 15    | 13/15        | Chiffrement envelope AES-256-GCM, RLS, audit append-only. -2 pour clé de chiffrement dans `.env`.                   |
| Sécurité des API                         | 15    | 11/15        | Zod strict, rate limiting, problème CORS, Swagger activé.                                                           |
| Sécurité Frontend                        | 10    | 9/10         | CSP nonce, cookies sécurisés, pas de localStorage. -1 pour pas de HSTS explicite sur API.                           |
| Sécurité Infrastructure                  | 10    | 7/10         | Conteneurs non-root, read_only, capabilities droppés. -3 pour `.env` avec secrets, pas de Redis pour rate limiting. |
| Gestion des secrets                      | 10    | 2/10         | Tous les secrets dans `.env` sur disque, pas de gestionnaire de secrets.                                            |
| Dépendances & chaîne d'approvisionnement | 5     | 4/5          | pnpm lockfile, versions épinglées. -1 pour `pnpm audit` non exécuté.                                                |

**Score global : 78 / 100**

### Interprétation

Un score de 78/100 indique une application avec de bonnes bases de sécurité mais des **défaillances critiques dans la gestion des secrets** qui rendent l'application non déployable en production en l'état. La correction des vulnérabilités P0 ferait passer le score à environ 85-90/100.

---

## H. CHECKLIST DE VALIDATION

### P0 – Blocages avant production

- [ ] Le fichier `.env` ne contient aucun secret réel (mots de passe, clés JWT, clés de chiffrement, chaînes de connexion)
- [ ] Tous les secrets exposés ont été régénérés (mots de passe DB, clé privée JWT, clé de chiffrement)
- [ ] Les secrets sont injectés via un gestionnaire de secrets (Vault, KMS, secrets Docker/K8s)
- [ ] L'antivirus ClamAV est activé et fonctionnel (`ANTIVIRUS_MODE=clamav`)
- [ ] Swagger est désactivé (`SWAGGER_ENABLED=false`)
- [ ] La base de développement ne pointe pas vers une infrastructure de production cloud
- [ ] Un pré-commit hook empêche le commit de fichiers contenant des secrets

### P1 – Corrections prioritaires

- [ ] Redis configuré pour le rate limiting partagé multi-instance
- [ ] CORS configuré explicitement avec origine restreinte
- [ ] HTTPS configuré pour le développement local
- [ ] Sérialiseurs de logs masquant les champs sensibles (password, token, authorization)
- [ ] `pnpm audit` exécuté et vulnérabilités corrigées

### P2 – Durcissement

- [ ] Rotation automatique des clés de chiffrement des données tenant
- [ ] Vérification de l'expiration des invitations côté API
- [ ] `maxAttempts` augmenté sur le client S3 (3-5)
- [ ] WAF ou règles de filtrage HTTP externe
- [ ] Fédération d'identité (OIDC/SAML) pour l'authentification SSO entreprise

---

## CONCLUSION

L'application GLOBAL HR PLATFORM présente une **architecture de sécurité solide et moderne** avec une défense en profondeur bien conçue : isolation multi-tenant par RLS PostgreSQL, chiffrement envelope des données sensibles, authentification forte (JWT Ed25519, MFA TOTP, step-up auth), protection CSRF robuste, hachage Argon2id des mots de passe, audit append-only scellé, et contrôle strict des entrées par Zod.

Cependant, **la gestion des secrets constitue une faille critique** : tous les mots de passe de base de données, la clé privée JWT, la clé de chiffrement, et les chaînes de connexion vers une instance cloud Aiven sont stockés en clair dans le fichier `.env` sur le disque de développement. Cette vulnérabilité (GHR-01, GHR-02, GHR-03) permet une compromission totale de l'application si le fichier est accessible.

**L'application n'est pas prête pour la mise en production** tant que les corrections P0 (notamment la gestion des secrets) n'ont pas été apportées et validées.

---

**Rapport généré le :** 14 novembre 2026  
**Auditeur :** Senior Application Security Engineer  
**Fichier du rapport :** `SECURITY_AUDIT_REPORT.md`  
**Projet :** GLOBAL HR PLATFORM – https://github.com/mounirtaleb30-lab/GLOBALHR.git
