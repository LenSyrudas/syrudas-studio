@echo off
rem Build the 32-bit test app. vcvarsamd64_x86.bat is broken on this box, so
rem set up the x64-hosted x86-targeting toolchain paths explicitly.
setlocal
cd /d "%~dp0..\.."
set MSVC=C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Tools\MSVC\14.44.35207
set SDK=C:\Program Files (x86)\Windows Kits\10
set SDKV=10.0.22621.0
set "PATH=%MSVC%\bin\Hostx64\x86;%MSVC%\bin\Hostx64\x64;%SDK%\bin\%SDKV%\x64;%PATH%"
set "INCLUDE=%MSVC%\include;%SDK%\Include\%SDKV%\ucrt;%SDK%\Include\%SDKV%\um;%SDK%\Include\%SDKV%\shared;%SDK%\Include\%SDKV%\winrt"
set "LIB=%MSVC%\lib\x86;%SDK%\Lib\%SDKV%\ucrt\x86;%SDK%\Lib\%SDKV%\um\x86"
cl.exe /nologo /EHsc /std:c++20 /O2 native/gamecap/src/test-app.cpp /Fo:native/gamecap/bin/test-app32.obj /Fe:native/gamecap/bin/gamecap-test-app32.exe /link user32.lib gdi32.lib d3d11.lib dxgi.lib shell32.lib
exit /b %errorlevel%
