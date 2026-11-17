@echo off
setlocal
cd /d "%~dp0..\.."
echo STEP_vcvars
call "C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Auxiliary\Build\vcvars64.bat" >nul
echo RC_vcvars=%errorlevel%
if errorlevel 1 exit /b 1
if not exist native\vcam\bin mkdir native\vcam\bin
if not exist native\gamecap\runtime\core\syrudas-vcam mkdir native\gamecap\runtime\core\syrudas-vcam
echo STEP_gendef
call node native\gamecap\gen-def.mjs
echo RC_gendef=%errorlevel%
if errorlevel 1 exit /b 1
echo STEP_lib
lib.exe /nologo /def:native\gamecap\bin\obs.def /out:native\gamecap\bin\obs.lib /machine:x64
echo RC_lib=%errorlevel%
if errorlevel 1 exit /b 1
echo STEP_cl_module
cl.exe /nologo /EHsc /std:c++20 /O2 /DNDEBUG /W3 /I .tools/obs-src/libobs /I .tools/obs-src/libobs/util/windows /I native/gamecap/src/shim native/vcam/src/module.cpp /Fo:native/vcam/bin/ /LD /Fe:native/gamecap/runtime/core/syrudas-vcam/syrudas-vcam-source.dll /link native/gamecap/bin/obs.lib
echo RC_cl_module=%errorlevel%
if errorlevel 1 exit /b 1
echo STEP_cl_main
cl.exe /nologo /EHsc /std:c++20 /O2 /DNDEBUG /W3 /I .tools/obs-src/libobs /I .tools/obs-src/libobs/util/windows /I native/gamecap/src/shim native/vcam/src/main.cpp /Fo:native/vcam/bin/ /Fe:native/gamecap/runtime/bin/64bit/syrudas-vcam.exe /link native/gamecap/bin/obs.lib
echo RC_cl_main=%errorlevel%
exit /b %errorlevel%
