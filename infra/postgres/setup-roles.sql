-- =============================================================================
-- GLOBAL HR PLATFORM — Initialisation des rôles et bases PostgreSQL
-- Exécuté par un SUPERUSER (ex. postgres) via infra/scripts/db-setup.(ps1|sh), ou par
-- l'administrateur d'un service managé (CREATEROLE + CREATEDB + BYPASSRLS, ex. avnadmin).
-- Idempotent : peut être relancé sans risque (met à jour les mots de passe).
-- NOSUPERUSER n'est pas écrit (interdit à un non-superutilisateur) : il est VÉRIFIÉ en fin
-- de script, qui échoue si un rôle ghr_* a été promu superutilisateur.
--
-- Variables psql attendues : owner_pw, app_pw, worker_pw, platform_pw, backup_pw
-- Voir docs/04-architecture-multi-tenant.md §4 (rôles PostgreSQL)
-- =============================================================================
\set ON_ERROR_STOP on

-- Propriétaire des objets : exécute les migrations (DDL). Pas de BYPASSRLS.
SELECT 'CREATE ROLE ghr_owner'
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ghr_owner') \gexec
ALTER ROLE ghr_owner WITH LOGIN CREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD :'owner_pw';

-- Rôle applicatif (API + worker) : DML uniquement, soumis à la RLS.
SELECT 'CREATE ROLE ghr_app'
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ghr_app') \gexec
ALTER ROLE ghr_app WITH LOGIN NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD :'app_pw';

-- Rôle du worker : comme ghr_app (RLS), plus une politique dédiée lui permettant de relayer
-- la table outbox_events de tous les tenants (aucun autre accès inter-tenant).
SELECT 'CREATE ROLE ghr_worker'
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ghr_worker') \gexec
ALTER ROLE ghr_worker WITH LOGIN NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD :'worker_pw';

-- Rôle du module SuperAdmin (API, espace plateforme) : DML sur le schéma platform ;
-- dans le schéma public, uniquement les tables d'identité nécessaires au provisioning
-- (utilisateurs, rôles, politiques, invitations) — AUCUN accès aux données RH.
SELECT 'CREATE ROLE ghr_platform'
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ghr_platform') \gexec
ALTER ROLE ghr_platform WITH LOGIN NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD :'platform_pw';

-- Rôle de sauvegarde : lecture seule de TOUTES les données (BYPASSRLS indispensable,
-- la RLS étant forcée même pour le propriétaire). Identifiants distincts, jamais utilisés
-- par l'application. Voir infra/scripts/backup.(ps1|sh).
SELECT 'CREATE ROLE ghr_backup'
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ghr_backup') \gexec
ALTER ROLE ghr_backup WITH LOGIN NOCREATEDB NOCREATEROLE BYPASSRLS PASSWORD :'backup_pw';
-- Service managé (Aiven, RDS…) : l'administrateur fourni n'est pas superutilisateur et ne
-- peut pas toujours accorder pg_read_all_data ; la sauvegarde logique repose alors sur les
-- sauvegardes du fournisseur (avertissement explicite, rien n'est accordé en silence).
DO $$
BEGIN
  GRANT pg_read_all_data TO ghr_backup;
EXCEPTION WHEN insufficient_privilege THEN
  RAISE WARNING 'pg_read_all_data non accordé à ghr_backup (droits insuffisants sur ce serveur) : infra/scripts/backup indisponible, utilisez les sauvegardes du fournisseur.';
END
$$;

-- Administrateur non superutilisateur (service managé) : il doit pouvoir endosser ghr_owner
-- pour lui attribuer les bases (PostgreSQL 16+). Sans effet pour un superutilisateur.
SELECT format('GRANT ghr_owner TO %I WITH INHERIT FALSE, SET TRUE', current_user)
WHERE NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user)
  AND NOT pg_has_role(current_user, 'ghr_owner', 'SET') \gexec

-- Bases : développement, tests automatisés, base « shadow » pour prisma migrate dev
SELECT 'CREATE DATABASE ghr_dev OWNER ghr_owner ENCODING ''UTF8'' TEMPLATE template0'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'ghr_dev') \gexec
SELECT 'CREATE DATABASE ghr_test OWNER ghr_owner ENCODING ''UTF8'' TEMPLATE template0'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'ghr_test') \gexec
SELECT 'CREATE DATABASE ghr_shadow OWNER ghr_owner ENCODING ''UTF8'' TEMPLATE template0'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'ghr_shadow') \gexec

-- Personne d'autre que les rôles prévus ne se connecte aux bases applicatives
REVOKE ALL ON DATABASE ghr_dev, ghr_test, ghr_shadow FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE ghr_dev, ghr_test TO ghr_app, ghr_worker, ghr_platform;
GRANT CONNECT ON DATABASE ghr_dev, ghr_test TO ghr_backup;
GRANT ALL ON DATABASE ghr_dev, ghr_test, ghr_shadow TO ghr_owner;

-- Garde-fou : aucun rôle applicatif n'est superutilisateur (la RLS ne s'appliquerait plus)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname LIKE 'ghr\_%' AND rolsuper) THEN
    RAISE EXCEPTION 'Un rôle ghr_* est SUPERUSER : retirez cet attribut (ALTER ROLE … NOSUPERUSER).';
  END IF;
END
$$;
