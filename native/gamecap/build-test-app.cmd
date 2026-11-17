@echo off
call "C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Auxiliary\Build\vcvars64.bat" >nul
if errorlevel 1 exit /b 1
cd /d D:\projects\app
cl.exe /nologo /EHsc /std:c++20 /O2 native/gamecap/src/test-app.cpp /Fo:native/gamecap/bin/ /Fe:native/gamecap/bin/gamecap-test-app.exe /link user32.lib gdi32.lib d3d11.lib dxgi.lib
exit /b %errorlevel%
