-- =============================================================================
-- GLOBAL HR PLATFORM — Initialisation des rôles et bases PostgreSQL
-- Exécuté par un SUPERUSER (ex. postgres) via infra/scripts/db-setup.(ps1|sh)
-- Idempotent : peut être relancé sans risque (met à jour les mots de passe).
--
-- Variables psql attendues : owner_pw, app_pw, worker_pw, platform_pw, backup_pw
-- Voir docs/04-architecture-multi-tenant.md §4 (rôles PostgreSQL)
-- =============================================================================
\set ON_ERROR_STOP on

-- Propriétaire des objets : exécute les migrations (DDL). Pas de BYPASSRLS.
SELECT 'CREATE ROLE ghr_owner'
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ghr_owner') \gexec
ALTER ROLE ghr_owner WITH LOGIN CREATEDB NOSUPERUSER NOCREATEROLE NOBYPASSRLS PASSWORD :'owner_pw';

-- Rôle applicatif (API + worker) : DML uniquement, soumis à la RLS.
SELECT 'CREATE ROLE ghr_app'
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ghr_app') \gexec
ALTER ROLE ghr_app WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD :'app_pw';

-- Rôle du worker : comme ghr_app (RLS), plus une politique dédiée lui permettant de relayer
-- la table outbox_events de tous les tenants (aucun autre accès inter-tenant).
SELECT 'CREATE ROLE ghr_worker'
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ghr_worker') \gexec
ALTER ROLE ghr_worker WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD :'worker_pw';

-- Rôle du module SuperAdmin (API, espace plateforme) : DML sur le schéma platform ;
-- dans le schéma public, uniquement les tables d'identité nécessaires au provisioning
-- (utilisateurs, rôles, politiques, invitations) — AUCUN accès aux données RH.
SELECT 'CREATE ROLE ghr_platform'
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ghr_platform') \gexec
ALTER ROLE ghr_platform WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD :'platform_pw';

-- Rôle de sauvegarde : lecture seule de TOUTES les données (BYPASSRLS indispensable,
-- la RLS étant forcée même pour le propriétaire). Identifiants distincts, jamais utilisés
-- par l'application. Voir infra/scripts/backup.(ps1|sh).
SELECT 'CREATE ROLE ghr_backup'
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ghr_backup') \gexec
ALTER ROLE ghr_backup WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS PASSWORD :'backup_pw';
GRANT pg_read_all_data TO ghr_backup;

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
