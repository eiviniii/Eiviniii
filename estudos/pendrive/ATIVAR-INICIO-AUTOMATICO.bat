@echo off
rem Faz o Windows abrir o sistema sozinho sempre que este pendrive for conectado.
set PASTA=%APPDATA%\EstudosPendrive
if not exist "%PASTA%" mkdir "%PASTA%"
copy /Y "%~dp0programa\vigia.ps1" "%PASTA%\vigia.ps1" >nul
set INICIO=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup
> "%INICIO%\EstudosPendrive.vbs" echo CreateObject("WScript.Shell").Run "powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File ""%PASTA%\vigia.ps1""", 0, False
start "" wscript "%INICIO%\EstudosPendrive.vbs"
echo.
echo  Pronto! A partir de agora, neste computador, ao conectar o pendrive
echo  o sistema de estudos abre sozinho no navegador.
echo.
echo  Para desativar: rode DESATIVAR-INICIO-AUTOMATICO.bat
pause
