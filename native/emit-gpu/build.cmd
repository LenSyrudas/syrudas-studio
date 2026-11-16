@echo off
setlocal
cd /d "%~dp0..\.."
call "C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Auxiliary\Build\vcvars64.bat" >nul
if errorlevel 1 exit /b 1
cl.exe /nologo /EHsc /std:c++20 /O2 /DNDEBUG /W4 /I native/emit-gpu/src /I native/emit-gpu/src/private /I native/emit-gpu/src/thirdparty native/emit-gpu/src/main.cpp native/emit-gpu/src/private/*.cpp native/emit-gpu/src/thirdparty/gallium/*.cpp /Fo:native/emit-gpu/bin/ /Fe:native/emit-gpu/bin/emit-gpu.exe /link d3d12.lib dxgi.lib
exit /b %errorlevel%
