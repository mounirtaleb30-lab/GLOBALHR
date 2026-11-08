<#
.SYNOPSIS
  Initialise PostgreSQL (rôles ghr_owner / ghr_app, bases ghr_dev / ghr_test / ghr_shadow)
  et crée le fichier .env avec des mots de passe aléatoires s'il n'existe pas.

.DESCRIPTION
  Le mot de passe du superutilisateur PostgreSQL n'est JAMAIS écrit sur disque :
  il est lu depuis la variable d'environnement PGPASSWORD (ou -SuperUserPassword).
  Le script est idempotent.

.EXAMPLE
  $env:PGPASSWORD = '<mot de passe postgres>'
  .\infra\scripts\db-setup.ps1

.EXAMPLE
  # Service managé (ex. Aiven) : administrateur non superutilisateur, TLS obligatoire.
  # psql ne sait pas vérifier le nom d'hôte des certificats Aiven (SAN IPv6) : verify-ca ici ;
  # l'application (Node) utilise verify-full via les URL de .env.
  $env:PGPASSWORD = '<mot de passe avnadmin>'
  .\infra\scripts\db-setup.ps1 -PgHost <hôte> -Port <port> -SuperUser avnadmin `
    -AdminDatabase defaultdb -SslMode verify-ca -SslRootCert .certs\aiven-ca.pem
#>
[CmdletBinding()]
param(
  [string]$PgHost = 'localhost',
  [int]$Port = 5432,
  [string]$SuperUser = 'postgres',
  [string]$SuperUserPassword = $env:PGPASSWORD,
  [string]$PgBin = '',
  # Base de connexion de l'administrateur (postgres en local, defaultdb chez Aiven)
  [string]$AdminDatabase = 'postgres',
  # TLS (service managé) : disable | require | verify-ca | verify-full
  [string]$SslMode = '',
  [string]$SslRootCert = ''
)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\lib\common.ps1"
$root = Get-RepoRoot
$envFile = Join-Path $root '.env'
$envExample = Join-Path $root '.env.example'

function New-RandomSecret([int]$Length = 32) {
  $chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'.ToCharArray()
  $bytes = New-Object byte[] $Length
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  -join ($bytes | ForEach-Object { $chars[$_ % $chars.Length] })
}

if (-not $SuperUserPassword) {
  throw "Définissez `$env:PGPASSWORD (mot de passe du superutilisateur '$SuperUser') avant de lancer ce script."
}

$psql = Find-PgTool 'psql' $PgBin
Write-Host "psql : $psql"

# 1. Fichier .env : créé une seule fois (secrets aléatoires) ; s'il existe, seules les
#    variables manquantes (ajoutées dans .env.example depuis) y sont ajoutées.
$utf8 = New-Object System.Text.UTF8Encoding($false)
$secrets = @{}
foreach ($k in 'GHR_OWNER_PASSWORD', 'GHR_APP_PASSWORD', 'GHR_WORKER_PASSWORD', 'GHR_PLATFORM_PASSWORD', 'GHR_BACKUP_PASSWORD') {
  $existing = if (Test-Path $envFile) { Get-EnvValue $envFile $k } else { $null }
  $secrets[$k] = if ($existing) { $existing } else { New-RandomSecret }
}
function Expand-Template([string]$Text) {
  foreach ($k in $secrets.Keys) { $Text = $Text.Replace("__${k}__", $secrets[$k]) }
  $Text.Replace('__PG_HOST__', $PgHost).Replace('__PG_PORT__', "$Port")
}

if (-not (Test-Path $envFile)) {
  Write-Host "Création de .env à partir de .env.example (secrets aléatoires)…"
  [System.IO.File]::WriteAllText($envFile, (Expand-Template (Get-Content $envExample -Raw)), $utf8)
} else {
  $added = @()
  foreach ($line in Get-Content $envExample) {
    if ($line -match '^\s*([A-Z0-9_]+)\s*=') {
      $key = $Matches[1]
      if ($null -eq (Get-EnvValue $envFile $key)) {
        [System.IO.File]::AppendAllText($envFile, (Expand-Template $line) + "`n", $utf8)
        $added += $key
      }
    }
  }
  if ($added.Count) { Write-Host ".env complété : $($added -join ', ')" } else { Write-Host ".env existant conservé." }
}

$ownerPw = Get-EnvValue $envFile 'GHR_OWNER_PASSWORD'
$appPw = Get-EnvValue $envFile 'GHR_APP_PASSWORD'
$workerPw = Get-EnvValue $envFile 'GHR_WORKER_PASSWORD'
$backupPw = Get-EnvValue $envFile 'GHR_BACKUP_PASSWORD'
$platformPw = Get-EnvValue $envFile 'GHR_PLATFORM_PASSWORD'
if (-not $ownerPw -or -not $appPw -or -not $workerPw -or -not $backupPw -or -not $platformPw) { throw "Mots de passe des rôles absents de .env" }

# 2. Rôles et bases
$env:PGPASSWORD = $SuperUserPassword
if ($SslMode) { $env:PGSSLMODE = $SslMode }
if ($SslRootCert) { $env:PGSSLROOTCERT = (Resolve-Path $SslRootCert).Path }
& $psql -h $PgHost -p $Port -U $SuperUser -d $AdminDatabase -q `
  -v "owner_pw=$ownerPw" -v "app_pw=$appPw" -v "worker_pw=$workerPw" -v "backup_pw=$backupPw" -v "platform_pw=$platformPw" `
  -f (Join-Path $root 'infra\postgres\setup-roles.sql')
if ($LASTEXITCODE -ne 0) { throw "Échec de l'initialisation PostgreSQL (code $LASTEXITCODE)" }

Write-Host "PostgreSQL initialisé : rôles ghr_owner / ghr_app / ghr_worker / ghr_platform / ghr_backup, bases ghr_dev / ghr_test / ghr_shadow." -ForegroundColor Green
# 3. Secrets applicatifs (clé de signature JWT, clé de chiffrement) : générés s'ils manquent
& node (Join-Path $root 'infra\scripts\generate-secrets.mjs') $envFile
if ($LASTEXITCODE -ne 0) { throw 'Échec de la génération des secrets applicatifs' }

Write-Host "Étape suivante : pnpm db:migrate ; pnpm db:seed"
