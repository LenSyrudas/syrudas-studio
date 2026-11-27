@echo off
setlocal
cd /d "%~dp0..\.."
call "C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Auxiliary\Build\vcvars64.bat" >nul
if errorlevel 1 exit /b 1
if not exist native\appaudio\bin mkdir native\appaudio\bin
cl.exe /nologo /EHsc /std:c++20 /O2 /DNDEBUG /MT /W3 native/appaudio/src/wavcap.cpp /Fo:native/appaudio/bin/wavcap.obj /Fe:native/appaudio/bin/syrudas-appaudio-wavcap.exe /link ole32.lib avrt.lib mmdevapi.lib
exit /b %errorlevel%
