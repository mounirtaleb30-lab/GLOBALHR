# =============================================================================
# GLOBAL HR PLATFORM - installation assistant launcher for Windows (ADR-081)
# (ASCII only: Windows PowerShell 5.1 reads scripts without a BOM as ANSI)
#
#   Windows workstation (full platform in Docker Desktop, https://hr.localhost):
#     powershell -ExecutionPolicy Bypass -File install.ps1
#   Developer workstation (run from a clone of the repository):
#     powershell -ExecutionPolicy Bypass -File infra\installer\install.ps1 -Target dev
#
# The assistant opens in the browser with a one-time access code. It listens on
# 127.0.0.1 only and stops when "Finish" is clicked.
# =============================================================================
param(
  [ValidateSet('local', 'dev')] [string] $Target = 'local',
  [string] $Version = '__GHR_VERSION__',
  [string] $Registry = '__GHR_REGISTRY__',
  [ValidateRange(1024, 65535)] [int] $Port = 8443
)
$ErrorActionPreference = 'Stop'

function Write-Step([string] $Text) { Write-Host "`n== $Text" -ForegroundColor Cyan }
function Test-Command([string] $Name) { $null -ne (Get-Command $Name -ErrorAction SilentlyContinue) }

function New-AccessCode {
  $alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'.ToCharArray()
  $bytes = New-Object byte[] 12
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $chars = $bytes | ForEach-Object { $alphabet[$_ % $alphabet.Length] }
  return ('{0}-{1}-{2}' -f (-join $chars[0..3]), (-join $chars[4..7]), (-join $chars[8..11]))
}

function Install-WithWinget([string] $Id, [string] $Label) {
  if (-not (Test-Command 'winget')) { throw "$Label is missing and winget is unavailable: install $Label manually." }
  $answer = Read-Host "$Label is missing. Install it now with winget? (y/n)"
  if ($answer -notmatch '^[yYoO]') { throw "$Label is required." }
  winget install --id $Id -e --accept-source-agreements --accept-package-agreements
  if ($LASTEXITCODE -ne 0) { throw "winget could not install $Label." }
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}

function Wait-Docker {
  Write-Step 'Docker'
  if (-not (Test-Command 'docker')) {
    Install-WithWinget 'Docker.DockerDesktop' 'Docker Desktop'
    Write-Host 'Docker Desktop installed: start it once (accept the terms), then run this script again.' -ForegroundColor Yellow
    exit 1
  }
  for ($i = 0; $i -lt 60; $i++) {
    docker info --format '{{.ServerVersion}}' 2>$null | Out-Null
    if ($LASTEXITCODE -eq 0) { Write-Host 'Docker engine ready.'; return }
    if ($i -eq 0) {
      $desktop = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
      if (Test-Path $desktop) { Write-Host 'Starting Docker Desktop...'; Start-Process $desktop }
    }
    Start-Sleep -Seconds 5
  }
  throw 'The Docker engine is not responding. Start Docker Desktop, then run this script again.'
}

function Open-WhenReady([string] $Url, [int] $LocalPort) {
  for ($i = 0; $i -lt 120; $i++) {
    try {
      $client = New-Object System.Net.Sockets.TcpClient
      $client.Connect('127.0.0.1', $LocalPort)
      $client.Close()
      Start-Process $Url
      return $true
    } catch { Start-Sleep -Milliseconds 500 }
  }
  return $false
}

if ($Target -eq 'local') {
  if ($Version -like '__*' -or $Registry -like '__*') { throw 'Specify -Version X.Y.Z and -Registry ghcr.io/<owner>.' }
  Wait-Docker
  # Registre `local` : images construites sur la machine (pnpm installer:images)
  $image = if ($Registry -eq 'local') { "ghr/installer:$Version" } else { "$Registry/ghr-installer:$Version" }
  Write-Step "Image $image"
  if ($Registry -ne 'local') { docker pull -q $image 2>$null | Out-Null }
  if ($Registry -ne 'local' -and $LASTEXITCODE -ne 0) {
    $registryHost = $Registry.Split('/')[0]
    Write-Host "Sign in to $registryHost with the user and read token supplied with the licence."
    docker login $registryHost
    if ($LASTEXITCODE -ne 0) { throw 'Registry sign-in refused.' }
    docker pull -q $image
    if ($LASTEXITCODE -ne 0) { throw "Could not download $image." }
  }
  $code = New-AccessCode
  docker rm -f ghr-installer 2>$null | Out-Null
  Write-Step 'Assistant'
  docker run -d --rm --name ghr-installer --read-only --tmpfs /tmp --security-opt no-new-privileges:true `
    -p "127.0.0.1:${Port}:8443" -e "GHR_INSTALLER_CODE=$code" `
    -v //var/run/docker.sock:/var/run/docker.sock -v ghr_installer_state:/state `
    $image --mode local --public-url "http://127.0.0.1:$Port" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Could not start the assistant container.' }
  $url = "http://127.0.0.1:$Port/#code=$code"
  if (-not (Open-WhenReady $url $Port)) { throw 'The assistant did not start: docker logs ghr-installer' }
  Write-Host "Assistant open in the browser: http://127.0.0.1:$Port (access code: $code)"
  Write-Host 'Following its log (Ctrl+C stops following; "Finish" in the browser stops the assistant).'
  docker logs -f ghr-installer
  exit 0
}

# --- Developer workstation -------------------------------------------------------------------
$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
if (-not (Test-Path (Join-Path $root 'pnpm-workspace.yaml'))) { throw 'Run this script from a clone of the repository (infra\installer\install.ps1).' }
Set-Location $root

Write-Step 'Git and Node.js'
if (-not (Test-Command 'git')) { Install-WithWinget 'Git.Git' 'Git' }
$nodeMajor = 0
if (Test-Command 'node') { $nodeMajor = [int]((node --version).TrimStart('v').Split('.')[0]) }
if ($nodeMajor -lt 24) { Install-WithWinget 'OpenJS.NodeJS.LTS' 'Node.js 24' }

Write-Step 'pnpm'
$pnpmVersion = ((Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).packageManager -replace '^pnpm@', '' -replace '\+.*$', '')
if (-not (Test-Command 'pnpm') -or -not ((pnpm --version) -like "$($pnpmVersion.Split('.')[0]).*")) {
  npm install -g "pnpm@$pnpmVersion" --allow-scripts=pnpm
  if ($LASTEXITCODE -ne 0) { throw 'Could not install pnpm.' }
}

Write-Step 'Dependencies and assistant build'
pnpm install --frozen-lockfile
if ($LASTEXITCODE -ne 0) { throw 'pnpm install failed.' }
pnpm --filter @ghr/installer build
if ($LASTEXITCODE -ne 0) { throw 'Assistant build failed.' }

$code = New-AccessCode
$env:GHR_INSTALLER_CODE = $code
$job = Start-Job -ScriptBlock {
  param($u, $p)
  for ($i = 0; $i -lt 120; $i++) {
    try { $c = New-Object System.Net.Sockets.TcpClient; $c.Connect('127.0.0.1', $p); $c.Close(); Start-Process $u; return } catch { Start-Sleep -Milliseconds 500 }
  }
} -ArgumentList "http://127.0.0.1:$Port/#code=$code", $Port
Write-Step "Assistant: http://127.0.0.1:$Port (access code: $code)"
try {
  node apps/installer/dist/main.js --mode dev --host 127.0.0.1 --port $Port
} finally {
  Remove-Item Env:GHR_INSTALLER_CODE -ErrorAction SilentlyContinue
  Remove-Job $job -Force -ErrorAction SilentlyContinue
}
