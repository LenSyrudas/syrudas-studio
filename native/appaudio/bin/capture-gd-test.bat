@echo off
rem Double-clickable Geometry Dash capture test.
rem Make sure Geometry Dash is RUNNING and its menu music is PLAYING,
rem then double-click this file. It records 15 seconds of the game's
rem audio straight to gd-capture.wav on your Desktop.
"%~dp0syrudas-appaudio-wavcap.exe" --exe GeometryDash.exe --wav "%USERPROFILE%\Desktop\gd-capture.wav" --seconds 15
echo.
if exist "%USERPROFILE%\Desktop\gd-capture.wav" (
  echo Done - gd-capture.wav is on your Desktop. Double-click it to listen.
) else (
  echo No WAV was produced - copy the error above and send it over.
)
echo.
pause
