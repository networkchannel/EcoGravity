param(
  [ValidateSet('antigravity', 'claude', 'codex', 'all')]
  [string]$Target = 'antigravity',
  [switch]$Build,
  [switch]$Update,
  [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Repo = 'networkchannel/EcoGravity'
$repoRoot = $PSScriptRoot
$isLocalRepo = -not [string]::IsNullOrWhiteSpace($repoRoot) -and (Test-Path (Join-Path $repoRoot 'plugin.json'))

function Test-DotNetDesktop8 {
  try {
    $out = & dotnet --list-runtimes 2>$null
    return ($out -match 'Microsoft\.WindowsDesktop\.App 8\.')
  } catch { return $false }
}

function Install-Remote {
  Write-Host '=== EcoGravity — Installation publique Windows x64 ===' -ForegroundColor Cyan
  if ($PSVersionTable.PSVersion.Major -lt 5) {
    throw 'PowerShell 5.0 ou supérieur est requis.'
  }

  $winget = Get-Command winget -ErrorAction SilentlyContinue
  if (-not (Test-DotNetDesktop8)) {
    Write-Host 'Runtime .NET Desktop 8 manquant...' -ForegroundColor Yellow
    if ($winget) {
      & winget install --id Microsoft.DotNet.DesktopRuntime.8 -e --accept-source-agreements --accept-package-agreements
      if ($LASTEXITCODE -ne 0) { Write-Host 'Installe .NET Desktop Runtime 8 depuis https://dotnet.microsoft.com/download/dotnet/8.0' -ForegroundColor Yellow }
    } else {
      Write-Host 'Installe .NET Desktop Runtime 8 depuis https://dotnet.microsoft.com/download/dotnet/8.0' -ForegroundColor Yellow
    }
  }

  if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Host 'Node.js LTS manquant...' -ForegroundColor Yellow
    if ($winget) {
      & winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
    } else {
      Write-Host 'Installe Node.js LTS depuis https://nodejs.org/' -ForegroundColor Yellow
    }
  }

  $tmpExe = Join-Path $env:TEMP 'EcoGravity-Setup.exe'
  $exeUrl = "https://github.com/$Repo/releases/latest/download/AutoCompact.exe"
  $shaUrl = "https://github.com/$Repo/releases/latest/download/AutoCompact.exe.sha256"

  Write-Host 'Téléchargement de EcoGravity (AutoCompact.exe)...'
  Invoke-WebRequest -Uri $exeUrl -OutFile $tmpExe -UseBasicParsing

  try {
    $expected = ((Invoke-WebRequest -Uri $shaUrl -UseBasicParsing).Content.Trim() -split '\s+')[0].ToLowerInvariant()
    $actual = (Get-FileHash -Path $tmpExe -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($expected -and $actual -ne $expected) {
      Remove-Item $tmpExe -Force -ErrorAction SilentlyContinue
      throw 'Vérification SHA-256 échouée ! Téléchargement annulé.'
    }
    Write-Host 'Signature SHA-256 vérifiée.' -ForegroundColor Green
  } catch {
    Write-Host "Avertissement SHA-256 : $($_.Exception.Message)" -ForegroundColor Yellow
  }

  Write-Host 'Ouverture du configurateur EcoGravity...' -ForegroundColor Green
  Start-Process -FilePath $tmpExe -ArgumentList '--show'
}

if (-not $isLocalRepo) {
  if ($Target -ne 'antigravity') {
    throw "Pour installer -Target $Target, clone d'abord le dépôt : git clone https://github.com/$Repo.git ; cd EcoGravity ; .\install.ps1 -Target $Target"
  }
  Install-Remote
  return
}

if ($Target -in @('claude', 'codex', 'all')) {
  $subArgs = @{}
  if ($Uninstall) { $subArgs['Uninstall'] = $true }
  if ($Target -in @('claude', 'all')) {
    & (Join-Path $repoRoot 'adapters\claude-code\install.ps1') @subArgs
  }
  if ($Target -in @('codex', 'all')) {
    & (Join-Path $repoRoot 'adapters\codex\install.ps1') @subArgs
  }
  if ($Target -ne 'all' -or $Uninstall) { return }
}

$targetDir = Join-Path $env:USERPROFILE '.gemini\config\plugins\autocompact'

if ($Update) {
  if (-not (Test-Path (Join-Path $repoRoot '.git'))) {
    throw "Ce dossier n'est pas un dépôt Git : impossible de lancer -Update."
  }
  Write-Host 'Mise à jour depuis GitHub...'
  git -C $repoRoot pull --ff-only
  if ($LASTEXITCODE -ne 0) { throw "Échec de git pull --ff-only ($LASTEXITCODE)." }
}

if ($Build) {
  Write-Host 'Compilation du launcher autonome Windows...'
  $outDir = Join-Path $env:TEMP 'ecogravity_build'
  if (Test-Path $outDir) { Remove-Item $outDir -Recurse -Force }
  dotnet publish (Join-Path $repoRoot 'launcher\AutoCompact.csproj') -c Release -r win-x64 --no-self-contained -p:PublishSingleFile=true -o $outDir
  if ($LASTEXITCODE -ne 0) { throw "Échec de compilation ($LASTEXITCODE)." }
  Copy-Item (Join-Path $outDir 'AutoCompact.exe') (Join-Path $repoRoot 'AutoCompact.exe') -Force
  Remove-Item $outDir -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host 'Arrêt éventuel de AutoCompact.exe...'
Get-Process -Name AutoCompact -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Milliseconds 500

New-Item -ItemType Directory -Path $targetDir -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $targetDir 'scripts') -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $targetDir 'sidecars\panel') -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $targetDir 'assets') -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $targetDir 'agents') -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $targetDir 'skills\cosmic') -Force | Out-Null

# Copie sans écraser mcp_config.json, rules/ ni les autres agents existants
foreach ($f in @('plugin.json', 'hooks.json', 'notice.cjs', 'AutoCompact.exe')) {
  Copy-Item (Join-Path $repoRoot $f) (Join-Path $targetDir $f) -Force
}
Copy-Item (Join-Path $repoRoot 'scripts\*') (Join-Path $targetDir 'scripts') -Force
Copy-Item (Join-Path $repoRoot 'sidecars\panel\*') (Join-Path $targetDir 'sidecars\panel') -Force
Copy-Item (Join-Path $repoRoot 'assets\*') (Join-Path $targetDir 'assets') -Force
Copy-Item (Join-Path $repoRoot 'agents\cosmic.md') (Join-Path $targetDir 'agents\cosmic.md') -Force
Copy-Item (Join-Path $repoRoot 'skills\cosmic\*') (Join-Path $targetDir 'skills\cosmic') -Force

$exePath = Join-Path $targetDir 'AutoCompact.exe'
if (Test-Path $exePath) {
  Start-Process -FilePath $exePath -ArgumentList '--tray'
}

Write-Host "EcoGravity installé dans : $targetDir"
Write-Host 'Le panneau et les hooks se rechargent automatiquement (ou recharge Antigravity si première installation).'
