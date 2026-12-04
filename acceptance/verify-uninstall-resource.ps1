param([string]$Installer,[string]$ExpectedHash)
$ErrorActionPreference='Stop'
# Read the PE resource without executing setup or any removal code.
$assembly=[Reflection.Assembly]::LoadFile([IO.Path]::GetFullPath($Installer))
$stream=$assembly.GetManifestResourceStream('UninstallEngine.exe')
if (!$stream) { throw 'Setup is missing its bundled uninstall engine.' }
$hash=[Security.Cryptography.SHA256]::Create()
try {
  $actual=([BitConverter]::ToString($hash.ComputeHash($stream))).Replace('-','').ToLowerInvariant()
  if ($actual -ne $ExpectedHash) { throw 'Bundled uninstall engine differs from the packaged uninstaller.' }
} finally { $hash.Dispose(); $stream.Dispose() }
