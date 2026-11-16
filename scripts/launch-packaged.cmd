@echo off
rem Launches the packaged build with a clean environment. Electron treats an
rem inherited ELECTRON_RUN_AS_NODE (even an empty one) as "run as Node" and
rem exits instantly, so the variables must be removed, not just emptied.
powershell -NoProfile -Command "Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue; Remove-Item Env:ELECTRON_NO_ASAR -ErrorAction SilentlyContinue; Start-Process 'D:\projects\app\release-1.3.7c-final\win-unpacked\Syrudas.exe'"
