param(
  [ValidateSet('Install','Prepare','Remove')][string]$Action='Prepare',
  [string]$Executable,
  [string]$StateDirectory=(Join-Path $env:LOCALAPPDATA 'Pulchra\browser'),
  [ValidateSet('Preserve','Enable','Disable')][string]$BrowserAccess='Preserve',
  [switch]$TestOnly
)
$ErrorActionPreference='Stop'
function Report-SetupStage([string]$value) {
  $script:stage=$value
  if ($env:PULCHRA_SETUP_PROGRESS_FILE) {
    [IO.File]::AppendAllText($env:PULCHRA_SETUP_PROGRESS_FILE,"0|Configuring Windows: $value`n",[Text.Encoding]::Unicode)
  }
}
Report-SetupStage 'reading browser settings'
# A private per-attempt result file carries errors through the NSIS process.
# Never include invocation details, command lines or certificate passwords.
trap {
  $message="Browser setup failed while ${stage}.`r`n`r`n$($_.Exception.Message)`r`n`r`nReview options and turn off browser access to install the desktop app, or resolve this issue and retry."
  if ($env:PULCHRA_SETUP_ERROR_FILE) {
    try { [IO.File]::WriteAllText($env:PULCHRA_SETUP_ERROR_FILE,$message,[Text.UTF8Encoding]::new($false)) } catch {}
  }
  Write-Error -Message $message -ErrorAction Continue
  exit 1
}
$configPath=Join-Path $StateDirectory 'tls.json'
$pfxPath=Join-Path $StateDirectory 'server.pfx'
$disabledPath=Join-Path $StateDirectory 'disabled'
$runKey='HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$runName='Pulchra Background Host'

function Set-LocalAddress([string]$Operation) {
  $script=Join-Path $PSScriptRoot 'hosts.ps1'
  $needsChange=& $script -Action $Operation -CheckOnly -ErrorFile $env:PULCHRA_SETUP_ERROR_FILE
  if ($needsChange -isnot [bool]) {
    if ($env:PULCHRA_SETUP_ERROR_FILE -and (Test-Path -LiteralPath $env:PULCHRA_SETUP_ERROR_FILE)) { throw ([IO.File]::ReadAllText($env:PULCHRA_SETUP_ERROR_FILE)) }
    throw 'Could not check the local browser address.'
  }
  if (!$needsChange) { return }
  $arguments=@('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',('"'+$script+'"'),'-Action',$Operation)
  if ($env:PULCHRA_SETUP_ERROR_FILE) { $arguments+=@('-ErrorFile',('"'+$env:PULCHRA_SETUP_ERROR_FILE+'"')) }
  $admin=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  if ($admin) {
    & "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" @arguments
    $result=$LASTEXITCODE
  } else {
    try { $process=Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -ArgumentList $arguments -Verb RunAs -WindowStyle Hidden -Wait -PassThru }
    catch { throw ('Windows did not approve changing the local browser address. Approve the Windows permission prompt when retrying. '+$_.Exception.Message) }
    $result=$process.ExitCode
  }
  if ($result -ne 0) {
    if ($env:PULCHRA_SETUP_ERROR_FILE -and (Test-Path -LiteralPath $env:PULCHRA_SETUP_ERROR_FILE)) { throw ([IO.File]::ReadAllText($env:PULCHRA_SETUP_ERROR_FILE)) }
    throw 'Windows could not configure pulchra.mors. Administrator approval is required for the local address.'
  }
}

function Remove-OwnedCertificate($config) {
  if ($config -and $config.thumbprint -match '^[A-Fa-f0-9]{40}$') {
    $certPath='Cert:\CurrentUser\Root\'+$config.thumbprint
    if (Test-Path -LiteralPath $certPath) {
      $cert=Get-Item -LiteralPath $certPath
      if ($cert.Subject -eq 'CN=pulchra.mors' -and $cert.FriendlyName -eq 'Pulchra local browser') {
        & "$env:SystemRoot\System32\certutil.exe" -user -delstore Root $config.thumbprint | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'Could not remove the Pulchra browser certificate.' }
      }
    }
  }
}

function Remove-BrowserAccess($config) {
  if (!$TestOnly) {
    Set-LocalAddress 'Remove'
  }
  Remove-OwnedCertificate $config
  foreach ($file in @($configPath,$pfxPath,(Join-Path $StateDirectory 'port'))) { if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file } }
}

function Set-BackgroundStartup {
  # Host startup is owned by the independently installed host, not the UI.
  if (!$TestOnly -and (Test-Path -LiteralPath $runKey)) {
    Remove-ItemProperty -LiteralPath $runKey -Name $runName -ErrorAction SilentlyContinue
  }
}

$existing=$null
if (Test-Path -LiteralPath $configPath) {
  $settings=Get-Content -LiteralPath $configPath -Raw
  try { $existing=$settings | ConvertFrom-Json }
  catch { throw 'Invalid JSON in the saved browser settings. Repair those settings before retrying.' }
}
if ($Action -eq 'Remove') {
  Report-SetupStage 'removing browser access'
  Remove-BrowserAccess $existing
  if (!$TestOnly) {
    Remove-ItemProperty -LiteralPath $runKey -Name $runName -ErrorAction SilentlyContinue
  }
  if (Test-Path -LiteralPath $disabledPath) { Remove-Item -LiteralPath $disabledPath }
  exit 0
}
if ($Action -eq 'Install' -and !$TestOnly -and (!$Executable -or !(Test-Path -LiteralPath $Executable))) { throw 'Installed Pulchra executable is missing.' }
$disabled=$BrowserAccess -eq 'Disable' -or ($BrowserAccess -eq 'Preserve' -and (Test-Path -LiteralPath $disabledPath))
if ($disabled) {
  if ($Action -eq 'Install') {
    Report-SetupStage 'turning off browser access'
    Remove-BrowserAccess $existing
    [IO.Directory]::CreateDirectory($StateDirectory) | Out-Null
    [IO.File]::WriteAllText($disabledPath,'')
    Set-BackgroundStartup
  }
  exit 0
}
if ($Action -eq 'Install' -and !$TestOnly) {
  Report-SetupStage 'configuring the local browser address'
  Set-LocalAddress 'Install'
}
if ($Action -eq 'Prepare' -and !$TestOnly -and !(Test-Path -LiteralPath $configPath)) { throw 'Run the Pulchra installer to configure browser access.' }

Report-SetupStage 'checking the browser security certificate'
$valid=$false
if ($existing -and (Test-Path -LiteralPath $pfxPath)) {
  $certificate=[Security.Cryptography.X509Certificates.X509Certificate2]::new($pfxPath,$existing.password)
  $valid=$certificate.NotAfter -gt (Get-Date).AddDays(30) -and $certificate.Thumbprint -eq $existing.thumbprint
  $certificate.Dispose()
  $valid=$valid -and (Test-Path -LiteralPath ('Cert:\CurrentUser\Root\'+$existing.thumbprint))
}
if (!$valid) {
  Report-SetupStage 'securing the browser settings folder'
  [IO.Directory]::CreateDirectory($StateDirectory) | Out-Null
  # Keep the private key readable only by this Windows user and SYSTEM.
  $acl=[Security.AccessControl.DirectorySecurity]::new()
  $acl.SetAccessRuleProtection($true,$false)
  foreach ($sid in @([Security.Principal.WindowsIdentity]::GetCurrent().User,[Security.Principal.SecurityIdentifier]::new('S-1-5-18'))) {
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
  }
  Set-Acl -LiteralPath $StateDirectory -AclObject $acl
  Report-SetupStage 'creating the browser security certificate'
  $cert=New-SelfSignedCertificate -Type SSLServerAuthentication -DnsName 'pulchra.mors' -Subject 'CN=pulchra.mors' -FriendlyName 'Pulchra local browser' -CertStoreLocation 'Cert:\CurrentUser\My' -KeyAlgorithm RSA -KeyLength 2048 -HashAlgorithm SHA256 -KeyExportPolicy Exportable -NotAfter (Get-Date).AddDays(365) -TextExtension '2.5.29.19={critical}{text}ca=false'
  try {
    $bytes=New-Object byte[] 32
    $rng=[Security.Cryptography.RandomNumberGenerator]::Create();$rng.GetBytes($bytes);$rng.Dispose()
    $password=[Convert]::ToBase64String($bytes)
    Export-PfxCertificate -Cert $cert -FilePath $pfxPath -Password (ConvertTo-SecureString $password -AsPlainText -Force) -CryptoAlgorithmOption AES256_SHA256 | Out-Null
    $publicPath=Join-Path $StateDirectory 'server.cer'
    Report-SetupStage 'trusting the browser security certificate in Windows'
    try {
      Export-Certificate -Cert $cert -FilePath $publicPath | Out-Null
      & "$env:SystemRoot\System32\certutil.exe" -user -addstore -f Root $publicPath | Out-Null
      if ($LASTEXITCODE -ne 0) { throw 'Could not trust the local Pulchra certificate.' }
      (Get-Item -LiteralPath ('Cert:\CurrentUser\Root\'+$cert.Thumbprint)).FriendlyName='Pulchra local browser'
    } finally { if (Test-Path -LiteralPath $publicPath) { Remove-Item -LiteralPath $publicPath } }
    @{hostname='pulchra.mors';password=$password;thumbprint=$cert.Thumbprint} | ConvertTo-Json | Set-Content -LiteralPath $configPath -Encoding UTF8
    Remove-OwnedCertificate $existing
  } finally { Remove-Item -LiteralPath ('Cert:\CurrentUser\My\'+$cert.Thumbprint) }
}
if ($Action -eq 'Install') {
  if (Test-Path -LiteralPath $disabledPath) { Remove-Item -LiteralPath $disabledPath }
  Set-BackgroundStartup
}
