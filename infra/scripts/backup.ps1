<#
.SYNOPSIS
  Sauvegarde PostgreSQL (format custom compressé) + empreinte SHA-256 + rotation.

.DESCRIPTION
  Utilise le rôle ghr_backup (lecture seule, BYPASSRLS) défini par BACKUP_DATABASE_URL.
  La sauvegarde inclut schéma, données, propriétaires et privilèges.

  AVERTISSEMENT : le fichier produit N'EST PAS chiffré. Il contient des données
  personnelles : stockez-le sur un volume chiffré (BitLocker / LUKS) avec accès restreint.
  Le chiffrement intégré des sauvegardes est planifié en Phase 8 (docs/07 §5.1).

.EXAMPLE
  .\infra\scripts\backup.ps1
  .\infra\scripts\backup.ps1 -RetentionDays 30 -OutputDir D:\backups\ghr
#>
[CmdletBinding()]
param(
  [string]$DatabaseUrl = '',
  [string]$OutputDir = '',
  [int]$RetentionDays = -1,
  [string]$PgBin = ''
)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\lib\common.ps1"
$root = Get-RepoRoot
$envFile = Join-Path $root '.env'

if (-not $DatabaseUrl) { $DatabaseUrl = if ($env:BACKUP_DATABASE_URL) { $env:BACKUP_DATABASE_URL } else { Get-EnvValue $envFile 'BACKUP_DATABASE_URL' } }
if (-not $DatabaseUrl) { throw 'BACKUP_DATABASE_URL non défini (.env ou variable d''environnement).' }
if (-not $OutputDir) { $OutputDir = Get-EnvValue $envFile 'BACKUP_DIR'; if (-not $OutputDir) { $OutputDir = 'backups' } }
if (-not [IO.Path]::IsPathRooted($OutputDir)) { $OutputDir = Join-Path $root $OutputDir }
if ($RetentionDays -lt 0) { $r = Get-EnvValue $envFile 'BACKUP_RETENTION_DAYS'; $RetentionDays = if ($r) { [int]$r } else { 14 } }

$db = ConvertFrom-PgUrl $DatabaseUrl
$pgDump = Find-PgTool 'pg_dump' $PgBin
New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null

$stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
$file = Join-Path $OutputDir "$($db.Database)_$stamp.dump"

Write-Host "Sauvegarde de '$($db.Database)' sur $($db.Host):$($db.Port) (rôle $($db.User))…"
$env:PGPASSWORD = $db.Password
try {
  & $pgDump --host $db.Host --port $db.Port --username $db.User --dbname $db.Database `
    --format=custom --compress=6 --file $file --no-password
  if ($LASTEXITCODE -ne 0) { throw "pg_dump a échoué (code $LASTEXITCODE)" }
} finally {
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}

$hash = Get-FileSha256 $file
Set-Content -Path "$file.sha256" -Value "$hash  $(Split-Path $file -Leaf)" -Encoding ascii
$sizeMb = [math]::Round((Get-Item $file).Length / 1MB, 2)
Write-Host "OK : $file ($sizeMb Mo) — SHA-256 $hash" -ForegroundColor Green
Write-Warning 'Sauvegarde NON chiffrée : conservez-la sur un volume chiffré à accès restreint.'

# Rotation : suppression des sauvegardes plus anciennes que la rétention
if ($RetentionDays -gt 0) {
  $limit = (Get-Date).AddDays(-$RetentionDays)
  Get-ChildItem $OutputDir -Filter "$($db.Database)_*.dump" |
    Where-Object { $_.LastWriteTime -lt $limit } |
    ForEach-Object {
      Remove-Item $_.FullName, "$($_.FullName).sha256" -Force -ErrorAction SilentlyContinue
      Write-Host "Rotation : $($_.Name) supprimée (> $RetentionDays jours)"
    }
}
