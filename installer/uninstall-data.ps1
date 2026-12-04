param(
  [switch]$Full,
  [string]$RoamingRoot=[Environment]::GetFolderPath('ApplicationData'),
  [string]$LocalRoot=[Environment]::GetFolderPath('LocalApplicationData'),
  [string]$CredentialService='pulchra-desktop-account'
)
$ErrorActionPreference='Stop'
# Normal uninstall and upgrades must never touch account data or credentials.
if (!$Full) { exit 0 }
if ($CredentialService -ne 'pulchra-desktop-account' -and $CredentialService -notmatch '^pulchra-account-acceptance-[a-f0-9-]{36}$') {
  throw 'Unexpected credential namespace.'
}

function Assert-UnlinkedPath([string]$Path) {
  $current=[IO.Path]::GetFullPath($Path)
  while ($current) {
    if (Test-Path -LiteralPath $current) {
      if ((Get-Item -LiteralPath $current -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Refusing to delete redirected Pulchra data.' }
    }
    $parent=[IO.Directory]::GetParent($current)
    $current=if ($parent) { $parent.FullName } else { $null }
  }
}
function Get-OwnedDirectory([string]$Root,[string]$Relative) {
  if (![IO.Path]::IsPathRooted($Root)) { throw 'An absolute data root is required.' }
  $base=[IO.Path]::GetFullPath($Root).TrimEnd('\')
  $target=[IO.Path]::GetFullPath((Join-Path $base $Relative))
  if (!$target.StartsWith($base+'\',[StringComparison]::OrdinalIgnoreCase) -or $target -eq $base) { throw 'Data path leaves its application-data root.' }
  Assert-UnlinkedPath $target
  # Windows PowerShell otherwise stops enumerating long named-account paths.
  $target=if ($target.StartsWith('\\')) { '\\?\UNC\'+$target.Substring(2) } else { '\\?\'+$target }
  if (Test-Path -LiteralPath $target) {
    # Inspect before recursing: never follow a junction while auditing or deleting.
    $pending=[Collections.Generic.Stack[string]]::new(); $pending.Push($target)
    while ($pending.Count) {
      foreach ($item in Get-ChildItem -LiteralPath $pending.Pop() -Force) {
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Refusing to delete redirected Pulchra data.' }
        if ($item.PSIsContainer) { $pending.Push($item.FullName) }
      }
    }
  }
  return $target
}
# Audit every deletion before making any changes. Native host data is contained
# inside the desktop account directory, including its redirected LOCALAPPDATA.
$targets=@((Get-OwnedDirectory $RoamingRoot 'pulchra-desktop'),(Get-OwnedDirectory $LocalRoot 'Pulchra\browser'))

Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class PulchraUninstallCredentials {
  [StructLayout(LayoutKind.Sequential)] struct Header { public uint Flags; public uint Type; public IntPtr Target; }
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CredEnumerateW(string filter, uint flags, out uint count, out IntPtr credentials);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CredDeleteW(string target, uint type, uint flags);
  [DllImport("advapi32.dll")] static extern void CredFree(IntPtr buffer);
  public static void RemoveVault(string directory) {
    // The host hashes the UTF-8 Windows canonical path (including its extended path prefix).
    string canonical = directory.StartsWith(@"\\?\") ? directory :
      directory.StartsWith(@"\\") ? @"\\?\UNC\" + directory.Substring(2) : @"\\?\" + directory;
    using (var sha = System.Security.Cryptography.SHA256.Create()) {
      var bytes = System.Text.Encoding.UTF8.GetBytes("pulchra:host-v2:vault:path:v1" + canonical);
      string name = BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant() + ".Pulchra.HostV2.Vault.v1";
      if (!CredDeleteW(name, 1, 0)) {
        int error=Marshal.GetLastWin32Error(); if (error!=1168) throw new Win32Exception(error);
      }
    }
  }
  public static void Remove(string service) {
    uint count; IntPtr buffer;
    if (!CredEnumerateW(null, 0, out count, out buffer)) {
      // Windows can report either no matches or no credential set for an empty logon session.
      int error=Marshal.GetLastWin32Error(); if(error==1168 || error==1312) return; throw new Win32Exception(error);
    }
    try {
      for (int i=0; i<count; i++) {
        var header=(Header)Marshal.PtrToStructure(Marshal.ReadIntPtr(buffer, i*IntPtr.Size), typeof(Header));
        string name=Marshal.PtrToStringUni(header.Target);
        // Only generic Pulchra account entries. Never read or log secret blobs.
        if (header.Type!=1 || !name.EndsWith("."+service, StringComparison.Ordinal)) continue;
        if (!CredDeleteW(name, header.Type, 0)) { int error=Marshal.GetLastWin32Error(); if(error!=1168) throw new Win32Exception(error); }
      }
    } finally { CredFree(buffer); }
  }
}
'@
$vaultRoot=[IO.Path]::Combine($targets[0],'central-v2\vault')
if (Test-Path -LiteralPath $vaultRoot -PathType Container) {
  $vaults=@(Get-Item -LiteralPath $vaultRoot)
  $endpoints=[IO.Path]::Combine($vaultRoot,'endpoints')
  if (Test-Path -LiteralPath $endpoints -PathType Container) {
    foreach ($endpoint in Get-ChildItem -Directory -LiteralPath $endpoints) {
      $primary=[IO.Path]::Combine($endpoint.FullName,'account')
      if ($endpoint.Name -cmatch '^[a-f0-9]{64}$' -and (Test-Path -LiteralPath $primary -PathType Container)) {
        $vaults+=Get-Item -LiteralPath $primary
      }
    }
  }
  foreach ($vault in $vaults) {
    [PulchraUninstallCredentials]::RemoveVault($vault.FullName)
    $accounts=[IO.Path]::Combine($vault.FullName,'accounts')
    if (Test-Path -LiteralPath $accounts -PathType Container) {
      foreach ($account in Get-ChildItem -Directory -LiteralPath $accounts) {
        if ($account.Name -cmatch '^[a-f0-9]{64}$') { [PulchraUninstallCredentials]::RemoveVault($account.FullName) }
      }
    }
  }
}
[PulchraUninstallCredentials]::Remove($CredentialService)
foreach ($target in $targets) {
  if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Recurse -Force }
}
$localParent=Join-Path ([IO.Path]::GetFullPath($LocalRoot)) 'Pulchra'
if ((Test-Path -LiteralPath $localParent) -and !(Get-ChildItem -LiteralPath $localParent -Force | Select-Object -First 1)) {
  Remove-Item -LiteralPath $localParent
}
