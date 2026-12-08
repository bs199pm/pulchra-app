param([ValidateSet('Install','Remove')][string]$Action='Install', [string]$HostsPath, [string]$ErrorFile, [switch]$CheckOnly)
$ErrorActionPreference='Stop'
trap {
  if ($ErrorFile) { try { [IO.File]::WriteAllText($ErrorFile,$_.Exception.Message,[Text.UTF8Encoding]::new($false)) } catch {} }
  Write-Error -Message $_.Exception.Message -ErrorAction Continue
  exit 1
}
if (!$HostsPath) { $HostsPath=Join-Path $env:SystemRoot 'System32\drivers\etc\hosts' }
$marker='# Pulchra browser access'
$original=[IO.File]::ReadAllText($HostsPath)
$lines=@($original.TrimEnd("`r","`n") -split '\r?\n')
$retained=@($lines | Where-Object { !$_.TrimEnd().EndsWith($marker) })
$owned=@($lines | Where-Object { $_.TrimEnd().EndsWith($marker) })
$needsChange=$owned.Count -gt 0
if ($Action -eq 'Install') {
  foreach ($line in $retained) {
    $names=($line -split '#',2)[0].Trim() -split '\s+'
    if ($names -contains 'pulchra.mors') { throw 'pulchra.mors already has a hosts entry. Resolve that entry before installing browser access.' }
  }
  $needsChange=$owned.Count -ne 1 -or $owned[0] -notmatch '^\s*127\.0\.0\.1\s+pulchra\.mors\s*# Pulchra browser access\s*$'
  $retained+=('127.0.0.1 pulchra.mors '+$marker)
}
if ($CheckOnly) { return $needsChange }
if (!$needsChange) { return }
$updated=($retained -join "`r`n").TrimEnd("`r","`n")+"`r`n"
if ($updated -ne $original) { [IO.File]::WriteAllText($HostsPath,$updated,[Text.UTF8Encoding]::new($false)) }
