@echo off
@cd /d "%~dp0"
goto checkAdmin

:checkAdmin
	net session >nul 2>&1
	if %errorLevel% == 0 (
		echo.
	) else (
		echo Administrative rights are required, please re-run this script as Administrator.
		goto end
	)

:install32DLL
	echo Installing 32-bit Virtual Cam...
	if exist "%~dp0\core\win-dshow\data\obs-virtualcam-module32.dll" (
		regsvr32.exe /i /s "%~dp0\core\win-dshow\data\obs-virtualcam-module32.dll"
	) else (
		regsvr32.exe /i /s obs-virtualcam-module32.dll
	)
	reg query "HKLM\SOFTWARE\Classes\WOW6432Node\CLSID\{A3FCE0F5-3493-419F-958A-ABA1250EC20B}" >nul 2>&1
	if %errorLevel% == 0 (
		echo 32-bit Virtual Cam successfully installed
		echo.
	) else (
		echo 32-bit Virtual Cam installation failed
		echo.
		goto end
	)

:install64DLL
	echo Installing 64-bit Virtual Cam...
	if exist "%~dp0\core\win-dshow\data\obs-virtualcam-module64.dll" (
		regsvr32.exe /i /s "%~dp0\core\win-dshow\data\obs-virtualcam-module64.dll"
	) else (
		regsvr32.exe /i /s obs-virtualcam-module64.dll
	)
	reg query "HKLM\SOFTWARE\Classes\CLSID\{A3FCE0F5-3493-419F-958A-ABA1250EC20B}" >nul 2>&1
	if %errorLevel% == 0 (
		echo 64-bit Virtual Cam successfully installed
		echo.
		goto endSuccess
	) else (
		echo 64-bit Virtual Cam installation failed
		echo.
		goto end
	)

:endSuccess
	rem Brand the device as "Syrudas Virtual Camera" (the DLLs self-register as "OBS Virtual Camera").
	reg add "HKLM\SOFTWARE\Classes\CLSID\{A3FCE0F5-3493-419F-958A-ABA1250EC20B}" /ve /d "Syrudas Virtual Camera" /f >nul
	reg add "HKLM\SOFTWARE\Classes\WOW6432Node\CLSID\{A3FCE0F5-3493-419F-958A-ABA1250EC20B}" /ve /d "Syrudas Virtual Camera" /f >nul
	reg add "HKLM\SOFTWARE\Classes\CLSID\{860BB310-5D01-11d0-BD3B-00A0C911CE86}\Instance\{A3FCE0F5-3493-419F-958A-ABA1250EC20B}" /v FriendlyName /d "Syrudas Virtual Camera" /f >nul
	reg add "HKLM\SOFTWARE\Classes\WOW6432Node\CLSID\{860BB310-5D01-11d0-BD3B-00A0C911CE86}\Instance\{A3FCE0F5-3493-419F-958A-ABA1250EC20B}" /v FriendlyName /d "Syrudas Virtual Camera" /f >nul
	echo Virtual Cam installed!
	echo.

:end
	pause
	exit
