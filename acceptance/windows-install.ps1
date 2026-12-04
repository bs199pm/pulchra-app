param([ValidateSet('install','debug-links','uninstall')][string]$Action,[string]$Installer,[string]$Directory)
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '../.acceptance-data')).Path
$target=[IO.Path]::GetFullPath($Directory)
if(-not $target.StartsWith($root+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw 'Install target must stay inside acceptance data.'}
$handler='HKCU:\Software\Classes\pulchra\shell\open\command'
$executable=Join-Path $target 'Pulchra Desktop.exe'
if($Action -eq 'install') {
  foreach($key in @('HKCU:\Software\Classes\pulchra','HKLM:\Software\Classes\pulchra','HKCU:\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\pulchra\UserChoice')) {
    if(Test-Path -LiteralPath $key){throw 'An existing Pulchra protocol registration must not be replaced by this acceptance run.'}
  }
  $process=Start-Process -FilePath $Installer -ArgumentList "/S /D=$target" -PassThru -Wait -WindowStyle Hidden
  if($process.ExitCode -ne 0 -or -not(Test-Path -LiteralPath $executable)){throw 'Installer did not produce the expected executable.'}
  $command=(Get-Item -LiteralPath $handler).GetValue('')
  if(-not $command.Contains($executable)){throw 'Installer did not register its own executable.'}
  Write-Output 'Installed executable and Pulchra OS handler verified.'
} elseif($Action -eq 'debug-links') {
  $command=(Get-Item -LiteralPath $handler).GetValue('')
  if(-not $command.Contains($executable)){throw 'Refusing to alter an unrelated protocol handler.'}
  # Only this disposable installed handler gets a test CDP port; no shipped code does.
  Set-Item -LiteralPath $handler -Value ('"'+$executable+'" --remote-debugging-port=58991 "%1"')
} else {
  if(Test-Path -LiteralPath $handler) {
    $command=(Get-Item -LiteralPath $handler).GetValue('')
    if(-not $command.Contains($executable)){throw 'Refusing to uninstall after another application replaced the test handler.'}
  }
  $uninstaller=Join-Path $target 'Uninstall Pulchra Desktop.exe'
  if(Test-Path -LiteralPath $uninstaller) {
    $process=Start-Process -FilePath $uninstaller -ArgumentList '/S' -PassThru -Wait -WindowStyle Hidden
    if($process.ExitCode -ne 0){throw 'Scoped uninstall failed.'}
  }
  if(Test-Path -LiteralPath $handler){throw 'The disposable OS handler remains after uninstall.'}
  Write-Output 'Scoped uninstall removed the temporary protocol handler.'
}
