$p = Get-Process Syrudas -ErrorAction SilentlyContinue
Write-Output ("count=" + @($p).Count)
foreach ($proc in $p) { Write-Output ("pid=" + $proc.Id + " title='" + $proc.MainWindowTitle + "'") }
