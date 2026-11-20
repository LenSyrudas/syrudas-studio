@echo off
setlocal
cd /d "%~dp0..\.."
echo STEP_vcvars
call "C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Auxiliary\Build\vcvars64.bat" >nul
echo RC_vcvars=%errorlevel%
if errorlevel 1 exit /b 1
if not exist native\gamecap\bin mkdir native\gamecap\bin
echo STEP_gendef
call node native\gamecap\gen-def.mjs
echo RC_gendef=%errorlevel%
if errorlevel 1 exit /b 1
echo STEP_lib
lib.exe /nologo /def:native\gamecap\bin\obs.def /out:native\gamecap\bin\obs.lib /machine:x64
echo RC_lib=%errorlevel%
if errorlevel 1 exit /b 1
echo STEP_cl
cl.exe /nologo /EHsc /std:c++20 /O2 /DNDEBUG /W3 /I .tools/obs-src/libobs /I .tools/obs-src/libobs/util/windows /I native/gamecap/src/shim native/gamecap/src/main.cpp /Fo:native/gamecap/bin/ /Fe:native/gamecap/runtime/bin/64bit/syrudas-gamecap.exe /link native/gamecap/bin/obs.lib user32.lib psapi.lib shlwapi.lib advapi32.lib
echo RC_cl=%errorlevel%
exit /b %errorlevel%
