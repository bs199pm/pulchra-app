param([Parameter(Mandatory = $true)][string]$Executable)
$ErrorActionPreference = 'Stop'

try {
    $desktop = (Resolve-Path -LiteralPath $Executable).Path
    $directory = Split-Path -Parent $desktop
    $hostBinary = (Resolve-Path -LiteralPath (Join-Path $directory 'resources\host\pulchra-host-v2.exe')).Path
    # Desktop exit deliberately preserves its host. During an update that host
    # must exit before the newly installed desktop can rotate its bootstrap.
    # Never stop a same-named host from another installation or test workspace.
    foreach ($candidate in @(Get-Process -Name 'pulchra-host-v2' -ErrorAction SilentlyContinue)) {
        try {
            if ($candidate.HasExited) { continue }
            if (![string]::Equals($candidate.Path, $hostBinary, [StringComparison]::OrdinalIgnoreCase)) { continue }
            $candidate.Kill()
            if (!$candidate.WaitForExit(10000)) { throw 'The previous installed host did not exit.' }
        } finally {
            $candidate.Dispose()
        }
    }
    $startup = Start-Process -FilePath $desktop -ArgumentList '--background-host' -WorkingDirectory $directory -WindowStyle Hidden -PassThru
    # Wait for the bootstrap process only; its detached host must remain alive.
    $startup.WaitForExit()
    exit $startup.ExitCode
} catch {
    if ($env:PULCHRA_SETUP_ERROR_FILE) {
        [IO.File]::WriteAllText($env:PULCHRA_SETUP_ERROR_FILE, "Starting the background host failed. " + $_.Exception.Message)
    }
    Write-Error $_
    exit 1
}
