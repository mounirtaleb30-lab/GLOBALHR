# Fonctions partagées par les scripts d'exploitation PowerShell (dot-source : . "$PSScriptRoot\lib\common.ps1")

function Get-RepoRoot {
  (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
}

function Find-PgTool {
  param([Parameter(Mandatory)][string]$Name, [string]$Hint = '')
  if ($Hint -and (Test-Path (Join-Path $Hint "$Name.exe"))) { return (Join-Path $Hint "$Name.exe") }
  $cmd = Get-Command $Name -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  $candidates = Get-ChildItem 'C:\Program Files\PostgreSQL' -Directory -ErrorAction SilentlyContinue |
    Sort-Object { [int]($_.Name -replace '\D', '0') } -Descending
  foreach ($c in $candidates) {
    $p = Join-Path $c.FullName "bin\$Name.exe"
    if (Test-Path $p) { return $p }
  }
  throw "$Name introuvable. Indiquez le dossier bin de PostgreSQL avec -PgBin."
}

function Get-EnvValue {
  param([Parameter(Mandatory)][string]$File, [Parameter(Mandatory)][string]$Key)
  if (Test-Path $File) {
    $line = Get-Content $File | Where-Object { $_ -match "^\s*$Key\s*=" } | Select-Object -First 1
    if ($line) { return ($line -split '=', 2)[1].Trim() }
  }
  # Secret deplace dans le coffre local chiffre (ADR-080) : lu a la demande, jamais affiche
  $root = Split-Path -Parent $File
  $vault = Join-Path $root '.secrets\vault.json'
  if (Test-Path $vault) {
    $value = & node (Join-Path $root 'infra\scripts\secrets.mjs') get $Key 2>$null
    if ($LASTEXITCODE -eq 0 -and $value) { return ([string]$value).Trim() }
  }
  return $null
}

# Décompose une URL postgresql:// en paramètres libpq (le mot de passe ira dans PGPASSWORD,
# jamais sur la ligne de commande où il serait visible dans la liste des processus)
function ConvertFrom-PgUrl {
  param([Parameter(Mandatory)][string]$Url)
  $u = [Uri]$Url
  $userInfo = $u.UserInfo -split ':', 2
  [pscustomobject]@{
    Host     = $u.Host
    Port     = if ($u.Port -gt 0) { $u.Port } else { 5432 }
    User     = [Uri]::UnescapeDataString($userInfo[0])
    Password = if ($userInfo.Count -gt 1) { [Uri]::UnescapeDataString($userInfo[1]) } else { '' }
    Database = $u.AbsolutePath.TrimStart('/')
  }
}

function Get-FileSha256([string]$Path) {
  (Get-FileHash -Algorithm SHA256 -Path $Path).Hash.ToLowerInvariant()
}
