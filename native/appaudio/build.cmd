@echo off
setlocal
cd /d "%~dp0..\.."
echo STEP_vcvars
call "C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Auxiliary\Build\vcvars64.bat" >nul
echo RC_vcvars=%errorlevel%
if errorlevel 1 exit /b 1
if not exist native\appaudio\bin mkdir native\appaudio\bin
echo STEP_cl
cl.exe /nologo /EHsc /std:c++20 /O2 /DNDEBUG /W3 native/appaudio/src/main.cpp /Fo:native/appaudio/bin/ /Fe:native/appaudio/bin/syrudas-appaudio.exe /link ole32.lib avrt.lib mmdevapi.lib
echo RC_cl=%errorlevel%
exit /b %errorlevel%
