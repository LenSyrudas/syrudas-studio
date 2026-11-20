$ErrorActionPreference = 'SilentlyContinue'
$snapshot = @{}
Get-CimInstance Win32_Process -Filter "Name='Syrudas.exe'" | ForEach-Object { $snapshot[$_.ProcessId] = $_.CreationDate }
Write-Output ("t0 renderers=" + @((Get-CimInstance Win32_Process -Filter "Name='Syrudas.exe'" | Where-Object { $_.CommandLine -match '--type=renderer' })).Count)
Start-Sleep -Seconds 20
$current = Get-CimInstance Win32_Process -Filter "Name='Syrudas.exe'"
$renderers = $current | Where-Object { $_.CommandLine -match '--type=renderer' }
Write-Output ("t1 renderers=" + @($renderers).Count)
$new = $renderers | Where-Object { -not $snapshot.ContainsKey($_.ProcessId) }
foreach ($n in $new) { Write-Output ("NEW pid=" + $n.ProcessId + " at " + $n.CreationDate) }
