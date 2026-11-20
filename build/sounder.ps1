$player = New-Object Media.SoundPlayer "D:\projects\app\build\sine440.wav"
Write-Output "SOUNDER_PID=$PID"
while ($true) { $player.PlaySync() }
