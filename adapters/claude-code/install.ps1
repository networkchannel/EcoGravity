param(
  [switch]$Uninstall,
  [switch]$NoStatusLine
)

$ErrorActionPreference = 'Stop'
$adapterDir = $PSScriptRoot
$repoRoot = Split-Path (Split-Path $adapterDir -Parent) -Parent
$claudeDir = Join-Path $env:USERPROFILE '.claude'
$ecoDir = Join-Path $claudeDir 'ecogravity'
$settingsPath = Join-Path $claudeDir 'settings.json'

function Read-Settings {
  if (Test-Path $settingsPath) {
    try {
      return (Get-Content $settingsPath -Raw -Encoding UTF8 | ConvertFrom-Json)
    } catch {
      throw "Impossible de parser $settingsPath — correction manuelle requise."
    }
  }
  return [PSCustomObject]@{}
}

function Save-Settings($obj) {
  New-Item -ItemType Directory -Path $claudeDir -Force | Out-Null
  if (Test-Path $settingsPath) {
    Copy-Item $settingsPath "$settingsPath.bak" -Force
  }
  $json = $obj | ConvertTo-Json -Depth 20
  [System.IO.File]::WriteAllText($settingsPath, $json + "`n", (New-Object System.Text.UTF8Encoding($false)))
}

if ($Uninstall) {
  Write-Host 'Désinstallation de EcoGravity pour Claude Code...' -ForegroundColor Yellow
  if (Get-Command claude -ErrorAction SilentlyContinue) {
    & claude plugin uninstall ecogravity@ecogravity 2>$null | Out-Null
  }
  if (Test-Path $settingsPath) {
    $s = Read-Settings
    if ($s.PSObject.Properties['statusLine'] -and $s.statusLine.command -match 'ecogravity') {
      $s.PSObject.Properties.Remove('statusLine')
    }
    if ($s.PSObject.Properties['hooks']) {
      foreach ($prop in @($s.hooks.PSObject.Properties)) {
        $kept = @($prop.Value | Where-Object {
          ($_.hooks | ConvertTo-Json -Compress) -notmatch 'ecogravity'
        })
        if ($kept.Count -eq 0) { $s.hooks.PSObject.Properties.Remove($prop.Name) }
        else { $s.hooks.($prop.Name) = $kept }
      }
      if (@($s.hooks.PSObject.Properties).Count -eq 0) {
        $s.PSObject.Properties.Remove('hooks')
      }
    }
    Save-Settings $s
  }
  if (Test-Path $ecoDir) { Remove-Item $ecoDir -Recurse -Force }
  Write-Host 'EcoGravity retiré de Claude Code.' -ForegroundColor Green
  return
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw 'Node.js est requis pour exécuter les hooks EcoGravity.'
}

New-Item -ItemType Directory -Path (Join-Path $ecoDir 'scripts') -Force | Out-Null
Copy-Item (Join-Path $adapterDir 'scripts\*') (Join-Path $ecoDir 'scripts') -Force

# Tente l'installation officielle via le marketplace local Claude Code
$pluginInstalled = $false
if (Get-Command claude -ErrorAction SilentlyContinue) {
  try {
    & claude plugin marketplace add $repoRoot 2>&1 | Out-Null
    if ($LASTEXITCODE -eq 0) {
      & claude plugin install ecogravity@ecogravity 2>&1 | Out-Null
      if ($LASTEXITCODE -eq 0) {
        $pluginInstalled = $true
        Write-Host 'Plugin ecogravity@ecogravity installé via claude plugin.' -ForegroundColor Green
      }
    }
  } catch {
    $pluginInstalled = $false
  }
}

$s = Read-Settings

# Fallback propre : fusion des hooks dans settings.json si le plugin CLI n'a pas pu s'installer
if (-not $pluginInstalled) {
  Write-Host 'Fallback : enregistrement direct des hooks dans ~/.claude/settings.json...' -ForegroundColor Yellow
  $hooksTemplate = Get-Content (Join-Path $adapterDir 'hooks\hooks.json') -Raw -Encoding UTF8
  $escEco = ($ecoDir -replace '\\', '/')
  $resolved = $hooksTemplate -replace '\$\{CLAUDE_PLUGIN_ROOT\}', $escEco | ConvertFrom-Json
  if (-not $s.PSObject.Properties['hooks']) {
    $s | Add-Member -NotePropertyName 'hooks' -NotePropertyValue ([PSCustomObject]@{})
  }
  foreach ($evt in $resolved.hooks.PSObject.Properties) {
    $existing = @()
    if ($s.hooks.PSObject.Properties[$evt.Name]) {
      $existing = @($s.hooks.($evt.Name) | Where-Object {
        ($_.hooks | ConvertTo-Json -Compress) -notmatch 'ecogravity'
      })
    }
    $merged = @($existing) + @($evt.Value)
    if ($s.hooks.PSObject.Properties[$evt.Name]) { $s.hooks.($evt.Name) = $merged }
    else { $s.hooks | Add-Member -NotePropertyName $evt.Name -NotePropertyValue $merged }
  }
  # Copie aussi les skills et agents en fallback local
  foreach ($sub in @('agents', 'skills')) {
    $dst = Join-Path $claudeDir $sub
    New-Item -ItemType Directory -Path $dst -Force | Out-Null
    Copy-Item (Join-Path $adapterDir "$sub\*") $dst -Recurse -Force
  }
}

if (-not $NoStatusLine) {
  $statusScript = ((Join-Path $ecoDir 'scripts\eco-statusline.mjs') -replace '\\', '/')
  $slObj = [PSCustomObject]@{
    type = 'command'
    command = "node `"$statusScript`""
    refreshInterval = 5
  }
  if ($s.PSObject.Properties['statusLine']) { $s.statusLine = $slObj }
  else { $s | Add-Member -NotePropertyName 'statusLine' -NotePropertyValue $slObj }
}

# Variables d'environnement natives optimales (non destructif : préserve toute valeur déjà définie)
$recommendedEnv = [ordered]@{
  ENABLE_TOOL_SEARCH = 'auto:5'
  BASH_MAX_OUTPUT_LENGTH = '20000'
  MAX_MCP_OUTPUT_TOKENS = '15000'
  CLAUDE_CODE_SUBAGENT_MODEL = 'haiku'
  CLAUDE_AUTOCOMPACT_PCT_OVERRIDE = '78'
}
if (-not $s.PSObject.Properties['env'] -or $null -eq $s.env) {
  $s | Add-Member -NotePropertyName 'env' -NotePropertyValue ([PSCustomObject]@{}) -Force
}
foreach ($key in $recommendedEnv.Keys) {
  if (-not $s.env.PSObject.Properties[$key]) {
    $s.env | Add-Member -NotePropertyName $key -NotePropertyValue $recommendedEnv[$key]
  }
}

Save-Settings $s
Write-Host "EcoGravity v3.0.0 Claude Code prêt ($settingsPath)." -ForegroundColor Green
