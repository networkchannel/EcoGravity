param(
  [switch]$Build,
  [switch]$Update
)

$ErrorActionPreference = 'Stop'
$repoRoot = $PSScriptRoot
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
  Write-Host 'Compilation du launcher Windows...'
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

# Copie sans écraser mcp_config.json, rules/ ni agents/ existants
foreach ($f in @('plugin.json', 'hooks.json', 'notice.cjs', 'AutoCompact.exe')) {
  Copy-Item (Join-Path $repoRoot $f) (Join-Path $targetDir $f) -Force
}
Copy-Item (Join-Path $repoRoot 'scripts\*') (Join-Path $targetDir 'scripts') -Force
Copy-Item (Join-Path $repoRoot 'sidecars\panel\*') (Join-Path $targetDir 'sidecars\panel') -Force

$exePath = Join-Path $targetDir 'AutoCompact.exe'
if (Test-Path $exePath) {
  Start-Process -FilePath $exePath -ArgumentList '--tray'
}

Write-Host "EcoGravity installé dans : $targetDir"
Write-Host 'Recharge Antigravity pour charger ou actualiser le plugin.'
