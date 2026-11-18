$ErrorActionPreference = 'Stop'
$regFile = Join-Path $PSScriptRoot 'syrudas-vcam-name.reg'
$p = Start-Process reg.exe -Verb RunAs -Wait -PassThru -ArgumentList 'import',"`"$regFile`""
exit $p.ExitCode
