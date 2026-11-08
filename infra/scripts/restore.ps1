<#
.SYNOPSIS
  Restaure une sauvegarde produite par backup.ps1 dans une base PostgreSQL.

.DESCRIPTION
  Opération d'ADMINISTRATION exécutée avec un superutilisateur (mot de passe lu depuis
  PGPASSWORD, jamais stocké) : la RLS étant forcée même pour le propriétaire des tables,
  seul un rôle qui la contourne peut réinsérer les données de tous les tenants.

  Étapes : vérification SHA-256 → création de la base cible (propriétaire ghr_owner) →
  pg_restore (propriétaires et privilèges conservés) → droits de connexion → contrôle.

  Par sécurité, la base cible ne doit pas exister, sauf -Force (elle est alors SUPPRIMÉE).

.EXAMPLE
  $env:PGPASSWORD = '<mot de passe postgres>'
  .\infra\scripts\restore.ps1 -BackupFile .\backups\ghr_dev_20261105_210000.dump -TargetDatabase ghr_restore
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$BackupFile,
  [Parameter(Mandatory)][ValidatePattern('^[a-z_][a-z0-9_]{0,62}$')][string]$TargetDatabase,
  [string]$PgHost = 'localhost',
  [int]$Port = 5432,
  [string]$SuperUser = 'postgres',
  [string]$PgBin = '',
  [switch]$Force
)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\lib\common.ps1"

if (-not $env:PGPASSWORD) { throw "Définissez `$env:PGPASSWORD (mot de passe du superutilisateur '$SuperUser')." }
if (-not (Test-Path $BackupFile)) { throw "Fichier introuvable : $BackupFile" }
$BackupFile = (Resolve-Path $BackupFile).Path

# 1. Intégrité
$shaFile = "$BackupFile.sha256"
if (Test-Path $shaFile) {
  $expected = ((Get-Content $shaFile -Raw).Trim() -split '\s+')[0]
  $actual = Get-FileSha256 $BackupFile
  if ($expected -ne $actual) { throw "Empreinte SHA-256 invalide : la sauvegarde est altérée ou incomplète." }
  Write-Host 'Empreinte SHA-256 vérifiée.'
} else {
  Write-Warning "Aucun fichier .sha256 : intégrité non vérifiée."
}

$psql = Find-PgTool 'psql' $PgBin
$pgRestore = Find-PgTool 'pg_restore' $PgBin
$conn = @('--host', $PgHost, '--port', $Port, '--username', $SuperUser, '--no-password')

function Invoke-Psql([string]$Database, [string]$Sql) {
  & $psql @conn --dbname $Database -v ON_ERROR_STOP=1 -qAt -c $Sql
  if ($LASTEXITCODE -ne 0) { throw "psql a échoué : $Sql" }
}

# 2. Base cible
$exists = Invoke-Psql 'postgres' "SELECT 1 FROM pg_database WHERE datname = '$TargetDatabase'"
if ($exists -eq '1') {
  if (-not $Force) { throw "La base '$TargetDatabase' existe déjà. Utilisez -Force pour la REMPLACER." }
  Write-Warning "Suppression de la base existante '$TargetDatabase'…"
  Invoke-Psql 'postgres' "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$TargetDatabase' AND pid <> pg_backend_pid()" | Out-Null
  Invoke-Psql 'postgres' "DROP DATABASE `"$TargetDatabase`""
}
Invoke-Psql 'postgres' "CREATE DATABASE `"$TargetDatabase`" OWNER ghr_owner ENCODING 'UTF8' TEMPLATE template0"

# 3. Restauration (pg_dump suppose le schéma public existant : on le rattache au propriétaire)
Invoke-Psql $TargetDatabase 'ALTER SCHEMA public OWNER TO ghr_owner'
Write-Host "Restauration dans '$TargetDatabase'…"
& $pgRestore @conn --dbname $TargetDatabase --exit-on-error $BackupFile
if ($LASTEXITCODE -ne 0) { throw "pg_restore a échoué (code $LASTEXITCODE)" }

# 4. Droits de connexion (niveau base, non inclus dans une sauvegarde de base unique)
Invoke-Psql 'postgres' "REVOKE ALL ON DATABASE `"$TargetDatabase`" FROM PUBLIC; GRANT CONNECT, TEMPORARY ON DATABASE `"$TargetDatabase`" TO ghr_app, ghr_worker; GRANT CONNECT ON DATABASE `"$TargetDatabase`" TO ghr_backup"

# 5. Contrôle (superutilisateur : la RLS ne filtre pas)
# (SQL en ASCII : PowerShell 5.1 transmet les arguments natifs dans la page de codes ANSI)
$counts = (Invoke-Psql $TargetDatabase "SELECT (SELECT count(*) FROM platform.tenants) || '|' || (SELECT count(*) FROM public.companies) || '|' || (SELECT count(*) FROM public.audit_logs) || '|' || (SELECT max(migration_name) FROM public._prisma_migrations)") -split '\|'
Write-Host ("Restauration terminée : {0} tenants, {1} sociétés, {2} entrées d'audit, dernière migration {3}" -f $counts) -ForegroundColor Green
