param([switch]$Initialize,[switch]$CopyBackupPassphrase,[Parameter(ValueFromRemainingArguments=$true)][string[]]$Packages)
$ErrorActionPreference='Stop'
$previousDirectory=$env:PULCHRA_APP_SIGNING_DIRECTORY
$previousPassphrase=$env:PULCHRA_APP_UPDATE_PASSPHRASE
try {
    if (!$previousDirectory) {$env:PULCHRA_APP_SIGNING_DIRECTORY=Join-Path $env:LOCALAPPDATA 'PulchraAppRelease'}
    $cache=Join-Path $env:PULCHRA_APP_SIGNING_DIRECTORY 'local-passphrase.dpapi'
    if ($Initialize) {
        if ((Test-Path $cache) -or (Test-Path (Join-Path $env:PULCHRA_APP_SIGNING_DIRECTORY 'update-ml-dsa-65.pk8')) -or (Test-Path (Join-Path $PSScriptRoot '../desktop/update-ml-dsa-65.pub'))) {throw 'Desktop release credentials already exist'}
        [void][IO.Directory]::CreateDirectory($env:PULCHRA_APP_SIGNING_DIRECTORY)
        if (!$previousPassphrase) {
            $bytes=New-Object byte[] 32
            $rng=[Security.Cryptography.RandomNumberGenerator]::Create()
            try {$rng.GetBytes($bytes)} finally {$rng.Dispose()}
            $env:PULCHRA_APP_UPDATE_PASSPHRASE=[Convert]::ToBase64String($bytes)
        }
        ConvertTo-SecureString $env:PULCHRA_APP_UPDATE_PASSPHRASE -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -LiteralPath $cache
    } elseif (!$previousPassphrase) {
        $secure=ConvertTo-SecureString ([IO.File]::ReadAllText($cache).Trim())
        $env:PULCHRA_APP_UPDATE_PASSPHRASE=[Net.NetworkCredential]::new('',$secure).Password
    }
    if ($CopyBackupPassphrase) {Set-Clipboard -Value $env:PULCHRA_APP_UPDATE_PASSPHRASE; return}
    $mode=if ($Initialize) {'initialize'} else {'sign'}
    node (Join-Path $PSScriptRoot 'sign-updates.mjs') $mode @Packages
    exit $LASTEXITCODE
} finally {
    $env:PULCHRA_APP_UPDATE_PASSPHRASE=$previousPassphrase
    $env:PULCHRA_APP_SIGNING_DIRECTORY=$previousDirectory
}
