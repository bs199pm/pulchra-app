param(
  [ValidateSet('Install','Check','Remove','Stop')][string]$Action='Check',
  [Parameter(Mandatory)][string]$Binary,
  [string]$DataRoot=(Join-Path $env:APPDATA 'pulchra-desktop\account'),
  [ValidatePattern('^[a-zA-Z0-9.-]{1,100}$')][string]$CredentialService='pulchra-desktop-account',
  [ValidateRange(1,65535)][int]$ClientPort=4318,
  [ValidateRange(1,65535)][int]$ListenerPort=57931
)
$ErrorActionPreference='Stop'
$identity=[Security.Principal.WindowsIdentity]::GetCurrent()
$taskName='Pulchra Host '+$identity.User.Value+' '+$CredentialService
$Binary=[IO.Path]::GetFullPath($Binary)
$DataRoot=[IO.Path]::GetFullPath($DataRoot)
if($Action -eq 'Stop' -or $Action -eq 'Remove') {
  $task=Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
  if($task) {
    Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
    if($Action -eq 'Remove'){Unregister-ScheduledTask -TaskName $taskName -Confirm:$false}
    else {Disable-ScheduledTask -TaskName $taskName | Out-Null}
  }
  Get-CimInstance Win32_Process -Filter "Name='pulchra-host.exe'" | Where-Object {
    $_.ExecutablePath -eq $Binary -and (Invoke-CimMethod -InputObject $_ -MethodName GetOwnerSid).Sid -eq $identity.User.Value
  } | ForEach-Object {
    $hostId=$_.ProcessId
    $observerProcesses=@(Get-CimInstance Win32_Process -Filter "ParentProcessId=$hostId AND Name='powershell.exe'" | Where-Object {
      $_.CommandLine -like '*SourceIdentifier ''Pulchra.SessionSwitch''*'
    } | ForEach-Object {Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue})
    $hostProcess=Get-Process -Id $hostId -ErrorAction SilentlyContinue
    if($hostProcess){$hostProcess.Kill();if(!$hostProcess.WaitForExit(10000)){throw 'The Pulchra host did not stop.'}}
    foreach($observer in $observerProcesses) {
      if(!$observer.WaitForExit(2000)){$observer.Kill();$observer.WaitForExit()}
    }
  }
  exit 0
}
if(!(Test-Path -LiteralPath $Binary -PathType Leaf)){throw 'The installed Pulchra host is missing.'}
if($Action -eq 'Install') {
  # The task is a short periodic check, not another resident host or server.
  $arguments='-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "'+$PSCommandPath+'" -Action Check -Binary "'+$Binary+'" -DataRoot "'+$DataRoot+'" -CredentialService '+$CredentialService+' -ClientPort '+$ClientPort+' -ListenerPort '+$ListenerPort
  $launcher=Join-Path $PSScriptRoot 'host-supervision.vbs'
  if(!(Test-Path -LiteralPath $launcher -PathType Leaf)){throw 'The installed host supervision launcher is missing.'}
  $arguments='//B //NoLogo "'+$launcher+'" '+$arguments
  $executable=Join-Path $env:SystemRoot 'System32\wscript.exe'
  $existing=Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
  if($existing -and $existing.Settings.Enabled -and $existing.Actions.Execute -eq $executable -and $existing.Actions.Arguments -eq $arguments){exit 0}
  $actionDefinition=New-ScheduledTaskAction -Execute $executable -Argument $arguments
  $triggers=@((New-ScheduledTaskTrigger -AtLogOn -User $identity.Name),
    (New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1)))
  $settings=New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Seconds 30)
  $principal=New-ScheduledTaskPrincipal -UserId $identity.Name -LogonType Interactive -RunLevel Limited
  Register-ScheduledTask -TaskName $taskName -Action $actionDefinition -Trigger $triggers -Settings $settings -Principal $principal -Force | Out-Null
  exit 0
}
$socket=[Net.Sockets.TcpClient]::new()
try {
  $pending=$socket.ConnectAsync('127.0.0.1',$ClientPort)
  try {if($pending.Wait(1000) -and $socket.Connected){exit 0}}catch{}
}finally{$socket.Dispose()}
$browserDirectory=Join-Path $env:LOCALAPPDATA 'Pulchra\browser'
$setup=Join-Path (Split-Path -Parent $PSScriptRoot) 'browser-access\setup.ps1'
if((Test-Path -LiteralPath (Join-Path $browserDirectory 'tls.json')) -and !(Test-Path -LiteralPath (Join-Path $browserDirectory 'disabled'))) {
  & "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $setup -Action Prepare -StateDirectory $browserDirectory
  if($LASTEXITCODE -ne 0){Write-Warning 'Could not prepare the Pulchra browser certificate. Starting the native host without repaired browser settings.'}
}
$env:PULCHRA_HOST_BROWSER_DIRECTORY=$browserDirectory
$env:LOCALAPPDATA=Join-Path $DataRoot 'native'
$env:PULCHRA_HOST_CREDENTIAL_SERVICE=$CredentialService
$env:PULCHRA_HOST_LISTENER_PORT=[string]$ListenerPort
$env:PULCHRA_HOST_CLIENT_PORT=[string]$ClientPort
$env:PATH=(Join-Path (Split-Path -Parent $Binary) 'media-tools')+';'+$env:PATH
Start-Process -FilePath $Binary -ArgumentList '--serve' -WorkingDirectory (Split-Path -Parent $Binary) -WindowStyle Hidden
