param(
  [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'
$adapterDir = $PSScriptRoot
$codexDir = Join-Path $env:USERPROFILE '.codex'
$ecoDir = Join-Path $codexDir 'ecogravity'
$skillsDst = Join-Path $codexDir 'skills'
$hooksPath = Join-Path $codexDir 'hooks.json'
$configPath = Join-Path $codexDir 'config.toml'

function Backup-File($path) {
  if (Test-Path $path) {
    Copy-Item $path "$path.bak" -Force
  }
}

function Update-CodexConfig($removeOnly) {
  $markerStart = '# BEGIN ECOGRAVITY'
  $markerEnd = '# END ECOGRAVITY'
  $raw = if (Test-Path $configPath) { [System.IO.File]::ReadAllText($configPath, [System.Text.Encoding]::UTF8) } else { '' }
  Backup-File $configPath

  # Retire tout ancien bloc délimité EcoGravity
  $pattern = "(?s)\r?\n?$([regex]::Escape($markerStart)).*?$([regex]::Escape($markerEnd))\r?\n?"
  $clean = [regex]::Replace($raw, $pattern, "`n")

  if ($removeOnly) {
    [System.IO.File]::WriteAllText($configPath, $clean.TrimEnd() + "`n", (New-Object System.Text.UTF8Encoding($false)))
    return
  }

  # Gestion TOML-safe de [features] sans dupliquer la table si elle existe déjà
  $lines = [System.Collections.Generic.List[string]]($clean -split "\r?\n")
  $featIdx = -1
  for ($i = 0; $i -lt $lines.Count; $i++) {
    if ($lines[$i] -match '^\s*\[features\]\s*$') { $featIdx = $i; break }
  }

  $needFeaturesBlock = $false
  if ($featIdx -ge 0) {
    $endIdx = $lines.Count
    for ($i = $featIdx + 1; $i -lt $lines.Count; $i++) {
      if ($lines[$i] -match '^\s*\[') { $endIdx = $i; break }
    }
    $hasHooks = $false
    $hasMem = $false
    $hasSnap = $false
    for ($i = $featIdx + 1; $i -lt $endIdx; $i++) {
      if ($lines[$i] -match '^\s*hooks\s*=') { $lines[$i] = 'hooks = true'; $hasHooks = $true }
      if ($lines[$i] -match '^\s*memories\s*=') { $lines[$i] = 'memories = true'; $hasMem = $true }
      if ($lines[$i] -match '^\s*shell_snapshot\s*=') { $lines[$i] = 'shell_snapshot = true'; $hasSnap = $true }
    }
    $insertAt = $featIdx + 1
    if (-not $hasHooks) { $lines.Insert($insertAt, 'hooks = true'); $insertAt++ }
    if (-not $hasMem) { $lines.Insert($insertAt, 'memories = true'); $insertAt++ }
    if (-not $hasSnap) { $lines.Insert($insertAt, 'shell_snapshot = true') }
  } else {
    $needFeaturesBlock = $true
  }

  $body = ($lines -join "`n").TrimEnd()
  $ecoBlock = @(
    $markerStart
  )
  if ($needFeaturesBlock) {
    $ecoBlock += @(
      '[features]',
      'hooks = true',
      'memories = true',
      'shell_snapshot = true',
      ''
    )
  }
  $ecoBlock += @(
    '[profiles.eco-low]',
    'model_reasoning_effort = "low"',
    'plan_mode_reasoning_effort = "low"',
    'model_verbosity = "low"',
    'model_reasoning_summary = "concise"',
    'tool_output_token_limit = 8000',
    '',
    '[profiles.eco-medium]',
    'model_reasoning_effort = "medium"',
    'plan_mode_reasoning_effort = "medium"',
    'model_verbosity = "low"',
    'model_reasoning_summary = "concise"',
    'tool_output_token_limit = 8000',
    '',
    '[profiles.eco-high]',
    'model_reasoning_effort = "high"',
    'plan_mode_reasoning_effort = "medium"',
    'model_verbosity = "medium"',
    'model_reasoning_summary = "concise"',
    'tool_output_token_limit = 12000',
    '',
    '[profiles.eco-xhigh]',
    'model_reasoning_effort = "xhigh"',
    'plan_mode_reasoning_effort = "high"',
    'model_verbosity = "medium"',
    'model_reasoning_summary = "concise"',
    'tool_output_token_limit = 12000',
    $markerEnd
  )

  $final = if ($body) { $body + "`n`n" + ($ecoBlock -join "`n") + "`n" } else { ($ecoBlock -join "`n") + "`n" }
  New-Item -ItemType Directory -Path $codexDir -Force | Out-Null
  [System.IO.File]::WriteAllText($configPath, $final, (New-Object System.Text.UTF8Encoding($false)))
}

if ($Uninstall) {
  Write-Host 'Désinstallation de EcoGravity pour OpenAI Codex...' -ForegroundColor Yellow
  if (Test-Path $hooksPath) {
    Backup-File $hooksPath
    node -e "const fs=require('fs'),p=process.argv[1];const d=JSON.parse(fs.readFileSync(p,'utf8'));const h=d.hooks?d.hooks:{};for(const k of Object.keys(h)){h[k]=h[k].filter(g=>!JSON.stringify(g).includes('ecogravity'));if(!h[k].length)delete h[k];}fs.writeFileSync(p,JSON.stringify({hooks:h},null,2)+'\n');" $hooksPath
  }
  if (Test-Path $configPath) { Update-CodexConfig $true }
  foreach ($s in @('eco-fresh', 'eco-concis', 'eco-audit')) {
    $sd = Join-Path $skillsDst $s
    if (Test-Path $sd) { Remove-Item $sd -Recurse -Force }
  }
  if (Test-Path $ecoDir) { Remove-Item $ecoDir -Recurse -Force }
  Write-Host 'EcoGravity retiré de OpenAI Codex.' -ForegroundColor Green
  return
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw 'Node.js est requis pour exécuter les hooks EcoGravity.'
}

New-Item -ItemType Directory -Path (Join-Path $ecoDir 'scripts') -Force | Out-Null
New-Item -ItemType Directory -Path $skillsDst -Force | Out-Null
Copy-Item (Join-Path $adapterDir 'scripts\*') (Join-Path $ecoDir 'scripts') -Force

foreach ($s in @('eco-fresh', 'eco-concis', 'eco-audit')) {
  $src = Join-Path $adapterDir "skills\$s"
  $dst = Join-Path $skillsDst $s
  New-Item -ItemType Directory -Path $dst -Force | Out-Null
  Copy-Item (Join-Path $src '*') $dst -Recurse -Force
}

# Fusion stricte de ~/.codex/hooks.json (uniquement clé racine "hooks")
Backup-File $hooksPath
$escEco = ($ecoDir -replace '\\', '/')
$tplPath = Join-Path $adapterDir 'hooks.template.json'
node -e "
const fs=require('fs');
const [hooksPath,tplPath,ecoDir]=process.argv.slice(1);
let cur={hooks:{}};
if(fs.existsSync(hooksPath)){
  try{ const parsed=JSON.parse(fs.readFileSync(hooksPath,'utf8')); const h=(parsed.hooks)?parsed.hooks:{}; cur={hooks:(typeof h==='object')?h:{}}; }catch{}
}
const tpl=JSON.parse(fs.readFileSync(tplPath,'utf8').replaceAll('__ECO_CODEX_DIR__',ecoDir));
const merged={};
for(const [k,v] of Object.entries(cur.hooks)){
  if(!Array.isArray(v)) continue;
  const kept=v.filter(g=>!JSON.stringify(g).includes('ecogravity'));
  if(kept.length) merged[k]=kept;
}
for(const [k,v] of Object.entries(tpl.hooks)){
  const prev=Array.isArray(merged[k])?merged[k]:[];
  merged[k]=[...prev,...v];
}
fs.writeFileSync(hooksPath,JSON.stringify({hooks:merged},null,2)+'\n','utf8');
" $hooksPath $tplPath $escEco
if ($LASTEXITCODE -ne 0) { throw 'Échec de fusion de ~/.codex/hooks.json' }

Update-CodexConfig $false

Write-Host "EcoGravity OpenAI Codex prêt ($hooksPath, $configPath)." -ForegroundColor Green
Write-Host 'Ouvre une session Codex et lance /hooks pour approuver les nouveaux hooks EcoGravity.' -ForegroundColor Cyan
