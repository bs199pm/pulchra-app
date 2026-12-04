param([Parameter(Mandatory)][string]$TaskName)
$ErrorActionPreference='Stop'
Add-Type @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class VisibleConsoles {
  delegate bool Callback(IntPtr window, IntPtr parameter);
  [DllImport("user32.dll")] static extern bool EnumWindows(Callback callback, IntPtr parameter);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder name, int size);
  public static long[] Read() {
    var result = new List<long>();
    EnumWindows((window, parameter) => {
      var name = new StringBuilder(256);
      GetClassName(window, name, name.Capacity);
      if (IsWindowVisible(window) && (name.ToString() == "ConsoleWindowClass" || name.ToString() == "CASCADIA_HOSTING_WINDOW_CLASS")) result.Add(window.ToInt64());
      return true;
    }, IntPtr.Zero);
    return result.ToArray();
  }
}
'@
$baseline=@([VisibleConsoles]::Read())
Start-ScheduledTask -TaskName $TaskName
$timer=[Diagnostics.Stopwatch]::StartNew()
while($timer.Elapsed.TotalSeconds -lt 5) {
  foreach($window in [VisibleConsoles]::Read()) {
    if($window -notin $baseline){throw "A visible console appeared during the scheduled host check: $window"}
  }
  Start-Sleep -Milliseconds 5
}
if((Get-ScheduledTaskInfo -TaskName $TaskName).LastTaskResult -ne 0){throw 'Scheduled host check did not finish successfully.'}
Write-Output 'PASS: no new visible console during scheduled host check.'
