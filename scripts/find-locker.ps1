$src = @'
using System;
using System.Runtime.InteropServices;
public class RM {
  [StructLayout(LayoutKind.Sequential)]
  public struct RM_UNIQUE_PROCESS { public int dwProcessId; public System.Runtime.InteropServices.ComTypes.FILETIME ProcessStartTime; }
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  public struct RM_PROCESS_INFO {
    public RM_UNIQUE_PROCESS Process;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=256)] public string strAppName;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=64)] public string strServiceShortName;
    public int ApplicationType; public uint AppStatus; public uint TSSessionId;
    [MarshalAs(UnmanagedType.Bool)] public bool bRestartable;
  }
  [DllImport("rstrtmgr.dll", CharSet=CharSet.Unicode)] public static extern int RmStartSession(out uint h, int f, string k);
  [DllImport("rstrtmgr.dll", CharSet=CharSet.Unicode)] public static extern int RmRegisterResources(uint h, uint nf, string[] files, uint na, IntPtr apps, uint ns, string[] svcs);
  [DllImport("rstrtmgr.dll")] public static extern int RmGetList(uint h, out uint needed, ref uint count, [In, Out] RM_PROCESS_INFO[] apps, ref uint reasons);
  [DllImport("rstrtmgr.dll")] public static extern int RmEndSession(uint h);
}
'@
Add-Type -TypeDefinition $src
$key = [Guid]::NewGuid().ToString()
$h = [uint32]0
$rc = [RM]::RmStartSession([ref]$h, 0, $key)
if ($rc -ne 0) { Write-Output "RmStartSession failed: $rc"; exit 1 }
$files = @($args[0])
[RM]::RmRegisterResources($h, 1, $files, 0, [IntPtr]::Zero, 0, $null) | Out-Null
$needed = [uint32]0; $count = [uint32]0; $reasons = [uint32]0
[RM]::RmGetList($h, [ref]$needed, [ref]$count, $null, [ref]$reasons) | Out-Null
if ($needed -eq 0) { Write-Output "no lockers" }
else {
  $arr = New-Object 'RM+RM_PROCESS_INFO[]' $needed
  $count = $needed
  [RM]::RmGetList($h, [ref]$needed, [ref]$count, $arr, [ref]$reasons) | Out-Null
  foreach ($p in $arr) { Write-Output ("PID {0}  {1}" -f $p.Process.dwProcessId, $p.strAppName) }
}
[RM]::RmEndSession($h) | Out-Null
