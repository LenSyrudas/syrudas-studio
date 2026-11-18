@echo off
rem Renames the registered virtual camera device to "Syrudas Virtual Camera".
rem Requires administrative rights (writes to HKLM).
net session >nul 2>&1
if not %errorLevel% == 0 (
    echo Administrative rights are required, please re-run this script as Administrator.
    goto end
)

reg add "HKLM\SOFTWARE\Classes\CLSID\{A3FCE0F5-3493-419F-958A-ABA1250EC20B}" /ve /d "Syrudas Virtual Camera" /f
reg add "HKLM\SOFTWARE\Classes\WOW6432Node\CLSID\{A3FCE0F5-3493-419F-958A-ABA1250EC20B}" /ve /d "Syrudas Virtual Camera" /f
reg add "HKLM\SOFTWARE\Classes\CLSID\{860BB310-5D01-11d0-BD3B-00A0C911CE86}\Instance\{A3FCE0F5-3493-419F-958A-ABA1250EC20B}" /v FriendlyName /d "Syrudas Virtual Camera" /f
reg add "HKLM\SOFTWARE\Classes\WOW6432Node\CLSID\{860BB310-5D01-11d0-BD3B-00A0C911CE86}\Instance\{A3FCE0F5-3493-419F-958A-ABA1250EC20B}" /v FriendlyName /d "Syrudas Virtual Camera" /f

echo Virtual camera renamed to "Syrudas Virtual Camera".

:end
pause
exit
