$ErrorActionPreference = 'Stop'
$name = 'Syrudas Virtual Camera'
$clsid = '{A3FCE0F5-3493-419F-958A-ABA1250EC20B}'
$cmds = @(
  "reg add `"HKLM\SOFTWARE\Classes\CLSID\$clsid`" /ve /d `"$name`" /f",
  "reg add `"HKLM\SOFTWARE\Classes\WOW6432Node\CLSID\$clsid`" /ve /d `"$name`" /f",
  "reg add `"HKLM\SOFTWARE\Classes\CLSID\{860BB310-5D01-11d0-BD3B-00A0C911CE86}\Instance\$clsid`" /v FriendlyName /d `"$name`" /f",
  "reg add `"HKLM\SOFTWARE\Classes\WOW6432Node\CLSID\{860BB310-5D01-11d0-BD3B-00A0C911CE86}\Instance\$clsid`" /v FriendlyName /d `"$name`" /f"
)
$inner = ($cmds -join '; ')
$p = Start-Process powershell.exe -Verb RunAs -Wait -PassThru -ArgumentList '-NoProfile','-Command',$inner
exit $p.ExitCode
