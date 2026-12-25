# EcoGravity — eco-cap.ps1
# Plafonne les sorties PowerShell volumineuses (~80 lignes / 8 Ko) et archive le flux complet.
# Concu pour Windows PowerShell 5.1, sans appel a Format-List ni binaire externe.

begin {
  $maxLines = 80
  $maxBytes = 8192
  $headCount = 55
  $tailCount = 15
  $lines = New-Object System.Collections.Generic.List[string]
  $totalBytes = 0
}

process {
  if ($null -eq $_) { return }
  try {
    $rendered = $_ | Out-String -Stream -Width 240
    foreach ($line in $rendered) {
      if ($null -eq $line) { $line = '' }
      $lines.Add([string]$line)
      $totalBytes += [System.Text.Encoding]::UTF8.GetByteCount([string]$line) + 1
    }
  } catch {
    $fallback = [string]$_
    $lines.Add($fallback)
    $totalBytes += [System.Text.Encoding]::UTF8.GetByteCount($fallback) + 1
  }
}

end {
  $count = $lines.Count
  if ($count -eq 0) { return }
  if ($count -le $maxLines -and $totalBytes -le $maxBytes) {
    foreach ($l in $lines) { Write-Output $l }
    return
  }

  $logDir = Join-Path $env:USERPROFILE '.gemini\antigravity\cache\cmd_out'
  $logPath = ''
  try {
    if (-not (Test-Path -LiteralPath $logDir)) {
      New-Item -ItemType Directory -Path $logDir -Force | Out-Null
    }
    $stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
    $logPath = Join-Path $logDir "eco_${stamp}_${PID}.log"
    [System.IO.File]::WriteAllLines($logPath, $lines, [System.Text.Encoding]::UTF8)
  } catch {
    $logPath = 'indisponible'
  }

  $keepHead = [Math]::Min($headCount, $count)
  $keepTail = [Math]::Min($tailCount, [Math]::Max(0, $count - $keepHead))
  $hidden = [Math]::Max(0, $count - $keepHead - $keepTail)

  for ($i = 0; $i -lt $keepHead; $i++) {
    Write-Output $lines[$i]
  }
  if ($hidden -gt 0) {
    Write-Output "[EcoGravity : $hidden lignes masquees sur $count — log : $logPath]"
  }
  for ($j = $count - $keepTail; $j -lt $count; $j++) {
    Write-Output $lines[$j]
  }
}
