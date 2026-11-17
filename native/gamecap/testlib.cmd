@echo off
call "C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Auxiliary\Build\vcvars64.bat" >nul
if errorlevel 1 (echo VCVARS FAILED & exit /b 1)
cd /d D:\projects\app
lib.exe /nologo /def:native\gamecap\bin\obs.def /out:native\gamecap\bin\obs.lib /machine:x64
echo LIB_RC=%errorlevel%
