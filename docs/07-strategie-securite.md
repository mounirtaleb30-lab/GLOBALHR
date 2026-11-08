# 07 — Stratégie de sécurité (Zero Trust, OWASP ASVS) & conformité

> Statut : Proposition soumise à validation — v0.1
> Référentiels : OWASP ASVS 4.0.3 (niveau 2, niveau 3 pour authentification, paie, audit), OWASP Top 10 2021, OWASP API Security Top 10 2023, RGPD, loi marocaine 09-08 (CNDP).

---

## 1. Principes Zero Trust appliqués

| Principe | Application concrète |
|---|---|
| Ne jamais faire confiance, toujours vérifier | Chaque requête est authentifiée et autorisée, y compris les appels internes web → API (jeton utilisateur propagé, pas de « réseau de confiance ») |
| Moindre privilège | Rôles par défaut minimaux ; SuperAdmin sans accès aux données RH ; rôles PostgreSQL séparés ; conteneurs non-root |
| Supposer la compromission | Défense en profondeur (JWT → guards → FK composites → RLS) ; chiffrement applicatif des données C3 ; audit infalsifiable |
| Vérification explicite du contexte | Tenant actif, licence, module activé, session non révoquée, MFA pour rôles privilégiés, ré-authentification pour actions critiques |
| Segmentation | Réseau Docker interne ; seuls Caddy (443) exposé ; Postgres/Redis/MinIO non publiés en dehors du mode dev |

## 2. Modèle de menaces (synthèse STRIDE)

| Menace | Exemple dans un SIRH | Contre-mesures principales |
|---|---|---|
| **S**poofing | Vol d'identifiants, credential stuffing | Argon2id, MFA, verrouillage progressif, détection d'anomalies de connexion, cookies httpOnly |
| **T**ampering | Modification d'un salaire, d'un bulletin clôturé, d'un journal d'audit | Autorisation par action, SoD, immutabilité (triggers), verrouillage optimiste, audit chaîné |
| **R**epudiation | « Ce n'est pas moi qui ai validé cette paie » | Audit horodaté avec session, IP, avant/après ; ré-authentification sur actions critiques |
| **I**nformation disclosure | Accès inter-tenant, fuite d'IBAN/CIN, export massif | RLS, ABAC, classes de sensibilité, chiffrement C3, permission `export` distincte, filigrane des exports |
| **D**enial of service | Rapport non borné, upload géant, formule récursive | Rate limiting, pagination obligatoire, quotas, timeouts SQL (`statement_timeout`), limites du moteur d'expressions |
| **E**levation of privilege | Admin client s'attribuant des droits, IDOR, mass assignment | Catalogue de permissions fermé, validation Zod `strict`, SoD sur rôles privilégiés, 404 hors périmètre |

---

## 3. Authentification

### 3.1 Paramètres

| Élément | Valeur par défaut | Paramétrable par tenant |
|---|---|---|
| Hachage | Argon2id, m = 19 MiB, t = 2, p = 1 (minimum OWASP), ré-hachage transparent si paramètres relevés | Non |
| Longueur minimale du mot de passe | 12 caractères | Oui (≥ 10) |
| Vérification contre mots de passe compromis | Liste locale (top 100k) ; API HIBP k-anonymity optionnelle | Oui |
| Historique | 5 derniers interdits | Oui |
| Verrouillage | 5 échecs → 15 min, puis doublement progressif | Oui |
| Limitation par IP | 20 tentatives / 15 min / IP | Plateforme |
| Access token (JWT) | **10 min**, EdDSA (Ed25519), `kid` pour rotation, `aud`, `iss`, `sid` | Non |
| Refresh token | Opaque 256 bits, haché SHA-256 en base, **rotation à chaque usage**, durée 8 h (glissante, max 7 j si « rester connecté ») | Oui |
| Inactivité de session | 30 min | Oui |
| MFA | TOTP (RFC 6238) + 10 codes de secours à usage unique ; obligatoire pour rôles privilégiés | Oui (extensible à tous) |
| Ré-authentification | Exigée < 5 min pour : clôture de paie, changement d'IBAN, attribution de rôle, export de masse, désactivation MFA | Liste extensible |

### 3.2 Stockage côté navigateur

- Access et refresh tokens dans des **cookies `HttpOnly`, `Secure`, `SameSite=Strict`**, `Path` restreint (`/api/v1/auth/refresh` pour le refresh token) → inaccessibles au JavaScript (protection XSS).
- **CSRF** : même origine + `SameSite=Strict` + jeton *double submit* (`X-CSRF-Token`) exigé sur toute méthode non sûre.
- Les clients API tiers (V1.x) utilisent `Authorization: Bearer` (OAuth2 *client credentials*), jamais de cookie.

### 3.3 Flux de connexion et rotation

```mermaid
sequenceDiagram
  autonumber
  actor U as Utilisateur
  participant W as Web
  participant A as API Auth
  participant DB as PostgreSQL

  U->>W: tenant + e-mail + mot de passe
  W->>A: POST /auth/login
  A->>DB: user (tenant, email) + état verrouillage
  A->>A: Argon2id verify (temps constant, même si user inconnu)
  alt échec
    A->>DB: login_attempts++ / verrouillage éventuel
    A-->>W: 401 INVALID_CREDENTIALS (message générique)
  else MFA requise
    A-->>W: 200 { mfaRequired, mfaTicket (5 min, usage unique) }
    U->>W: code TOTP
    W->>A: POST /auth/mfa/verify
  end
  A->>DB: crée session + refresh token (family_id)
  A-->>W: Set-Cookie access (10 min) + refresh (httpOnly)

  Note over W,A: ... 10 minutes plus tard
  W->>A: POST /auth/refresh (cookie refresh R1)
  A->>DB: R1 valide et non utilisé ?
  alt R1 déjà utilisé (rejeu = vol probable)
    A->>DB: révoque TOUTE la famille + la session
    A->>DB: audit SECURITY_TOKEN_REUSE
    A-->>W: 401 → reconnexion
  else
    A->>DB: R1.used_at = now, crée R2 (même family)
    A-->>W: nouveaux cookies access + R2
  end
```

- **Révocation** : `user_sessions.revoked_at` ; l'access token porte `sid` et une liste de sessions révoquées est maintenue en Redis (TTL = durée de vie du JWT) → révocation effective en < 10 min, immédiate via Redis.
- **Déconnexion globale** : révoque toutes les sessions de l'utilisateur ; déclenchée aussi automatiquement à la désactivation du compte, au départ du collaborateur, au changement de mot de passe et à la suspension du tenant.
- **Historique des connexions** : `login_attempts` (succès/échec, IP, user agent, géolocalisation grossière optionnelle) consultable par l'utilisateur (« mes connexions ») et l'administrateur.
- **Énumération de comptes** : messages et temps de réponse identiques pour compte inexistant / mot de passe faux / compte verrouillé.

### 3.4 SSO (préparé, V2)

Interface `IdentityProvider` (OIDC, SAML 2.0, LDAP bind). Le SSO remplace le mot de passe, **pas** l'autorisation : rôles et périmètres restent gérés dans la plateforme (option : mapping de groupes Entra ID → rôles). JIT provisioning désactivé par défaut.

---

## 4. Autorisation

Détaillée dans [05-roles-permissions.md](05-roles-permissions.md). Règles d'implémentation :

| Règle | Mise en œuvre / contrôle automatique |
|---|---|
| *Deny by default* | Guard global : toute route sans `@RequirePermission()` ou `@Public()` est refusée ; test de couverture PERM-09 |
| Pas d'IDOR | Toute lecture par id passe par le repository scopé (tenant + périmètre) ; réponse 404 hors périmètre |
| Pas de mass assignment | Schémas Zod `.strict()` par cas d'usage ; `tenant_id`, `created_by`, statuts jamais acceptés du client |
| Filtrage des champs | Sérialiseur de réponse piloté par la classe de sensibilité et les permissions |
| Autorisation dans les jobs | Le worker ré-évalue les permissions de l'acteur au moment de l'exécution (ex. rapport programmé d'un utilisateur désactivé → non exécuté) |
| Cache des droits | Capability set mis en cache Redis 60 s, invalidé à chaque modification de rôle/attribution |

---

## 5. Protection des données

### 5.1 Chiffrement

| Couche | Mécanisme |
|---|---|
| En transit (externe) | TLS 1.2+ (1.3 préféré) via Caddy ; HSTS ; certificats locaux en dev (CA Caddy), certificats d'entreprise en prod |
| En transit (interne) | Réseau Docker isolé en V1 ; TLS Postgres (`sslmode=verify-full`) activable dès qu'on sort d'un hôte unique |
| Au repos — disque | Chiffrement du volume (BitLocker / LUKS) recommandé et documenté |
| Au repos — applicatif (C3) | **Chiffrement d'enveloppe AES-256-GCM** : une clé de données (DEK) par tenant, elle-même chiffrée par une clé maître (KEK) |
| Sauvegardes | Dumps chiffrés (`age` / GPG) avant écriture, clé séparée des données |
| Stockage objet | Chiffrement côté serveur MinIO (SSE) + documents C3 chiffrés côté application |

```mermaid
flowchart LR
  KEK["KEK — clé maître<br/>V1 : fichier secret / variable d'env (hors dépôt)<br/>V2 : HashiCorp Vault / KMS / HSM"] -->|chiffre| DEK1["DEK tenant A (v1, v2…)"]
  KEK -->|chiffre| DEK2["DEK tenant B"]
  DEK1 -->|AES-256-GCM| F1["CIN, IBAN, n° CNSS,<br/>secrets TOTP, données santé"]
  DEK1 -->|HMAC-SHA256| BI["Index aveugle<br/>(recherche exacte sur CIN)"]
```

- Champs chiffrés : numéros de pièce d'identité, n° de sécurité sociale, IBAN/RIB, secrets TOTP, DSN des bases dédiées, motifs médicaux, jetons d'intégration.
- **Salaires** : non chiffrés au niveau applicatif (ils doivent être agrégés en SQL pour la paie et la masse salariale) ; protégés par classe C3 (permission `read_restricted`), RLS, audit d'accès, et chiffrement disque. *Choix documenté (ADR-009), révisable pour les tenants qui l'exigent.*
- **Rotation** : nouvelle version de DEK → nouvelles écritures en vN, ré-chiffrement progressif par job ; ciphertext préfixé de la version de clé.
- Aucun secret dans le code, les logs, les messages d'erreur ou les images Docker ; `.env` hors dépôt (`.env.example` versionné).

### 5.2 Fichiers et téléchargements

```mermaid
flowchart LR
  UP["Upload"] --> V1["Contrôles synchrones<br/>taille max par type, extension en liste blanche,<br/>type MIME réel (magic bytes)"]
  V1 --> Q["Stockage en zone 'quarantine/'<br/>scan_status = PENDING"]
  Q --> AV["Job antivirus ClamAV"]
  AV -->|propre| OK["Déplacé vers 'tenants/{id}/…'<br/>scan_status = CLEAN"]
  AV -->|infecté| KO["Supprimé + alerte + audit<br/>scan_status = INFECTED"]
  OK --> DL["Téléchargement : contrôle d'accès →<br/>URL présignée 60 s,<br/>Content-Disposition: attachment,<br/>audit si C2/C3"]
```

- Images (photos) ré-encodées côté serveur (suppression des métadonnées EXIF / payloads).
- Aucun fichier n'est servi depuis le même domaine en rendu inline HTML/SVG.

### 5.3 Données personnelles & conformité

| Exigence | Mise en œuvre |
|---|---|
| Minimisation | Champs sensibles optionnels et activables par pays (ex. « sexe » uniquement si requis légalement / pour la paie) |
| Base légale & consentement | `consents` (candidats, photo, usages optionnels) avec version du texte, date, retrait |
| Droit d'accès / portabilité | `data_subject_requests` → export JSON/PDF du dossier de la personne |
| Rectification | Demande de modification via le portail (workflow RH) |
| Effacement | Vérification des obligations légales de conservation (paie, contrats) → **anonymisation** plutôt que suppression lorsque la conservation est obligatoire |
| Conservation | `retention_policies` par type de donnée × pays (durée, point de départ, action : supprimer / anonymiser / archiver) ; job mensuel ; rapport de purge |
| Transferts internationaux | `tenants.data_region` documentée ; traçabilité des pays de traitement |
| Maroc | Prévoir déclaration/autorisation CNDP (loi 09-08) côté client ; la plateforme fournit le registre des traitements exportable |
| Masquage | Valeurs C3 affichées partiellement par défaut ; affichage complet sur action explicite (« révéler ») journalisée |
| Environnements hors production | Script d'anonymisation des copies de base (noms, CIN, IBAN, salaires bruités) obligatoire avant usage en recette |

### 5.4 Obligations réglementaires par pays

Table `regulatory_obligations` : `country_code`, `domain` (paie, temps, conservation, déclarations, représentation du personnel…), `code`, `description`, `legal_reference`, `effective_from`, `effective_to`, `parameters jsonb`, `validation_status`. Les packs pays (paie, congés légaux, jours fériés, durées de conservation) s'y réfèrent. **Aucune règle d'un pays n'est appliquée à un autre pays par défaut.**

---

## 6. Sécurité de l'API

| Contrôle | Valeur / mise en œuvre |
|---|---|
| Validation | Zod strict sur body, query, params ; taille max body 1 MB (hors upload) ; types `uuid` vérifiés |
| Rate limiting (Redis, glissant) | Auth : 10/min/IP ; API authentifiée : 600/min/utilisateur ; exports : 10/h/utilisateur ; public (carrière) : 60/min/IP |
| Pagination | Obligatoire : `limit` ≤ 100 (défaut 25) ; aucune route de liste sans pagination |
| Requêtes SQL | Prisma paramétré ; SQL brut uniquement via `Prisma.sql` tagué ; `$queryRawUnsafe` **interdit** (règle lint) ; `statement_timeout` 15 s (API), 10 min (worker) |
| CORS | Désactivé pour l'app (même origine) ; liste blanche explicite pour l'API publique |
| En-têtes | `helmet` : CSP stricte avec nonce (Next.js), `frame-ancestors 'none'`, `X-Content-Type-Options`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` |
| XSS | React échappe par défaut ; `dangerouslySetInnerHTML` interdit (lint) sauf contenu passé par DOMPurify (modèles d'e-mail riches) |
| Erreurs | Format RFC 9457 `application/problem+json` : `type`, `title`, `status`, `code`, `requestId` ; **jamais** de stack, de requête SQL ou de nom de table |
| Formules utilisateur | Moteur d'expressions bridé (AST, liste blanche, limites) — aucun `eval` |
| SSRF | Webhooks/intégrations : liste blanche de schémas `https`, refus des IP privées/loopback, timeouts |
| Versionnement | `/api/v1` ; changements cassants → `/v2` ; dépréciation annoncée (en-tête `Deprecation`) |

---

## 7. Audit et journalisation

| Catégorie | Événements journalisés |
|---|---|
| Authentification | Connexion réussie/échouée, MFA, verrouillage, réinitialisation, rejeu de refresh token, déconnexion globale |
| Administration | Création/modification de rôles, attributions, politiques de sécurité, modules, workflows, formulaires, règles de paie |
| Données RH | Création/modification/suppression avec valeurs avant/après (C3 : masquées ou hachées) |
| Accès sensibles | Lecture de champs C3, téléchargement de documents C2/C3, exports, accès *break-glass* |
| Paie | Lancement, validation, clôture, annulation, export |
| Refus | Toute décision d'autorisation `DENIED` (détection d'abus) |

- **Intégrité** : `row_hash` par ligne + job de **scellement** toutes les 5 min qui chaîne les blocs (`audit_seals.block_hash = SHA-256(prev_block_hash ‖ hashes du bloc)`) ; un vérificateur détecte toute altération, même par un DBA.
- **Protection** : `INSERT` seul pour `ghr_app`, trigger anti-UPDATE/DELETE, purge uniquement par détachement de partition par un rôle dédié et journalisée au niveau plateforme.
- **Logs techniques** (pino) ≠ audit : jamais de données personnelles ; redaction par chemin (`req.body.password`, `*.iban`, `*.nationalId`, `authorization`, `cookie`…).

---

## 8. Sécurité de la chaîne logicielle et de l'infrastructure

| Domaine | Mesure |
|---|---|
| Dépendances | Lockfile `pnpm` figé, `pnpm audit` + OSV-Scanner en CI (échec sur *high/critical*), Renovate pour les mises à jour |
| Code | ESLint sécurité (`eslint-plugin-security`), CodeQL / Semgrep, revue obligatoire, branches protégées |
| Secrets | `gitleaks` en pre-commit et CI |
| Images | Images de base minimales (`node:<lts>-slim` / distroless), utilisateur non-root, système de fichiers en lecture seule, scan Trivy, SBOM (CycloneDX) |
| Réseau Docker | Seul le proxy publie un port ; services internes sur réseau `internal` |
| Base | `ghr_app` sans DDL, sans `BYPASSRLS` ; mots de passe générés ; `pg_hba` restrictif |
| Sauvegardes | Chiffrées, testées par restauration automatique mensuelle (test de restauration = critère d'acceptation Phase 8) |
| Tests d'intrusion | OWASP ZAP (baseline) en CI ; pentest externe avant première mise en production |

## 9. Gestion des incidents

Procédure documentée (Phase 8) : détection (alertes sur échecs d'authentification massifs, rejeu de jetons, refus d'autorisation anormaux, échec de vérification de la chaîne d'audit) → confinement (suspension tenant / révocation globale des sessions / rotation des clés) → analyse (audit) → notification (délais légaux : 72 h RGPD ; CNDP selon la loi applicable) → retour d'expérience.

## 10. Correspondance OWASP Top 10 (2021)

| Risque | Couverture |
|---|---|
| A01 Broken Access Control | RBAC/ABAC serveur, RLS, FK composites, tests ISO-* et PERM-* |
| A02 Cryptographic Failures | TLS, Argon2id, AES-256-GCM d'enveloppe, gestion de clés, pas d'algorithmes faibles |
| A03 Injection | Prisma paramétré, interdiction `Unsafe`, Zod, moteur d'expressions sans eval, Builder sans SQL |
| A04 Insecure Design | Modèle de menaces, SoD, workflows versionnés, immutabilité paie/audit |
| A05 Security Misconfiguration | Configuration validée au démarrage (Zod sur `process.env`), en-têtes, images durcies |
| A06 Vulnerable Components | Audit dépendances, Renovate, Trivy, SBOM |
| A07 Identification & Authentication Failures | MFA, verrouillage, rotation des refresh tokens, détection de rejeu |
| A08 Software & Data Integrity Failures | Lockfile, CI signée, chaîne d'audit, webhooks signés HMAC |
| A09 Logging & Monitoring Failures | Audit complet, logs structurés, alertes |
| A10 SSRF | Liste blanche des destinations sortantes, refus des IP internes |
