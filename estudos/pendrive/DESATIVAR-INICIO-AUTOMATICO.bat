@echo off
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\EstudosPendrive.vbs" >nul 2>&1
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='powershell.exe'\" | Where-Object { $_.CommandLine -like '*vigia.ps1*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
echo Inicio automatico desativado.
pause
